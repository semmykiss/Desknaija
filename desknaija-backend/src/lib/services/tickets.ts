import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import {
  tickets,
  messages,
  customers,
  slaPolicies,
  auditLogs,
  ticketEvents,
  tenants,
  users,
  teams,
  departments,
  type Ticket,
  type Message,
  type TicketEvent,
  type Customer,
} from "@/lib/db/schema";
import {
  eq,
  and,
  or,
  desc,
  asc,
  sql,
  count,
  inArray,
  isNull,
  ne,
  type SQL,
} from "drizzle-orm";
import type { Actor } from "@/lib/authz/policy";
import { canSeeTicket } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { getDefaultDepartment } from "./rbac";
import { calculateSla, effectiveSlaStatus } from "./sla";
import { getSettings } from "@/lib/settings";
import { addTicketEvent, notifyUsers } from "./events";
import { writeAudit } from "@/lib/audit";
import { sendEmail, appUrl } from "./email";
import { runAutomations } from "./automation";
import {
  PRIORITY_LABELS,
  CHANNEL_LABELS,
  TICKET_TYPE_LABELS,
} from "@/lib/utils";
import {
  getStatusStageMap,
  getDefaultTicketStatusKey,
  getTicketStatusKeyForStage,
  resolveStatusStage,
} from "./ticket-statuses";
import type { TicketStatusStage } from "@/lib/ticket-statuses";

export function token(): string {
  return randomBytes(24).toString("hex");
}

export type CreateTicketInput = {
  tenantId: string;
  subject: string;
  body: string;
  customerId?: string | null;
  assigneeId?: string | null;
  /** Legacy alias for the owning group. */
  teamId?: string | null;
  /** Owning department. Defaults to the group's department, else the tenant's default department. */
  departmentId?: string | null;
  /** Owning group (mirrored into legacy `team_id`). */
  groupId?: string | null;
  priority?: Ticket["priority"];
  channel?: Ticket["channel"];
  type?: string;
  category?: string | null;
  authorName: string;
  authorId?: string | null;
  tags?: string[];
  source?: string;
  /** validated custom field values (keyed by field slug). */
  customFields?: Record<string, unknown>;
  /** catalogue service this ticket was filed for. */
  serviceId?: string | null;
};

export async function createTicket(input: CreateTicketInput): Promise<Ticket> {
  const { tenantId } = input;

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const settings = getSettings(tenant?.settings);

  // every ticket belongs to exactly one department and at most one group.
  const requestedGroupId = input.groupId ?? input.teamId ?? null;
  let group: { id: string; departmentId: string | null } | null = null;
  if (requestedGroupId) {
    const [g] = await db
      .select({ id: teams.id, departmentId: teams.departmentId })
      .from(teams)
      .where(
        and(
          eq(teams.id, requestedGroupId),
          eq(teams.tenantId, tenantId),
          eq(teams.isActive, true),
        ),
      )
      .limit(1);
    if (!g) throw new Error("Group not found");
    group = g;
  }
  const departmentId =
    input.departmentId ??
    group?.departmentId ??
    (await getDefaultDepartment(tenantId))?.id ??
    null;
  if (departmentId) {
    const [dept] = await db
      .select({ id: departments.id })
      .from(departments)
      .where(
        and(
          eq(departments.id, departmentId),
          eq(departments.tenantId, tenantId),
          eq(departments.isActive, true),
        ),
      )
      .limit(1);
    if (!dept) throw new Error("Department not found");
    if (group && group.departmentId !== dept.id)
      throw new Error("Group does not belong to the chosen department");
  }

  // SLA policy precedence: group-scoped > department-scoped > tenant default.
  const policies = await db
    .select()
    .from(slaPolicies)
    .where(eq(slaPolicies.tenantId, tenantId));
  const policy =
    (group && policies.find((p) => p.groupId === group!.id)) ||
    (departmentId &&
      policies.find((p) => p.departmentId === departmentId && !p.groupId)) ||
    policies.find((p) => p.isDefault && !p.departmentId && !p.groupId) ||
    policies.find((p) => p.isDefault) ||
    null;

  const [{ nextNumber = 1 } = {}] = await db
    .select({
      nextNumber: sql<number>`coalesce(max(${tickets.number}), 0) + 1`,
    })
    .from(tickets)
    .where(eq(tickets.tenantId, tenantId));

  const createdAt = new Date();
  const priority = input.priority ?? "medium";
  const sla = calculateSla({
    createdAt,
    priority,
    firstResponseMinutes: policy?.firstResponseMinutes ?? 60,
    resolutionMinutes: policy?.resolutionMinutes ?? 1440,
    targets: policy?.targets ?? null,
    businessHoursOnly: policy?.businessHoursOnly ?? true,
    businessHours: settings.businessHours,
    holidays: settings.holidays,
  });

  const [ticket] = await db
    .insert(tickets)
    .values({
      tenantId,
      number: nextNumber,
      subject: input.subject,
      // Phase: editable statuses - use the tenant's default status key.
      status: await getDefaultTicketStatusKey(tenantId),
      priority,
      type: input.type ?? "question",
      category: input.category ?? null,
      channel: input.channel ?? "portal",
      customerId: input.customerId ?? null,
      assigneeId: input.assigneeId ?? null,
      teamId: group?.id ?? null,
      departmentId,
      groupId: group?.id ?? null,
      slaPolicyId: policy?.id ?? null,
      firstResponseDueAt: sla.firstResponseDueAt,
      dueAt: sla.dueAt,
      slaStatus: sla.status,
      portalToken: token(),
      csatToken: token(),
      tags: input.tags ?? [],
      customFields: input.customFields ?? {},
      serviceId: input.serviceId ?? null,
      metadata: input.source ? { source: input.source } : {},
    })
    .returning();

  await db.insert(messages).values({
    tenantId,
    ticketId: ticket.id,
    authorType: input.authorId ? "agent" : "customer",
    authorId: input.authorId ?? null,
    authorName: input.authorName,
    body: input.body,
    isInternal: false,
  });

  await addTicketEvent({
    tenantId,
    ticketId: ticket.id,
    type: "created",
    actorName: input.authorName,
    message: `created the ticket via ${CHANNEL_LABELS[ticket.channel] ?? ticket.channel}`,
  });

  await db.insert(auditLogs).values({
    tenantId,
    actorId: input.authorId ?? null,
    actorName: input.authorName,
    action: "ticket.created",
    entityType: "ticket",
    entityId: ticket.id,
    details: { subject: ticket.subject, channel: ticket.channel },
  });

  // Run automation rules (assignment, tagging, auto-acknowledgement…).
  const [customer] = ticket.customerId
    ? await db
        .select()
        .from(customers)
        .where(eq(customers.id, ticket.customerId))
        .limit(1)
    : [];
  let finalTicket = await runAutomations({
    tenantId,
    ticket,
    event: "ticket.created",
    actorId: input.authorId ?? null,
    ctx: {
      subject: ticket.subject,
      body: input.body,
      priority: ticket.priority,
      channel: ticket.channel,
      type: ticket.type,
      tags: ticket.tags,
      customerEmail: customer?.email ?? null,
      customerCompany: customer?.company ?? null,
    },
  });

  // multi-step workflows bound to ticket creation (no-op when the
  // workflowBuilder flag is off or no rules match).
  const { runWorkflows, buildWorkflowContext } = await import("./workflows");
  finalTicket = await runWorkflows({
    tenantId,
    ticket: finalTicket,
    event: "ticket.created",
    actorId: input.authorId ?? null,
    ctx: await buildWorkflowContext(tenantId, finalTicket, input.body),
  });

  // Notify every active staff member whose scope (and restricted-department
  // membership) lets them see the new ticket, including an assignee chosen by
  // automation. This is an incoming ticket, so the whole visible team gets it.
  const { usersWhoCanSeeTicket } = await import("@/lib/authz/tickets");
  const visibleIds = await usersWhoCanSeeTicket(tenantId, finalTicket);
  const toNotify = visibleIds.filter((id) => id !== input.authorId);
  await notifyUsers(tenantId, toNotify, {
    title: `New ticket #${ticket.number}`,
    body: ticket.subject,
    type: "ticket",
    link: `/dashboard/tickets/${ticket.id}`,
  });

  // Recompute dynamic SLA status for storage.
  finalTicket = await refreshStoredSla(finalTicket);
  return finalTicket;
}

