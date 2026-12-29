/**
 * WhatsApp routing service (Phase 3).
 *
 * Runs when a new inbound WhatsApp ticket is created:
 *  - reads the tenant's WhatsApp settings (business hours, manual/round-robin,
 *    after-hours auto-reply),
 *  - finds online eligible agents and the durable round-robin cursor,
 *  - applies `decideWhatsAppAssignment`,
 *  - assigns the ticket, advances the cursor, logs the decision/transfer and
 *    notifies the agent,
 *  - leaves it unassigned and alerts supervisors when nobody is eligible,
 *  - queues the after-hours auto-reply through the existing outbound ledger.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  departments,
  tenants,
  ticketTransfers,
  tickets,
  userDepartments,
  users,
  whatsappRoutingCursors,
  whatsappRoutingDecisions,
} from "@/lib/db/schema";
import { getSettings } from "@/lib/settings";
import { isAvailabilityOnline } from "@/lib/chat-engagement";
import { addTicketEvent, notifyUsers } from "./events";
import { writeAudit } from "@/lib/audit";
import {
  decideWhatsAppAssignment,
  type WhatsAppAssignmentReason,
} from "@/lib/channels/whatsapp-routing";
import { normalizeWhatsAppAddress } from "@/lib/channels/whatsapp-outbound";
import { insertQueuedWhatsAppMessage } from "@/lib/channels/whatsapp-outbound";

export type RoutableWhatsAppTicket = {
  id: string;
  number: number;
  subject: string;
  departmentId: string | null;
  groupId: string | null;
  metadata?: Record<string, unknown> | null;
};

/** Online active staff eligible for automatic assignment. */
export async function listOnlineEligibleAgentIds(args: {
  tenantId: string;
  departmentId?: string | null;
  isRestricted?: boolean;
}): Promise<string[]> {
  const staff = await db
    .select({ id: users.id, availability: users.availability })
    .from(users)
    .where(
      and(
        eq(users.tenantId, args.tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    );
  let ids = staff
    .filter((u) => isAvailabilityOnline(u.availability))
    .map((u) => u.id);
  if (args.isRestricted && args.departmentId) {
    const members = await db
      .select({ userId: userDepartments.userId })
      .from(userDepartments)
      .where(
        and(
          eq(userDepartments.tenantId, args.tenantId),
          eq(userDepartments.departmentId, args.departmentId),
          eq(userDepartments.isActive, true),
        ),
      );
    const allowed = new Set(members.map((m) => m.userId));
    ids = ids.filter((id) => allowed.has(id));
  }
  return ids;
}

/** Active tenant supervisors/admins to alert when a ticket is left unassigned. */
export async function listSupervisorIds(tenantId: string): Promise<string[]> {
  // Active tenant admins (legacy owner/admin) plus anyone holding an active
  // RBAC V2 role that supervises agents (tenant_admin, department_manager,
  // group_supervisor). Fully-qualified SQL avoids ambiguity between joined
  // tenant_id columns.
  const rows = await db.execute(sql`
    select u.id
    from users u
    where u.tenant_id = ${tenantId}
      and u.is_active = true
      and u.role in ('owner', 'admin', 'agent')
      and (
        u.role in ('owner', 'admin')
        or exists (
          select 1
          from role_assignments ra
          join roles r on r.id = ra.role_id
          where ra.tenant_id = u.tenant_id
            and ra.user_id = u.id
            and ra.is_active = true
            and r.is_active = true
            and r.key in ('tenant_admin', 'department_manager', 'group_supervisor')
        )
      )
  `);
  return (rows as unknown as Array<{ id: string }>).map((r) => r.id);
}
async function connectionAddress(
  tenantId: string,
  connectionId: string,
): Promise<string | null> {
  const [conn] = await db
    .select({ address: channelConnections.address })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, connectionId),
        eq(channelConnections.tenantId, tenantId),
        eq(channelConnections.type, "whatsapp"),
      ),
    )
    .limit(1);
  return conn?.address ?? null;
}

export type RoutedWhatsAppTicket = {
  outcome: "assigned" | "unassigned";
  reason: WhatsAppAssignmentReason | "already_assigned";
  assigneeId: string | null;
  withinBusinessHours: boolean;
  afterHoursReply: string | null;
  afterHoursReplyQueued: boolean;
  alertSupervisors: boolean;
  strategy: string;
};

/**
 * Route a newly created inbound WhatsApp ticket. Never throws for optional
 * side effects (after-hours auto-reply, supervisor notification) so a routing
 * notification problem cannot lose the customer's message.
 */
