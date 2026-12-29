import { db } from "@/lib/db";
import {
  automationRules,
  departments,
  tickets,
  users,
  teamMembers,
  teams,
  customers,
  type Ticket,
  type AutomationCondition,
  type AutomationAction,
} from "@/lib/db/schema";
import { and, eq, sql, inArray, desc } from "drizzle-orm";
import { addTicketEvent, notifyUsers } from "./events";
import { appUrl, sendEmail } from "./email";
import { PRIORITY_LABELS, CHANNEL_LABELS } from "@/lib/utils";
import { listActiveTicketStatuses } from "./ticket-statuses";
import { statusLabelFromList } from "@/lib/ticket-statuses";
import { broadcastCallSignal } from "./chat-call-signals";
import { latestCallForTenant } from "./chat-call-log";

export type AutomationContext = {
  subject: string;
  body: string;
  priority: string;
  channel: string;
  type: string;
  tags: string[];
  customerEmail?: string | null;
  customerCompany?: string | null;
};

export function matchesConditions(
  conditions: AutomationCondition[] | null | undefined,
  ctx: AutomationContext,
): boolean {
  if (!conditions || conditions.length === 0) return true;
  const valueOf = (field: AutomationCondition["field"]): string => {
    switch (field) {
      case "priority":
        return ctx.priority;
      case "channel":
        return ctx.channel;
      case "subject":
        return ctx.subject;
      case "body":
        return ctx.body;
      case "type":
        return ctx.type;
      case "customerCompany":
        return ctx.customerCompany ?? "";
      case "customerEmailDomain":
        return (ctx.customerEmail ?? "").split("@")[1] ?? "";
      case "tag":
        return ctx.tags.join(",");
      default:
        return "";
    }
  };
  return conditions.every((c) => {
    const actual = valueOf(c.field).toLowerCase();
    const expected = (c.value ?? "").toLowerCase();
    switch (c.op) {
      case "is":
        return actual === expected;
      case "is_not":
        return actual !== expected;
      case "contains":
        return actual.includes(expected);
      case "not_contains":
        return !actual.includes(expected);
      case "in":
        return expected
          .split(",")
          .map((s) => s.trim())
          .includes(actual);
      default:
        return false;
    }
  });
}

export type AgentLoad = { id: string; name: string; load: number };

/** Shared by the automation engine and the workflow engine. */
export async function leastLoadedAgent(
  tenantId: string,
  teamId?: string,
): Promise<AgentLoad | null> {
  // "Open work" spans every active status in the open + pending stages,
  // including tenant-custom ones.
  const activeKeys = (await listActiveTicketStatuses(tenantId))
    .filter((s) => s.stage === "open" || s.stage === "pending")
    .map((s) => s.key);
  const loadKeys = activeKeys.length ? activeKeys : ["open", "pending"];
  const loadSql = sql.join(
    loadKeys.map((k) => sql`${k}`),
    sql`, `,
  );
  const rows = teamId
    ? await db.execute(sql`
        select u.id, u.name, count(t.id) filter (where t.status in (${loadSql}))::int as load
        from users u
        left join tickets t on t.assignee_id = u.id and t.tenant_id = u.tenant_id
        where u.tenant_id = ${tenantId}
          and u.is_active = true
          and u.role in ('owner','admin','agent')
          and u.availability <> 'offline'
          and exists (select 1 from team_members tm where tm.user_id = u.id and tm.team_id = ${teamId} and tm.is_active = true)
        group by u.id, u.name
        order by load asc, u.name asc
        limit 1`)
    : await db.execute(sql`
        select u.id, u.name, count(t.id) filter (where t.status in (${loadSql}))::int as load
        from users u
        left join tickets t on t.assignee_id = u.id and t.tenant_id = u.tenant_id
        where u.tenant_id = ${tenantId}
          and u.is_active = true
          and u.role in ('owner','admin','agent')
          and u.availability <> 'offline'
        group by u.id, u.name
        order by load asc, u.name asc
        limit 1`);

  const list = rows as unknown as AgentLoad[];
  return list[0] ?? null;
}

/**
 * Runs active automation rules for a ticket and returns the updated ticket.
 * Rules are evaluated in `position` order; every change is recorded on the
 * ticket timeline so agents can see why something happened.
 */
export type AutomationEvent = "ticket.created" | "sla.at_risk" | "sla.breached";