export async function addMessage(params: {
  tenantId: string;
  ticketId: string;
  authorId: string;
  authorName: string;
  body: string;
  isInternal: boolean;
  resolve?: boolean;
}): Promise<Message> {
  const [ticket] = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.id, params.ticketId),
        eq(tickets.tenantId, params.tenantId),
      ),
    )
    .limit(1);
  if (!ticket) throw new Error("Ticket not found");

  const now = new Date();
  const [message] = await db
    .insert(messages)
    .values({
      tenantId: params.tenantId,
      ticketId: params.ticketId,
      authorType: "agent",
      authorId: params.authorId,
      authorName: params.authorName,
      body: params.body,
      isInternal: params.isInternal,
    })
    .returning();

  const updates: Partial<typeof tickets.$inferInsert> = { updatedAt: now };
  if (!ticket.firstResponseAt && !params.isInternal)
    updates.firstResponseAt = now;

  const currentStage = await resolveStatusStage(params.tenantId, ticket.status);
  if (
    params.resolve &&
    currentStage !== "resolved" &&
    currentStage !== "closed"
  ) {
    updates.status = await getTicketStatusKeyForStage(
      params.tenantId,
      "resolved",
    );
    updates.resolvedAt = now;
    updates.csatToken = ticket.csatToken ?? token();
  } else if (!params.resolve && currentStage === "open") {
    updates.status = await getTicketStatusKeyForStage(
      params.tenantId,
      "pending",
    );
  }

  await db.update(tickets).set(updates).where(eq(tickets.id, params.ticketId));

  await addTicketEvent({
    tenantId: params.tenantId,
    ticketId: params.ticketId,
    type: params.isInternal ? "note" : "reply",
    actorId: params.authorId,
    actorName: params.authorName,
    message: params.isInternal
      ? "added an internal note"
      : "replied to the customer",
    createdAt: now,
  });

  const [customer] = ticket.customerId
    ? await db
        .select()
        .from(customers)
        .where(eq(customers.id, ticket.customerId))
        .limit(1)
    : [];

  if (!params.isInternal) {
    const portalLink = `${appUrl()}/portal/tickets/${ticket.id}?token=${ticket.portalToken ?? ""}`;
    if (customer?.email) {
      await sendEmail({
        tenantId: params.tenantId,
        to: customer.email,
        subject: `Re: #${ticket.number} - ${ticket.subject}`,
        body: `${params.body}\n\n---\nView and reply to this request: ${portalLink}`,
        kind: "reply",
        ticketId: ticket.id,
      });
    }
    // Followers get notified about public replies.
    const followerIds = (ticket.followers ?? []).filter(
      (id) => id !== params.authorId,
    );
    await notifyUsers(params.tenantId, followerIds, {
      title: `New reply on #${ticket.number}`,
      body: ticket.subject,
      type: "reply",
      link: `/dashboard/tickets/${ticket.id}`,
    });
  }

  if (params.resolve)
    await sendCsatSurvey(
      params.tenantId,
      { ...ticket, csatToken: updates.csatToken ?? ticket.csatToken },
      [customer].filter(Boolean) as Customer[],
    );

  const [updated] = await db
    .select()
    .from(tickets)
    .where(eq(tickets.id, params.ticketId))
    .limit(1);
  await refreshStoredSla(updated);

  await db.insert(auditLogs).values({
    tenantId: params.tenantId,
    actorId: params.authorId,
    actorName: params.authorName,
    action: params.isInternal ? "ticket.note" : "ticket.reply",
    entityType: "ticket",
    entityId: params.ticketId,
  });

  return message;
}

