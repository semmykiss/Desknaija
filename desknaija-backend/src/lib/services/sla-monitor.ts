/**
 * SLA monitor.
 *
 * Turns the stored SLA deadlines into announced warnings and escalations:
 *
 *   - at-risk warnings fire once when the remaining share of a first-response
 *     or resolution window drops to `sla.atRiskPercent` (default 25%),
 *   - breach alerts fire once when a deadline passes,
 *   - breaches additionally notify the manager tier (tenant-scoped
 *     `ticket.assign`) when `sla.escalateToManagers` is on,
 *   - every fired alert runs the tenant's `sla.at_risk` / `sla.breached`
 *     automation rules.
 *
 * Idempotency is guaranteed by the `sla_alerts` ledger: a (ticket, kind) pair
 * is announced at most once, no matter how often the cron or the per-request
 * refresh runs.
 */
import { db } from "@/lib/db";
import { slaAlerts, tenants, tickets, type Ticket } from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { effectiveSlaStatus } from "./sla";
import { addTicketEvent, notifyUsers } from "./events";
import { getStatusStageMap } from "./ticket-statuses";
import { fallbackStage } from "@/lib/ticket-statuses";
import { getSettings, type SlaMonitorSettings } from "@/lib/settings";
import { isFeatureEnabled } from "@/lib/features";
import { tenantScopedUserIds } from "./rbac";

export type SlaAlertKind =
  "fr_at_risk" | "res_at_risk" | "fr_breached" | "res_breached";

const toDate = (v: Date | string | null | undefined): Date | null =>
  v ? (v instanceof Date ? v : new Date(v)) : null;

type SlaPlanTicket = {
  status: string;
  /** Resolved workflow stage for editable custom statuses. */
  statusStage?: string | null;
  createdAt: Date | string;
  dueAt: Date | string | null;
  firstResponseAt: Date | string | null;
  firstResponseDueAt: Date | string | null;
};

/** Stage for a status key, falling back to the built-in key names. */
function planStage(t: SlaPlanTicket): string {
  if (t.statusStage) return t.statusStage;
  if (
    t.status === "pending" ||
    t.status === "resolved" ||
    t.status === "closed"
  )
    return t.status;
  return "open";
}

/**
 * Pure planner: which alerts SHOULD fire for this ticket right now.
 * Pending tickets pause the clock; resolved/closed tickets are final.
 * A deadline that has already passed never reports at-risk - only breached.
 */
export function planSlaAlerts(
  t: SlaPlanTicket,
  now: Date,
  atRiskPercent = 0.25,
): SlaAlertKind[] {
  const stage = planStage(t);
  if (stage === "pending" || stage === "resolved" || stage === "closed")
    return [];
  const kinds: SlaAlertKind[] = [];
  const createdAt = toDate(t.createdAt) ?? now;
  const frDue = toDate(t.firstResponseDueAt);
  const dueAt = toDate(t.dueAt);
  const frDone = toDate(t.firstResponseAt) !== null;

  if (!frDone && frDue && now.getTime() > frDue.getTime())
    kinds.push("fr_breached");
  if (dueAt && now.getTime() > dueAt.getTime()) kinds.push("res_breached");

  if (!frDone && frDue) {
    const window = frDue.getTime() - createdAt.getTime();
    const remaining = frDue.getTime() - now.getTime();
    if (window > 0 && remaining > 0 && remaining / window <= atRiskPercent)
      kinds.push("fr_at_risk");
  }
  if (dueAt) {
    const window = dueAt.getTime() - createdAt.getTime();
    const remaining = dueAt.getTime() - now.getTime();
    if (window > 0 && remaining > 0 && remaining / window <= atRiskPercent)
      kinds.push("res_at_risk");
  }
  return kinds;
}

export type FireSlaAlertsResult = {
  fired: SlaAlertKind[];
  notified: number;
  automationsRun: number;
};

/**
 * Fire any due alerts for one ticket, exactly once per kind. Shared by the
 * cron sweep and the per-request `refreshStoredSla` so both behave the same.
 * Does nothing when the `slaMonitor` flag or `sla.warningsEnabled` is off.
 */
export async function fireSlaAlerts(
  tenantId: string,
  ticket: Ticket & { statusStage?: string | null },
  now: Date = new Date(),
): Promise<FireSlaAlertsResult> {
  const empty: FireSlaAlertsResult = {
    fired: [],
    notified: 0,
    automationsRun: 0,
  };

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) return empty;
  if (!isFeatureEnabled("slaMonitor", tenant.settings)) return empty;

  return fireSlaAlertsWithSettings(
    tenantId,
    ticket,
    now,
    getSettings(tenant.settings).sla,
  );
}