export async function runAutomations(params: {
  tenantId: string;
  ticket: Ticket;
  event?: AutomationEvent;
  ctx: AutomationContext;
  actorId?: string | null;
}): Promise<Ticket> {
  const { tenantId, ctx } = params;
  const ticket = params.ticket;
  const event = params.event ?? "ticket.created";

  // Rules are tenant-wide when unscoped, otherwise they only apply inside
  // their department/group scope columns.
  const rules = await db
    .select()
    .from(automationRules)
    .where(
      and(
        eq(automationRules.tenantId, tenantId),
        eq(automationRules.event, event),
        eq(automationRules.active, true),
        sql`(${automationRules.departmentId} is null or ${automationRules.departmentId} = ${ticket.departmentId ?? null})`,
        sql`(${automationRules.groupId} is null or ${automationRules.groupId} = ${ticket.groupId ?? null})`,
      ),
    )
    .orderBy(automationRules.position, automationRules.createdAt);

  if (!rules.length) return params.ticket;

  const activeStatuses = await listActiveTicketStatuses(tenantId);
  const activeStatusKeys = new Set(activeStatuses.map((s) => s.key));
  let current: Ticket = { ...params.ticket };
  let changed = false;

  for (const rule of rules) {
    if (!matchesConditions(rule.conditions, ctx)) continue;
    const parts: string[] = [];
    const assignmentTargets: string[] = [];
    let replyText: string | null = null;
    const actions: AutomationAction[] = rule.actions ?? [];

    for (const action of actions) {
      switch (action.type) {
        case "assign_least_loaded": {
          const pick = await leastLoadedAgent(
            tenantId,
            action.value || undefined,
          );
          if (pick) {
            current = { ...current, assigneeId: pick.id };
            changed = true;
            assignmentTargets.push(pick.id);
            parts.push(
              `assigned to ${pick.name} (least loaded - ${pick.load} open)`,
            );
          }
          break;
        }
        case "route_to_department": {
          if (!action.value) break;
          const [department] = await db
            .select({ id: departments.id, name: departments.name })
            .from(departments)
            .where(eq(departments.id, action.value))
            .limit(1);
          if (department) {
            current = { ...current, departmentId: department.id };
            changed = true;
            parts.push(`routed to department ${department.name}`);
          }
          break;
        }
        case "route_to_group": {
          if (!action.value) break;
          const [group] = await db
            .select({ id: teams.id, name: teams.name })
            .from(teams)
            .where(eq(teams.id, action.value))
            .limit(1);
          if (group) {
            current = { ...current, groupId: group.id };
            changed = true;
            parts.push(`routed to group ${group.name}`);
          }
          break;
        }
        case "transfer_call": {
          // Transfer the most recent live-chat voice call for this tenant to
          // another agent. `action.value` optionally scopes the target search
          // to a team. No-ops when there is no recent call.
          const call = latestCallForTenant(tenantId);
          if (!call) break;
          const pick = await leastLoadedAgent(
            tenantId,
            action.value || undefined,
          );
          if (pick) {
            broadcastCallSignal({
              tenantId,
              conversationId: call.conversationId,
              callId: call.callId,
              payload: {
                action: "transfer",
                targetAgent: pick.id,
                targetUserId: pick.id,
                targetAgentName: pick.name,
                from: "automation" as const,
              },
              tenant: true,
            });
            current = { ...current, assigneeId: pick.id };
            changed = true;
            assignmentTargets.push(pick.id);
            parts.push(`transferred the live call to ${pick.name}`);
          }
          break;
        }
        case "assign_user": {
          if (!action.value) break;
          const [u] = await db
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(
              and(eq(users.id, action.value), eq(users.tenantId, tenantId)),
            )
            .limit(1);
          if (u) {
            current = { ...current, assigneeId: u.id };
            changed = true;
            assignmentTargets.push(u.id);
            parts.push(`assigned to ${u.name}`);
          }
          break;
        }
        case "assign_team": {
          if (!action.value) break;
          const [team] = await db
            .select({
              id: teams.id,
              name: teams.name,
              isActive: teams.isActive,
            })
            .from(teams)
            .where(
              and(eq(teams.id, action.value), eq(teams.tenantId, tenantId)),
            )
            .limit(1);
          if (team && team.isActive !== false) {
            current = { ...current, teamId: team.id, groupId: team.id };
            changed = true;
            parts.push(`assigned to team ${team.name}`);
            const members = await db
              .select({ userId: teamMembers.userId })
              .from(teamMembers)
              .where(
                and(
                  eq(teamMembers.teamId, team.id),
                  eq(teamMembers.isActive, true),
                ),
              );
            assignmentTargets.push(...members.map((m) => m.userId));
          }
          break;
        }
        case "set_priority": {
          if (["low", "medium", "high", "urgent"].includes(action.value)) {
            current = {
              ...current,
              priority: action.value as Ticket["priority"],
            };
            changed = true;
            parts.push(`set priority to ${PRIORITY_LABELS[action.value]}`);
          }
          break;
        }
        case "set_status": {
          if (action.value && activeStatusKeys.has(action.value)) {
            current = { ...current, status: action.value };
            changed = true;
            parts.push(
              `set status to ${statusLabelFromList(activeStatuses, action.value)}`,
            );
          }
          break;
        }
        case "set_type": {
          if (action.value) {
            current = { ...current, type: action.value };
            changed = true;
            parts.push(`set type to ${action.value}`);
          }
          break;
        }
        case "add_tag": {
          if (action.value && !current.tags.includes(action.value)) {
            current = { ...current, tags: [...current.tags, action.value] };
            changed = true;
            parts.push(`added tag “${action.value}”`);
          }
          break;
        }
        case "notify_team": {
          parts.push("notified the team");
          break;
        }
        case "auto_reply": {
          replyText = action.value || rule.description || "";
          if (replyText) parts.push("sent auto-acknowledgement");
          break;
        }
      }
    }

    if (actionTypes(actions).includes("notify_team")) {
      const targets = assignmentTargets.length
        ? assignmentTargets
        : await teamOrEveryone(tenantId, current.teamId);
      if (targets.length) {
        await notifyUsers(tenantId, targets, {
          title: `Automation: ${rule.name} · ticket ${ticket.number}`,
          body: ticket.subject,
          link: `/dashboard/tickets/${ticket.id}`,
          type: "automation",
        });
      }
    }

    // On ticket creation the team-wide "New ticket" notification below already
    // reaches the assignee, so skip a duplicate assignment alert.
    if (
      assignmentTargets.length &&
      !actionTypes(actions).includes("notify_team") &&
      event !== "ticket.created"
    ) {
      await notifyUsers(tenantId, assignmentTargets, {
        title: `Ticket ${ticket.number} assigned to you`,
        body: ticket.subject,
        link: `/dashboard/tickets/${ticket.id}`,
        type: "assignment",
      });
    }

    if (replyText) {
      const [customer] = current.customerId
        ? await db
            .select()
            .from(customers)
            .where(eq(customers.id, current.customerId))
            .limit(1)
        : [];
      if (customer?.email) {
        const trackUrl = `${appUrl()}/portal/tickets/${current.id}?token=${current.portalToken ?? ""}`;
        await sendEmail({
          tenantId,
          to: customer.email,
          subject: `We've received your request · ${ticket.number} - ${ticket.subject}`,
          content: {
            eyebrow: `Received · Ticket #${current.number}`,
            heading: "We've received your request",
            preheader: `Thanks ${customer.name || "for reaching out"} — here's a confirmation of “${current.subject}”.`,
            greeting: `Hi ${customer.name || "there"},`,
            paragraphs: [
              "Thanks for reaching out. We've logged your request and shared a confirmation from our team below:",
            ],
            quote: replyText,
            details: [
              { label: "Ticket", value: `#${current.number}` },
              { label: "Subject", value: current.subject },
              { label: "Status", value: "Open" },
            ],
            cta: { label: "Track your request", url: trackUrl },
            footnote:
              "We'll email you as soon as there's an update. You can also reply to this email to add more details.",
          },
          kind: "acknowledgement",
          ticketId: current.id,
        });
      }
    }

    if (parts.length) {
      await addTicketEvent({
        tenantId,
        ticketId: ticket.id,
        type: "automation",
        actorName: "Automation",
        message: `Rule “${rule.name}” ${parts.join(", ")}`,
        meta: { ruleId: rule.id },
      });
    }

    await db
      .update(automationRules)
      .set({ runCount: sql`${automationRules.runCount} + 1` })
      .where(eq(automationRules.id, rule.id));
  }

  if (changed) {
    const [updated] = await db
      .update(tickets)
      .set({
        assigneeId: current.assigneeId,
        departmentId: current.departmentId,
        teamId: current.teamId,
        groupId: current.groupId,
        priority: current.priority,
        status: current.status,
        type: current.type,
        tags: current.tags,
        updatedAt: new Date(),
      })
      .where(eq(tickets.id, current.id))
      .returning();
    return updated;
  }

  return current;
}