/** Customer reply arriving through the portal. Reopens resolved/closed tickets. */
export async function addCustomerMessage(params: {
  tenantId: string;
  ticketId: string;
  body: string;
  authorName?: string;
}): Promise<Message> {
  const [ticket] = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.id, params.ticketId),
        eq(tickets.tenantId, params.tenantId),
      ),
    )
    .limit(1);
  if (!ticket) throw new Error("Ticket not found");

  const [customer] = ticket.customerId
    ? await db
        .select()
        .from(customers)
        .where(eq(customers.id, ticket.customerId))
        .limit(1)
    : [];
  const authorName = params.authorName ?? customer?.name ?? "Customer";
  const now = new Date();

  const [message] = await db
    .insert(messages)
    .values({
      tenantId: params.tenantId,
      ticketId: ticket.id,
      authorType: "customer",
      authorId: customer?.id ?? null,
      authorName,
      body: params.body,
      isInternal: false,
      createdAt: now,
    })
    .returning();

  const currentStage = await resolveStatusStage(params.tenantId, ticket.status);
  const wasResolved = currentStage === "resolved" || currentStage === "closed";
  const reopenTarget = await getTicketStatusKeyForStage(
    params.tenantId,
    "open",
  );
  const updates: Partial<typeof tickets.$inferInsert> = {
    status: wasResolved
      ? reopenTarget
      : currentStage === "pending"
        ? reopenTarget
        : ticket.status,
    updatedAt: now,
  };
  if (wasResolved) {
    updates.resolvedAt = null;
    updates.closedAt = null;
    updates.pendingAt = null;
    updates.reopenedCount = (ticket.reopenedCount ?? 0) + 1;
  }

  await db.update(tickets).set(updates).where(eq(tickets.id, ticket.id));

  await addTicketEvent({
    tenantId: params.tenantId,
    ticketId: ticket.id,
    type: wasResolved ? "reopened" : "customer_reply",
    actorName: authorName,
    message: wasResolved
      ? "replied and reopened the ticket"
      : "replied to the ticket",
    createdAt: now,
  });

  // An incoming customer reply is a team-wide event: notify every active staff
  // member who can see the ticket (not only the assignee), plus followers.
  const { usersWhoCanSeeTicket } = await import("@/lib/authz/tickets");
  const visibleIds = await usersWhoCanSeeTicket(params.tenantId, ticket);
  const notifyIds = [...new Set([...visibleIds, ...(ticket.followers ?? [])])];
  await notifyUsers(
    params.tenantId,
    notifyIds.filter((id) => id !== customer?.id),
    {
      title: `${wasResolved ? "Reopened" : "New reply"}: #${ticket.number}`,
      body: ticket.subject,
      type: "customer_reply",
      link: `/dashboard/tickets/${ticket.id}`,
    },
  );

  const [updated] = await db
    .select()
    .from(tickets)
    .where(eq(tickets.id, ticket.id))
    .limit(1);
  await refreshStoredSla(updated);

  // Portal customer replies are public mutations: record them in the audit trail
  // with a null actorId (customers are not staff users).
  await writeAudit({
    tenantId: params.tenantId,
    actorId: null,
    actorName: authorName,
    action: wasResolved ? "ticket.reopened" : "ticket.customer_reply",
    entityType: "ticket",
    entityId: ticket.id,
    details: { portal: true, reopened: wasResolved },
  });

  return message;
}

export type TicketChanges = {
  status?: Ticket["status"];
  priority?: Ticket["priority"];
  type?: string;
  category?: string | null;
  assigneeId?: string | null;
  teamId?: string | null;
  tags?: string[];
  subject?: string;
  followers?: string[];
  /** validated custom field values (replaces the stored map). */
  customFields?: Record<string, unknown>;
};