/** Same as `fireSlaAlerts` with tenant settings already loaded (batch sweeps). */
async function fireSlaAlertsWithSettings(
  tenantId: string,
  ticket: Ticket & { statusStage?: string | null },
  now: Date,
  settings: Required<SlaMonitorSettings>,
): Promise<FireSlaAlertsResult> {
  const empty: FireSlaAlertsResult = {
    fired: [],
    notified: 0,
    automationsRun: 0,
  };
  if (!settings.warningsEnabled) return empty;

  const kinds = planSlaAlerts(ticket, now, settings.atRiskPercent);
  if (!kinds.length) return empty;

  // Claim each kind in the ledger; only freshly inserted rows are announced.
  const fired: SlaAlertKind[] = [];
  for (const kind of kinds) {
    const inserted = await db
      .insert(slaAlerts)
      .values({ tenantId, ticketId: ticket.id, kind })
      .onConflictDoNothing()
      .returning({ id: slaAlerts.id });
    if (inserted.length) fired.push(kind);
  }
  if (!fired.length) return empty;

  const isWarning = (k: SlaAlertKind) => k.endsWith("at_risk");
  const hasWarning = fired.some(isWarning);
  const hasBreach = fired.some((k) => !isWarning(k));

  const baseTargets = [ticket.assigneeId, ...(ticket.followers ?? [])].filter(
    Boolean,
  ) as string[];
  let targets = [...new Set(baseTargets)];
  if (hasBreach && settings.escalateToManagers) {
    const managers = await tenantScopedUserIds(tenantId, "ticket.assign");
    targets = [...new Set([...targets, ...managers])];
  }

  let notified = 0;
  if (targets.length) {
    if (hasBreach) {
      await notifyUsers(tenantId, targets, {
        title: `SLA breached: #${ticket.number}`,
        body: `${ticket.subject} - the response or resolution deadline has passed.`,
        type: "sla",
        link: `/dashboard/tickets/${ticket.id}`,
      });
      notified = targets.length;
    } else if (hasWarning) {
      await notifyUsers(tenantId, targets, {
        title: `SLA at risk: #${ticket.number}`,
        body: `${ticket.subject} - the deadline is close.`,
        type: "sla",
        link: `/dashboard/tickets/${ticket.id}`,
      });
      notified = targets.length;
    }
  }

  const breachKinds = fired.filter((k) => !isWarning(k));
  const warningKinds = fired.filter(isWarning);
  if (hasBreach) {
    await addTicketEvent({
      tenantId,
      ticketId: ticket.id,
      type: "sla",
      actorName: "SLA monitor",
      message: `SLA breached (${breachKinds.map(breachLabel).join(", ")})`,
      meta: { kinds: fired },
    });
  } else if (hasWarning) {
    await addTicketEvent({
      tenantId,
      ticketId: ticket.id,
      type: "sla",
      actorName: "SLA monitor",
      message: `SLA at risk (${warningKinds.map(breachLabel).join(", ")})`,
      meta: { kinds: fired },
    });
  }

  // Run tenant automations bound to the SLA events (department/group scoped).
  let automationsRun = 0;
  if (fired.length) {
    const { runAutomations } = await import("./automation");
    const { customers } = await import("@/lib/db/schema");
    const customer = ticket.customerId
      ? ((
          await db
            .select({ email: customers.email, company: customers.company })
            .from(customers)
            .where(eq(customers.id, ticket.customerId))
            .limit(1)
        )[0] ?? null)
      : null;
    const ctx = {
      subject: ticket.subject,
      body: "",
      priority: ticket.priority,
      channel: ticket.channel,
      type: ticket.type,
      tags: ticket.tags ?? [],
      customerEmail: customer?.email ?? null,
      customerCompany: customer?.company ?? null,
    };
    const events: Array<"sla.at_risk" | "sla.breached"> = hasBreach
      ? ["sla.breached"]
      : ["sla.at_risk"];
    // workflows bound to the same SLA events run alongside automations.
    const { runWorkflows, buildWorkflowContext } = await import("./workflows");
    const workflowCtx = await buildWorkflowContext(tenantId, ticket);
    for (const event of events) {
      await runAutomations({ tenantId, ticket, event, ctx, actorId: null });
      await runWorkflows({
        tenantId,
        ticket,
        event,
        ctx: workflowCtx,
        actorId: null,
      });
      automationsRun++;
    }
  }

  return { fired, notified, automationsRun };
}

function breachLabel(kind: SlaAlertKind): string {
  switch (kind) {
    case "fr_at_risk":
      return "first response at risk";
    case "res_at_risk":
      return "resolution at risk";
    case "fr_breached":
      return "first response breached";
    case "res_breached":
      return "resolution breached";
  }
}

/**
 * Full sweep for one tenant (cron entry point). Recomputes stored SLA status
 * and fires any due warnings/breaches. Safe to run repeatedly.
 */
export async function runSlaMonitor(
  tenantId: string,
  opts: { now?: Date } = {},
): Promise<{
  checked: number;
  updated: number;
  breached: number;
  alertsFired: number;
  notifications: number;
}> {
  const now = opts.now ?? new Date();
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) {
    return {
      checked: 0,
      updated: 0,
      breached: 0,
      alertsFired: 0,
      notifications: 0,
    };
  }
  // Load tenant settings once per sweep instead of once per open ticket.
  const alertsEnabled = isFeatureEnabled("slaMonitor", tenant.settings);
  const settings = getSettings(tenant.settings);
  const rows = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.tenantId, tenantId), ne(tickets.status, "closed")));
  // Custom statuses map onto the four workflow stages; anything in the closed
  // stage is final and leaves the sweep.
  const stageMap = await getStatusStageMap(tenantId).catch(
    () => ({}) as Record<string, string>,
  );
  const stageOf = (key: string) => stageMap[key] ?? fallbackStage(key);

  let updated = 0;
  let breached = 0;
  let alertsFired = 0;
  let notifications = 0;

  for (const t of rows) {
    const statusStage = stageOf(t.status);
    if (statusStage === "closed") continue;
    const status = effectiveSlaStatus({ ...t, statusStage }, now);
    if (status === "breached") breached++;
    if (status !== t.slaStatus) {
      await db
        .update(tickets)
        .set({ slaStatus: status })
        .where(eq(tickets.id, t.id));
      updated++;
    }
    if (!alertsEnabled || !settings.sla.warningsEnabled) continue;
    const result = await fireSlaAlertsWithSettings(
      tenantId,
      { ...t, statusStage, slaStatus: status },
      now,
      settings.sla,
    );
    alertsFired += result.fired.length;
    notifications += result.notified;
  }

  return {
    checked: rows.length,
    updated,
    breached,
    alertsFired,
    notifications,
  };
}