function actionTypes(actions: AutomationAction[]): string[] {
  return actions.map((a) => a.type);
}

async function teamOrEveryone(
  tenantId: string,
  teamId: string | null,
): Promise<string[]> {
  if (teamId) {
    const members = await db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(
        and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)),
      );
    if (members.length) return members.map((m) => m.userId);
  }
  const agents = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    );
  return agents.map((a) => a.id);
}

/** Human-readable summary of a rule for the automations UI. */
export function describeConditions(
  conditions: AutomationCondition[] | null | undefined,
): string {
  if (!conditions?.length) return "All tickets";
  const fieldLabels: Record<string, string> = {
    priority: "Priority",
    channel: "Channel",
    subject: "Subject",
    body: "Description",
    type: "Type",
    customerCompany: "Customer company",
    customerEmailDomain: "Customer email domain",
    tag: "Tag",
  };
  return conditions
    .map((c) => {
      const op =
        c.op === "is"
          ? "is"
          : c.op === "is_not"
            ? "is not"
            : c.op === "contains"
              ? "contains"
              : c.op === "not_contains"
                ? "does not contain"
                : "is one of";
      const val =
        c.field === "priority"
          ? (PRIORITY_LABELS[c.value] ?? c.value)
          : c.field === "channel"
            ? (CHANNEL_LABELS[c.value] ?? c.value)
            : c.value;
      return `${fieldLabels[c.field] ?? c.field} ${op} “${val}”`;
    })
    .join(" and ");
}