export async function updateTicket(params: {
  tenantId: string;
  ticketId: string;
  actorId: string;
  actorName: string;
  changes: TicketChanges;
}): Promise<Ticket> {
  const { tenantId, changes } = params;
  const [ticket] = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.id, params.ticketId), eq(tickets.tenantId, tenantId)))
    .limit(1);
  if (!ticket) throw new Error("Ticket not found");

  const now = new Date();
  const patch: Partial<typeof tickets.$inferInsert> = { updatedAt: now };
  const parts: string[] = [];
  const notificationsToSend: {
    userIds: string[];
    title: string;
    type?: string;
  }[] = [];
  let becameResolved = false;

  if (changes.status !== undefined && changes.status !== ticket.status) {
    patch.status = changes.status;
    const stageMap = await getStatusStageMap(tenantId);
    const stageOf = (key: string): TicketStatusStage =>
      stageMap[key] ??
      (key === "pending"
        ? "pending"
        : key === "resolved"
          ? "resolved"
          : key === "closed"
            ? "closed"
            : "open");
    const statuses = await (
      await import("./ticket-statuses")
    ).listTicketStatuses(tenantId);
    const labelOf = (key: string) =>
      statuses.find((s) => s.key === key)?.label ?? key;
    parts.push(
      `changed status from ${labelOf(ticket.status)} to ${labelOf(changes.status)}`,
    );
    const oldStage = stageOf(ticket.status);
    const newStage = stageOf(changes.status);
    const wasResolved = oldStage === "resolved" || oldStage === "closed";
    const isResolved = newStage === "resolved" || newStage === "closed";

    if (newStage === "pending") {
      patch.pendingAt = now;
    } else if (oldStage === "pending" && ticket.pendingAt) {
      // Resume the SLA clock: shift deadlines by the paused duration.
      const pausedMs = Math.max(
        0,
        now.getTime() - new Date(ticket.pendingAt).getTime(),
      );
      patch.dueAt = ticket.dueAt
        ? new Date(ticket.dueAt.getTime() + pausedMs)
        : ticket.dueAt;
      patch.firstResponseDueAt = ticket.firstResponseDueAt
        ? new Date(ticket.firstResponseDueAt.getTime() + pausedMs)
        : ticket.firstResponseDueAt;
      patch.pendingAt = null;
    }

    if (newStage === "resolved") {
      patch.resolvedAt = now;
      patch.closedAt = null;
      if (!isResolved) becameResolved = false;
      if (!wasResolved) {
        becameResolved = true;
        patch.csatToken = ticket.csatToken ?? token();
      }
    } else if (newStage === "closed") {
      patch.closedAt = now;
      if (!ticket.resolvedAt) patch.resolvedAt = now;
      if (!wasResolved) {
        becameResolved = true;
        patch.csatToken = ticket.csatToken ?? token();
      }
    } else if (isResolved === false && wasResolved) {
      patch.resolvedAt = null;
      patch.closedAt = null;
      patch.reopenedCount = (ticket.reopenedCount ?? 0) + 1;
      parts.push("reopened the ticket");
    }
  }

  if (changes.priority !== undefined && changes.priority !== ticket.priority) {
    patch.priority = changes.priority;
    parts.push(
      `changed priority from ${PRIORITY_LABELS[ticket.priority]} to ${PRIORITY_LABELS[changes.priority]}`,
    );
  }

  if (changes.type !== undefined && changes.type !== ticket.type) {
    patch.type = changes.type;
    parts.push(
      `changed type from ${TICKET_TYPE_LABELS[ticket.type] ?? ticket.type} to ${TICKET_TYPE_LABELS[changes.type] ?? changes.type}`,
    );
  }

  if (changes.category !== undefined && changes.category !== ticket.category) {
    patch.category = changes.category;
    parts.push(
      changes.category
        ? `set category to ${changes.category}`
        : "cleared the category",
    );
  }

  if (changes.customFields !== undefined) {
    patch.customFields = changes.customFields;
    parts.push("updated custom fields");
  }

  if (
    changes.subject !== undefined &&
    changes.subject !== ticket.subject &&
    changes.subject.trim()
  ) {
    patch.subject = changes.subject;
    parts.push("updated the subject");
  }

  if (
    changes.assigneeId !== undefined &&
    changes.assigneeId !== ticket.assigneeId
  ) {
    patch.assigneeId = changes.assigneeId;
    if (changes.assigneeId) {
      const [agent] = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(eq(users.id, changes.assigneeId))
        .limit(1);
      parts.push(`assigned the ticket to ${agent?.name ?? "an agent"}`);
      if (agent)
        notificationsToSend.push({
          userIds: [agent.id],
          title: `Ticket #${ticket.number} assigned to you`,
          type: "assignment",
        });
    } else {
      parts.push("unassigned the ticket");
    }
  }

  if (changes.teamId !== undefined && changes.teamId !== ticket.teamId) {
    patch.teamId = changes.teamId;
    patch.groupId = changes.teamId;
    if (changes.teamId) {
      const [team] = await db
        .select({
          name: teams.name,
          departmentId: teams.departmentId,
          isActive: teams.isActive,
          tenantId: teams.tenantId,
        })
        .from(teams)
        .where(eq(teams.id, changes.teamId))
        .limit(1);
      if (!team || team.tenantId !== tenantId || !team.isActive)
        throw new Error("Group not found");
      if (
        ticket.departmentId &&
        team.departmentId &&
        team.departmentId !== ticket.departmentId
      ) {
        throw new Error(
          "Group does not belong to the ticket's department. Transfer the ticket instead.",
        );
      }
      parts.push(`moved the ticket to group ${team?.name ?? "group"}`);
    } else {
      parts.push("removed the ticket from its group");
    }
  }

  if (changes.tags !== undefined) {
    const before = new Set(ticket.tags);
    const after = new Set(changes.tags);
    const added = [...after].filter((t) => !before.has(t));
    const removed = [...before].filter((t) => !after.has(t));
    if (added.length || removed.length) {
      patch.tags = changes.tags;
      if (added.length)
        parts.push(
          `added tag${added.length > 1 ? "s" : ""} ${added.map((t) => `“${t}”`).join(", ")}`,
        );
      if (removed.length)
        parts.push(
          `removed tag${removed.length > 1 ? "s" : ""} ${removed.map((t) => `“${t}”`).join(", ")}`,
        );
    }
  }

  if (changes.followers !== undefined) {
    const before = new Set(ticket.followers ?? []);
    const after = new Set(changes.followers);
    const added = [...after].filter((id) => !before.has(id));
    if (added.length) {
      const names = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, added));
      patch.followers = changes.followers;
      parts.push(
        `added ${names.map((n) => n.name).join(", ")} as follower${added.length > 1 ? "s" : ""}`,
      );
    } else if (after.size !== before.size) {
      patch.followers = changes.followers;
    }
  }

  const [updated] = await db
    .update(tickets)
    .set(patch)
    .where(eq(tickets.id, ticket.id))
    .returning();

  if (parts.length) {
    await addTicketEvent({
      tenantId,
      ticketId: ticket.id,
      type: "updated",
      actorId: params.actorId,
      actorName: params.actorName,
      message: parts.join("; "),
      createdAt: now,
    });
  }

  for (const n of notificationsToSend) {
    await notifyUsers(tenantId, n.userIds, {
      title: n.title,
      body: ticket.subject,
      type: n.type,
      link: `/dashboard/tickets/${ticket.id}`,
    });
  }

  if (becameResolved) {
    const [customer] = ticket.customerId
      ? await db
          .select()
          .from(customers)
          .where(eq(customers.id, ticket.customerId))
          .limit(1)
      : [];
    if (customer) await sendCsatSurvey(tenantId, updated, [customer]);
  }

  await refreshStoredSla(updated);

  await db.insert(auditLogs).values({
    tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "ticket.updated",
    entityType: "ticket",
    entityId: ticket.id,
    details: changes as unknown as Record<string, unknown>,
  });

  // workflows bound to ticket updates run once the change is
  // committed, and only when something actually changed. Workflow steps
  // persist through direct updates, so they can never re-trigger this hook.
  if (parts.length) {
    const { runWorkflows, buildWorkflowContext } = await import("./workflows");
    await runWorkflows({
      tenantId,
      ticket: updated,
      event: "ticket.updated",
      actorId: params.actorId,
      ctx: await buildWorkflowContext(tenantId, updated),
    });
  }

  return updated;
}