export async function routeNewWhatsAppTicket(args: {
  tenantId: string;
  connectionId: string;
  ticket: RoutableWhatsAppTicket;
  waId: string;
  now?: Date;
}): Promise<RoutedWhatsAppTicket> {
  const { tenantId, connectionId, ticket } = args;
  const now = args.now ?? new Date();
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const settings = getSettings(tenant?.settings).whatsapp;

  let isRestricted = false;
  if (ticket.departmentId) {
    const [dept] = await db
      .select({ isRestricted: departments.isRestricted })
      .from(departments)
      .where(
        and(
          eq(departments.id, ticket.departmentId),
          eq(departments.tenantId, tenantId),
        ),
      )
      .limit(1);
    isRestricted = dept?.isRestricted === true;
  }

  const onlineAgentIds = await listOnlineEligibleAgentIds({
    tenantId,
    departmentId: ticket.departmentId,
    isRestricted,
  });

  const [cursor] = await db
    .select({ lastAssignedUserId: whatsappRoutingCursors.lastAssignedUserId })
    .from(whatsappRoutingCursors)
    .where(
      and(
        eq(whatsappRoutingCursors.tenantId, tenantId),
        eq(whatsappRoutingCursors.connectionId, connectionId),
      ),
    )
    .limit(1);

  const decision = decideWhatsAppAssignment(
    {
      strategy: settings.assignment,
      businessHours: settings.businessHours,
      onlineAgentIds,
      lastAssignedUserId: cursor?.lastAssignedUserId ?? null,
      afterHoursMessage: settings.afterHoursMessage,
      afterHoursAutoReply: settings.afterHoursAutoReply,
      now,
    },
    now,
  );

  let assigneeId: string | null = null;
  if (decision.outcome === "assigned" && decision.assigneeId) {
    const [updated] = await db
      .update(tickets)
      .set({ assigneeId: decision.assigneeId, updatedAt: now })
      .where(
        and(
          eq(tickets.id, ticket.id),
          eq(tickets.tenantId, tenantId),
          sql`${tickets.assigneeId} is null`,
        ),
      )
      .returning({ id: tickets.id, assigneeId: tickets.assigneeId });
    if (updated?.assigneeId) {
      assigneeId = updated.assigneeId;
      await db
        .insert(ticketTransfers)
        .values({
          tenantId,
          ticketId: ticket.id,
          fromDepartmentId: ticket.departmentId,
          toDepartmentId: ticket.departmentId,
          fromGroupId: ticket.groupId,
          toGroupId: ticket.groupId,
          fromAssigneeId: null,
          toAssigneeId: assigneeId,
          actorId: null,
          reason: "Round-robin auto-assignment",
        })
        .catch((error) => {
          console.error("WhatsApp transfer log failed", error);
        });
      await db
        .insert(whatsappRoutingCursors)
        .values({
          tenantId,
          connectionId,
          lastAssignedUserId: assigneeId,
          lastAssignedAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            whatsappRoutingCursors.tenantId,
            whatsappRoutingCursors.connectionId,
          ],
          set: {
            lastAssignedUserId: assigneeId,
            lastAssignedAt: now,
            updatedAt: now,
          },
        })
        .catch((error) => {
          console.error("WhatsApp routing cursor update failed", error);
        });
      const [agent] = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(
          and(eq(users.id, assigneeId), eq(users.tenantId, tenantId)),
        )
        .limit(1);
      await addTicketEvent({
        tenantId,
        ticketId: ticket.id,
        type: "assigned",
        actorName: "WhatsApp router",
        message: `auto-assigned the ticket to ${agent?.name ?? "an agent"} via round-robin`,
        meta: { strategy: "round_robin", reason: "assigned" },
        createdAt: now,
      }).catch(() => {});
      await writeAudit({
        tenantId,
        actorId: null,
        actorName: "WhatsApp router",
        action: "ticket.whatsapp_assigned",
        entityType: "ticket",
        entityId: ticket.id,
        details: {
          assigneeId,
          strategy: "round_robin",
          connectionId,
        },
      });
      await notifyUsers(tenantId, [assigneeId], {
        title: `Ticket #${ticket.number} assigned to you`,
        body: ticket.subject,
        type: "assignment",
        link: `/dashboard/tickets/${ticket.id}`,
      }).catch(() => {});
    }
  }

  // After-hours auto-reply goes through the same durable outbound ledger.
  // Phase 5: business-initiated auto-replies are blocked for contacts who
  // have opted out (STOP/UNSUBSCRIBE/OPT OUT).
  let afterHoursQueued = false;
  let afterHoursOptedOut = false;
  if (decision.afterHoursReply) {
    const { isWhatsAppContactOptedOut } = await import(
      "@/lib/services/whatsapp-consent"
    );
    afterHoursOptedOut = await isWhatsAppContactOptedOut({
      tenantId,
      connectionId,
      waId: args.waId,
    });
    if (afterHoursOptedOut) {
      console.log(
        `WhatsApp after-hours auto-reply skipped: contact opted out (tenant ${tenantId})`,
      );
    }
  }
  if (decision.afterHoursReply && !afterHoursOptedOut) {
    try {
      const fromWaId = await connectionAddress(tenantId, connectionId);
      await insertQueuedWhatsAppMessage({
        tenantId,
        ticketId: ticket.id,
        connectionId,
        to: args.waId,
        fromWaId: fromWaId ? normalizeWhatsAppAddress(fromWaId) : null,
        body: decision.afterHoursReply,
      });
      afterHoursQueued = true;
      await addTicketEvent({
        tenantId,
        ticketId: ticket.id,
        type: "reply",
        actorName: "WhatsApp auto-reply",
        message: "queued the after-hours auto-reply",
        meta: { reason: "after_hours" },
        createdAt: now,
      }).catch(() => {});
    } catch (error) {
      console.error("WhatsApp after-hours auto-reply queueing failed", error);
    }
  }

  const outcome =
    assigneeId !== null
      ? ("assigned" as const)
      : decision.outcome === "assigned"
        ? ("unassigned" as const)
        : decision.outcome;
  const reason =
    decision.outcome === "assigned" && assigneeId === null
      ? "already_assigned"
      : decision.reason;

  await db
    .insert(whatsappRoutingDecisions)
    .values({
      tenantId,
      connectionId,
      ticketId: ticket.id,
      strategy: decision.strategy,
      outcome,
      reason,
      assigneeId,
      metadata: {
        withinBusinessHours: decision.withinBusinessHours,
        afterHoursReplyQueued: afterHoursQueued,
        onlineAgentCount: onlineAgentIds.length,
      },
      createdAt: now,
    })
    .catch((error) => {
      console.error("WhatsApp routing decision log failed", error);
    });

  if (decision.alertSupervisors) {
    try {
      const supervisorIds = await listSupervisorIds(tenantId);
      await notifyUsers(tenantId, supervisorIds, {
        title:
          decision.reason === "after_hours"
            ? `WhatsApp ticket #${ticket.number} waiting (after hours)`
            : `WhatsApp ticket #${ticket.number} needs assignment`,
        body:
          decision.reason === "after_hours"
            ? "Received outside business hours. No agent was assigned; the customer received the after-hours message."
            : "No online agent was eligible. Assign the ticket manually.",
        type: "ticket",
        link: `/dashboard/tickets/${ticket.id}`,
      });
    } catch (error) {
      console.error("WhatsApp supervisor alert failed", error);
    }
  }

  return {
    strategy: decision.strategy,
    withinBusinessHours: decision.withinBusinessHours,
    afterHoursReply: decision.afterHoursReply,
    afterHoursReplyQueued: afterHoursQueued,
    alertSupervisors: decision.alertSupervisors,
    outcome,
    reason,
    assigneeId,
  };
}

export async function listWhatsAppRoutingDecisions(
  tenantId: string,
  ticketId?: string,
): Promise<
  Array<{
    id: string;
    connectionId: string;
    ticketId: string | null;
    strategy: string;
    outcome: string;
    reason: string;
    assigneeId: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
  }>
> {
  const rows = await db
    .select()
    .from(whatsappRoutingDecisions)
    .where(
      ticketId
        ? and(
            eq(whatsappRoutingDecisions.tenantId, tenantId),
            eq(whatsappRoutingDecisions.ticketId, ticketId),
          )
        : eq(whatsappRoutingDecisions.tenantId, tenantId),
    )
    .orderBy(sql`${whatsappRoutingDecisions.createdAt} desc`)
    .limit(100);
  return rows.map((r) => ({
    id: r.id,
    connectionId: r.connectionId,
    ticketId: r.ticketId,
    strategy: r.strategy,
    outcome: r.outcome,
    reason: r.reason,
    assigneeId: r.assigneeId,
    metadata: (r.metadata ?? {}) as Record<string, unknown>,
    createdAt: new Date(r.createdAt).toISOString(),
  }));
}