async function sendCsatSurvey(
  tenantId: string,
  ticket: Ticket,
  customersArr: Customer[],
) {
  if (ticket.csatSentAt) return;
  const customer = customersArr[0];
  if (!customer?.email) return;
  const tokenValue = ticket.csatToken ?? token();
  if (!ticket.csatToken) {
    await db
      .update(tickets)
      .set({ csatToken: tokenValue })
      .where(eq(tickets.id, ticket.id));
  }
  await sendEmail({
    tenantId,
    to: customer.email,
    subject: `How did we do? · Ticket #${ticket.number}`,
    body: `Hi ${customer.name},\n\nYour request “${ticket.subject}” has been marked as resolved. We'd love to know how we did.\n\nRate your experience: ${appUrl()}/portal/survey/${tokenValue}\n\nIf the issue isn't fully solved, just reply to this email or reply in the portal and we'll reopen it.`,
    kind: "csat",
    ticketId: ticket.id,
  });
  await db
    .update(tickets)
    .set({ csatSentAt: new Date() })
    .where(eq(tickets.id, ticket.id));
}

export async function refreshStoredSla(ticket: Ticket): Promise<Ticket> {
  const statusStage = await resolveStatusStage(ticket.tenantId, ticket.status);
  const status = effectiveSlaStatus({ ...ticket, statusStage });
  let current = ticket;
  if (status !== ticket.slaStatus && status !== "met") {
    const [updated] = await db
      .update(tickets)
      .set({ slaStatus: status })
      .where(eq(tickets.id, ticket.id))
      .returning();
    current = updated ?? ticket;
  } else if (status === "met" && ticket.slaStatus !== "met") {
    const [updated] = await db
      .update(tickets)
      .set({ slaStatus: "met" })
      .where(eq(tickets.id, ticket.id))
      .returning();
    current = updated ?? ticket;
  }
  // Announce due at-risk/breach alerts (idempotent via the sla_alerts ledger).
  const { fireSlaAlerts } = await import("./sla-monitor");
  await fireSlaAlerts(ticket.tenantId, { ...current, statusStage });
  return current;
}

/** Re-evaluates stored SLA states for all active tickets (used by cron + analytics). */
export async function recomputeSlaStatuses(
  tenantId: string,
): Promise<{ updated: number; breached: number }> {
  const rows = await db
    .select()
    .from(tickets)
    .where(eq(tickets.tenantId, tenantId));
  const stageMap = await getStatusStageMap(tenantId);
  let updated = 0;
  let breached = 0;
  for (const t of rows) {
    const statusStage = stageMap[t.status];
    if (statusStage === "closed") continue;
    const status = effectiveSlaStatus({ ...t, statusStage });
    if (status === "breached") breached++;
    if (status !== t.slaStatus) {
      await db
        .update(tickets)
        .set({ slaStatus: status })
        .where(eq(tickets.id, t.id));
      updated++;
    }
  }
  return { updated, breached };
}

// ----------------------------- Queries -----------------------------------

export type TicketFilters = {
  queue?: string;
  status?: string;
  priority?: string;
  assigneeId?: string;
  channel?: string;
  tag?: string;
  type?: string;
  /** shared queues can scope to a department. */
  departmentId?: string;
  search?: string;
  sort?: string;
  userId?: string;
  limit?: number;
  /** offset pagination for the public REST API (additive). */
  offset?: number;
};

const PRIORITY_ORDER = sql`case ${tickets.priority} when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`;

export async function listTickets(
  tenantId: string,
  filters: TicketFilters = {},
  actor?: Actor,
) {
  const conditions: SQL[] = [eq(tickets.tenantId, tenantId)];
  if (actor) {
    if (actor.tenantId !== tenantId) return [];
    conditions.push(visibleTicketSql(actor));
  }
  const queue = filters.queue ?? "all";

  // Editable statuses: queues by stage map to every key in that stage, while a
  // specific status key (built-in or custom) filters exactly on that key.
  const statusMap = await getStatusStageMap(tenantId);
  const keysForStages = (...stages: TicketStatusStage[]) =>
    Object.keys(statusMap).filter((k) => stages.includes(statusMap[k]));
  const openKeys = keysForStages("open");
  const activeKeys = keysForStages("open", "pending");
  const doneKeys = keysForStages("resolved", "closed");
  const inKeys = (keys: string[]) =>
    keys.length
      ? sql`${tickets.status} in (${sql.join(
          keys.map((k) => sql`${k}`),
          sql`, `,
        )})`
      : sql`false`;

  if (filters.status && filters.status !== "all")
    conditions.push(eq(tickets.status, filters.status));
  if (filters.priority && filters.priority !== "all")
    conditions.push(
      eq(tickets.priority, filters.priority as Ticket["priority"]),
    );
  if (filters.channel && filters.channel !== "all")
    conditions.push(eq(tickets.channel, filters.channel as Ticket["channel"]));
  if (filters.type && filters.type !== "all")
    conditions.push(eq(tickets.type, filters.type));
  if (filters.departmentId && filters.departmentId !== "all")
    conditions.push(eq(tickets.departmentId, filters.departmentId));
  if (filters.tag && filters.tag !== "all")
    conditions.push(sql`${filters.tag} = any(${tickets.tags})`);
  if (filters.assigneeId && filters.assigneeId !== "all") {
    conditions.push(
      filters.assigneeId === "unassigned"
        ? isNull(tickets.assigneeId)
        : eq(tickets.assigneeId, filters.assigneeId),
    );
  }
  if (filters.search) {
    const like = `%${filters.search}%`;
    // Ticket numbers are stored without a "#", so a search like "#5" must
    // still match ticket number 5.
    const numberLike = `%${filters.search.replace(/^#/, "")}%`;
    conditions.push(
      sql`(${tickets.subject} ilike ${like} or ${tickets.number}::text ilike ${numberLike}
        or exists (select 1 from customers c where c.id = ${tickets.customerId} and (c.name ilike ${like} or c.email ilike ${like}))
        or exists (select 1 from messages m where m.ticket_id = tickets.id and m.body ilike ${like}))`,
    );
  }

  // Queues
  if (queue === "mine" && filters.userId)
    conditions.push(eq(tickets.assigneeId, filters.userId));
  else if (queue === "unassigned") {
    // Match the sidebar count: only active (open/pending stage) unassigned tickets.
    conditions.push(isNull(tickets.assigneeId), inKeys(activeKeys));
  } else if (queue === "overdue") {
    conditions.push(
      sql`${inKeys(activeKeys)} and (${tickets.dueAt} < now() or (${tickets.firstResponseAt} is null and ${tickets.firstResponseDueAt} < now()))`,
    );
  } else if (
    ["open", "pending", "resolved", "closed"].includes(queue) &&
    !statusMap[queue]
  ) {
    // No explicit status key for this stage name: include custom keys in the stage.
    conditions.push(inKeys(keysForStages(queue as TicketStatusStage)));
  } else if (queue === "resolved_closed") {
    conditions.push(inKeys(doneKeys));
  } else if (
    queue !== "all" &&
    (statusMap[queue] ||
      ["open", "pending", "resolved", "closed"].includes(queue))
  ) {
    conditions.push(eq(tickets.status, queue));
  }

  const orderBy =
    filters.sort === "newest"
      ? desc(tickets.createdAt)
      : filters.sort === "oldest"
        ? asc(tickets.createdAt)
        : filters.sort === "priority"
          ? PRIORITY_ORDER
          : filters.sort === "due"
            ? sql`${tickets.dueAt} asc nulls last`
            : desc(tickets.updatedAt);

  const rows = await db
    .select({
      ticket: tickets,
      customerName: customers.name,
      customerEmail: customers.email,
      assigneeName: users.name,
      teamName: teams.name,
      departmentName: departments.name,
    })
    .from(tickets)
    .leftJoin(customers, eq(tickets.customerId, customers.id))
    .leftJoin(users, eq(users.id, tickets.assigneeId))
    .leftJoin(teams, eq(teams.id, tickets.groupId))
    .leftJoin(departments, eq(departments.id, tickets.departmentId))
    .where(and(...conditions))
    .orderBy(orderBy)
    .limit(filters.limit ?? 300)
    .offset(filters.offset ?? 0);

  let mapped = rows.map((r) => ({
    ...r,
    liveSla: effectiveSlaStatus({
      ...r.ticket,
      statusStage: statusMap[r.ticket.status] ?? null,
    }),
  }));
  if (queue === "at_risk")
    mapped = mapped.filter((r) => r.liveSla === "at_risk");
  if (queue === "breached")
    mapped = mapped.filter((r) => r.liveSla === "breached");
  return mapped;
}

const QUEUE_FILTER_KEYS = [
  "status",
  "priority",
  "type",
  "tag",
  "assigneeId",
  "channel",
  "sort",
] as const;

/**
 * Resolve a shared queue's filter set for an actor. Returns null
 * when the queue does not exist, is inactive, or is outside the actor's
 * visibility. Only known filter keys are returned.
 */
export async function resolveQueueFilters(
  actor: Actor,
  queueId: string,
): Promise<Record<string, string> | null> {
  const { listResources } = await import("./resources");
  const rows = await listResources("queues", actor);
  const q = (rows as any[]).find(
    (r) => r.id === queueId && r.isActive !== false,
  );
  if (!q) return null;
  const raw = (q.filters as Record<string, unknown>) ?? {};
  const out: Record<string, string> = {};
  for (const key of QUEUE_FILTER_KEYS) {
    const v = raw[key];
    if (typeof v === "string" && v && v !== "all") out[key] = v;
  }
  // A department-scoped queue also scopes the tickets it shows.
  if (q.departmentId) out.departmentId = q.departmentId;
  return out;
}

export async function getTicket(
  tenantId: string,
  ticketId: string,
  actor?: Actor,
) {
  const [result] = await db
    .select({
      ticket: tickets,
      customer: customers,
      assigneeName: users.name,
      teamName: teams.name,
      departmentName: departments.name,
      departmentRestricted: departments.isRestricted,
    })
    .from(tickets)
    .leftJoin(customers, eq(tickets.customerId, customers.id))
    .leftJoin(users, eq(users.id, tickets.assigneeId))
    .leftJoin(teams, eq(teams.id, tickets.groupId))
    .leftJoin(departments, eq(departments.id, tickets.departmentId))
    .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, tenantId)))
    .limit(1);
  if (!result) return null;
  if (actor) {
    if (actor.tenantId !== tenantId) return null;
    if (
      !canSeeTicket(
        actor,
        {
          departmentId: result.ticket.departmentId,
          groupId: result.ticket.groupId,
          assigneeId: result.ticket.assigneeId,
        },
        result.departmentRestricted === true,
      )
    ) {
      return null;
    }
  }

  const followerIds = result.ticket.followers ?? [];
  const [ticketMessages, events, followers, statusStage] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(eq(messages.ticketId, ticketId))
      .orderBy(messages.createdAt),
    db
      .select()
      .from(ticketEvents)
      .where(eq(ticketEvents.ticketId, ticketId))
      .orderBy(ticketEvents.createdAt),
    followerIds.length
      ? db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, followerIds))
      : Promise.resolve([]),
    resolveStatusStage(tenantId, result.ticket.status),
  ]);
  return {
    ...result,
    messages: ticketMessages,
    events,
    followers,
    liveSla: effectiveSlaStatus({ ...result.ticket, statusStage }),
  };
}

export type TimelineItem =
  | { kind: "message"; at: Date; message: Message }
  | { kind: "event"; at: Date; event: TicketEvent };

export function buildTimeline(
  messagesArr: Message[],
  eventsArr: TicketEvent[],
): TimelineItem[] {
  const items: TimelineItem[] = [
    ...messagesArr.map((m) => ({
      kind: "message" as const,
      at: new Date(m.createdAt),
      message: m,
    })),
    ...eventsArr.map((e) => ({
      kind: "event" as const,
      at: new Date(e.createdAt),
      event: e,
    })),
  ];
  return items.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export async function getStats(tenantId: string, actor?: Actor) {
  if (actor && actor.tenantId !== tenantId) {
    return {
      total: 0,
      open: 0,
      pending: 0,
      resolved: 0,
      closed: 0,
      unassigned: 0,
      breached: 0,
      atRisk: 0,
      avgFirstResponseMin: 0,
      avgResolutionMin: 0,
      csatAvg: 0,
      csatCount: 0,
      reopened: 0,
    };
  }
  const where = actor
    ? and(eq(tickets.tenantId, tenantId), visibleTicketSql(actor))
    : eq(tickets.tenantId, tenantId);
  const stageMap = await getStatusStageMap(tenantId);
  const keysFor = (...stages: TicketStatusStage[]) =>
    Object.keys(stageMap).filter((k) => stages.includes(stageMap[k]));
  const list = (keys: string[]) =>
    keys.length
      ? sql.join(
          keys.map((k) => sql`${k}`),
          sql`, `,
        )
      : sql`null`;
  const openKeys = list(keysFor("open"));
  const pendingKeys = list(keysFor("pending"));
  const resolvedKeys = list(keysFor("resolved"));
  const closedKeys = list(keysFor("closed"));
  const activeKeys = list(keysFor("open", "pending"));
  const doneKeys = list(keysFor("resolved", "closed"));
  const [row] = await db
    .select({
      total: count(),
      open: sql<number>`count(*) filter (where ${tickets.status} in (${openKeys}))::int`,
      pending: sql<number>`count(*) filter (where ${tickets.status} in (${pendingKeys}))::int`,
      resolved: sql<number>`count(*) filter (where ${tickets.status} in (${resolvedKeys}))::int`,
      closed: sql<number>`count(*) filter (where ${tickets.status} in (${closedKeys}))::int`,
      unassigned: sql<number>`count(*) filter (where ${tickets.assigneeId} is null and ${tickets.status} in (${activeKeys}))::int`,
      breached: sql<number>`count(*) filter (where (${tickets.status} in (${doneKeys}) and ${tickets.resolvedAt} > ${tickets.dueAt}) or (${tickets.status} in (${openKeys}) and (now() > ${tickets.dueAt} or (${tickets.firstResponseAt} is null and now() > ${tickets.firstResponseDueAt}))))::int`,
      atRisk: sql<number>`count(*) filter (where ${tickets.status} in (${openKeys}) and ${tickets.dueAt} >= now() and (${tickets.dueAt} - now()) <= (${tickets.dueAt} - ${tickets.createdAt}) / 4)::int`,
      avgFirstResponseMin: sql<number>`coalesce(avg(extract(epoch from (${tickets.firstResponseAt} - ${tickets.createdAt}))/60) filter (where ${tickets.firstResponseAt} is not null), 0)::float`,
      avgResolutionMin: sql<number>`coalesce(avg(extract(epoch from (${tickets.resolvedAt} - ${tickets.createdAt}))/60) filter (where ${tickets.resolvedAt} is not null), 0)::float`,
      csatAvg: sql<number>`coalesce(avg(${tickets.satisfactionScore}), 0)::float`,
      csatCount: sql<number>`count(${tickets.satisfactionScore})::int`,
      reopened: sql<number>`coalesce(sum(${tickets.reopenedCount}), 0)::int`,
    })
    .from(tickets)
    .where(where);
  return (
    row ?? {
      total: 0,
      open: 0,
      pending: 0,
      resolved: 0,
      closed: 0,
      unassigned: 0,
      breached: 0,
      atRisk: 0,
      avgFirstResponseMin: 0,
      avgResolutionMin: 0,
      csatAvg: 0,
      csatCount: 0,
      reopened: 0,
    }
  );
}

/* -------------------------------------------------------------------------- */
/* Department / group transfer (logged in ticket_transfers + append-only audit)*/
/* -------------------------------------------------------------------------- */

export async function transferTicket(params: {
  actor: Actor;
  ticketId: string;
  toDepartmentId: string;
  toGroupId?: string | null;
  reason?: string | null;
}): Promise<Ticket> {
  const { actor } = params;
  const { ticketTransfers } = await import("@/lib/db/schema");
  const { authorizeTicket } = await import("@/lib/authz/tickets");
  const { ServiceError } = await import("./errors");
  const { writeAudit } = await import("@/lib/audit");
  const { isUuid } = await import("@/lib/authz/actor");

  const ticket = await authorizeTicket(
    actor,
    params.ticketId,
    "ticket.transfer",
  );
  if (!isUuid(params.toDepartmentId))
    throw new ServiceError(400, "Choose a destination department");
  const [fromDept] = await db
    .select()
    .from(departments)
    .where(
      eq(
        departments.id,
        ticket.departmentId ?? "00000000-0000-0000-0000-000000000000",
      ),
    )
    .limit(1);
  const [toDept] = await db
    .select()
    .from(departments)
    .where(
      and(
        eq(departments.id, params.toDepartmentId),
        eq(departments.tenantId, actor.tenantId),
        eq(departments.isActive, true),
      ),
    )
    .limit(1);
  if (!toDept)
    throw new ServiceError(400, "Destination department not found or inactive");
  // A transfer needs a covering access path to the destination as well as the source.
  const { coveredDepartments, canForGroup } =
    await import("@/lib/authz/policy");
  const covered = coveredDepartments(actor, "ticket.transfer");
  if (!covered.all && !covered.ids.includes(toDept.id)) {
    throw new ServiceError(
      403,
      "You cannot transfer tickets into that department",
    );
  }
  if (toDept.isRestricted && !actor.departmentIds.includes(toDept.id)) {
    throw new ServiceError(
      403,
      "You are not a member of that restricted department",
    );
  }

  let toGroup: { id: string; name: string } | null = null;
  if (params.toGroupId) {
    if (!isUuid(params.toGroupId))
      throw new ServiceError(400, "Group not found");
    const [g] = await db
      .select({
        id: teams.id,
        name: teams.name,
        departmentId: teams.departmentId,
        isActive: teams.isActive,
      })
      .from(teams)
      .where(
        and(eq(teams.id, params.toGroupId), eq(teams.tenantId, actor.tenantId)),
      )
      .limit(1);
    if (!g || !g.isActive)
      throw new ServiceError(400, "Group not found or inactive");
    if (g.departmentId !== toDept.id)
      throw new ServiceError(
        400,
        "Group does not belong to the destination department",
      );
    if (!canForGroup(actor, "ticket.transfer", g.id, g.departmentId)) {
      throw new ServiceError(
        403,
        "You cannot transfer tickets into that group",
      );
    }
    toGroup = { id: g.id, name: g.name };
  }
  if (
    (ticket.departmentId ?? null) === toDept.id &&
    (ticket.groupId ?? null) === (toGroup?.id ?? null)
  ) {
    throw new ServiceError(
      400,
      "The ticket is already in that department and group",
    );
  }

  let fromGroup: { id: string; name: string } | null = null;
  if (ticket.groupId) {
    const [g] = await db
      .select({ id: teams.id, name: teams.name })
      .from(teams)
      .where(eq(teams.id, ticket.groupId))
      .limit(1);
    fromGroup = g ?? null;
  }

  // SLA policy for the destination scope (group > department > tenant default).
  const policies = await db
    .select()
    .from(slaPolicies)
    .where(eq(slaPolicies.tenantId, actor.tenantId));
  const nextPolicy =
    (toGroup && policies.find((p) => p.groupId === toGroup!.id)) ||
    policies.find((p) => p.departmentId === toDept.id && !p.groupId) ||
    policies.find((p) => p.isDefault && !p.departmentId && !p.groupId) ||
    null;

  const now = new Date();
  const [updated] = await db
    .update(tickets)
    .set({
      departmentId: toDept.id,
      groupId: toGroup?.id ?? null,
      teamId: toGroup?.id ?? null,
      assigneeId: null,
      slaPolicyId: nextPolicy?.id ?? null,
      updatedAt: now,
    })
    .where(and(eq(tickets.id, ticket.id), eq(tickets.tenantId, actor.tenantId)))
    .returning();

  await db.insert(ticketTransfers).values({
    tenantId: actor.tenantId,
    ticketId: ticket.id,
    fromDepartmentId: ticket.departmentId,
    toDepartmentId: toDept.id,
    fromGroupId: ticket.groupId,
    toGroupId: toGroup?.id ?? null,
    fromAssigneeId: ticket.assigneeId,
    toAssigneeId: null,
    actorId: actor.userId,
    reason: params.reason?.trim() || null,
  });

  await addTicketEvent({
    tenantId: actor.tenantId,
    ticketId: ticket.id,
    type: "transferred",
    actorId: actor.userId,
    actorName: actor.name,
    message: `transferred the ticket from ${fromDept?.name ?? "no department"}${fromGroup ? ` / ${fromGroup.name}` : ""} to ${toDept.name}${toGroup ? ` / ${toGroup.name}` : ""}${params.reason?.trim() ? ` - ${params.reason.trim()}` : ""}`,
  });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.transferred",
    entityType: "ticket",
    entityId: ticket.id,
    details: {
      ticketNumber: ticket.number,
      fromDepartmentId: ticket.departmentId,
      toDepartmentId: toDept.id,
      fromGroupId: ticket.groupId,
      toGroupId: toGroup?.id ?? null,
      fromAssigneeId: ticket.assigneeId,
      reason: params.reason?.trim() || null,
    },
  });

  return updated;
}

export async function listTicketTransfers(tenantId: string) {
  const { ticketTransfers } = await import("@/lib/db/schema");
  return db
    .select({
      id: ticketTransfers.id,
      ticketId: ticketTransfers.ticketId,
      ticketNumber: tickets.number,
      ticketSubject: tickets.subject,
      fromDepartmentId: ticketTransfers.fromDepartmentId,
      toDepartmentId: ticketTransfers.toDepartmentId,
      fromGroupId: ticketTransfers.fromGroupId,
      toGroupId: ticketTransfers.toGroupId,
      fromAssigneeId: ticketTransfers.fromAssigneeId,
      toAssigneeId: ticketTransfers.toAssigneeId,
      actorId: ticketTransfers.actorId,
      reason: ticketTransfers.reason,
      createdAt: ticketTransfers.createdAt,
    })
    .from(ticketTransfers)
    .innerJoin(tickets, eq(tickets.id, ticketTransfers.ticketId))
    .where(eq(ticketTransfers.tenantId, tenantId))
    .orderBy(desc(ticketTransfers.createdAt))
    .limit(100);
}

export async function listAgentOptions(tenantId: string) {
  return await db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    )
    .orderBy(users.createdAt);
}

export async function listAgents(tenantId: string) {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      title: users.title,
      availability: users.availability,
      createdAt: users.createdAt,
      openCount: sql<number>`(select count(*) from tickets where tickets.assignee_id = users.id and tickets.status in ('open','pending'))::int`,
      resolvedCount: sql<number>`(select count(*) from tickets where tickets.assignee_id = users.id and tickets.status in ('resolved','closed'))::int`,
    })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    )
    .orderBy(users.createdAt);
  return rows;
}

export type { Ticket, Message, TicketEvent, Customer };
