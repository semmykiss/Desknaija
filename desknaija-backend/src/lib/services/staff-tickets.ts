/**
 * Shared ticket write operations for staff surfaces (dashboard routes and the
 * public REST API).
 *
 * The dashboard route handlers and `/api/v1` both need the exact same
 * validation, scope checks and side effects (automations, notifications,
 * audit, timeline events). Keeping the logic here means the public API cannot
 * drift from the staff rules.
 *
 * Authorization is deny-by-default through `authorizeTicket` /
 * `canAccessTicket`; callers pass the effective actor (for API keys that is
 * the key owner's live actor intersected with the key's scopes).
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  customers,
  departments,
  services,
  tags,
  teams,
  tenants,
  tickets,
  userDepartments,
  type Message,
  type Ticket,
} from "@/lib/db/schema";
import { activeTenantUser, authorizeTicket } from "@/lib/authz/tickets";
import {
  canAccessTicket,
  coveredDepartments,
  hasPermission,
  type Actor,
} from "@/lib/authz/policy";
import type { PermissionCode } from "@/lib/authz/permissions";
import { isFeatureEnabled } from "@/lib/features";
import { validateTicketFields } from "./ticket-fields";
import {
  addMessage,
  createTicket,
  updateTicket,
  type TicketChanges,
} from "./tickets";
import { getDefaultDepartment } from "./rbac";
import { ServiceError } from "./errors";

export type CreateStaffTicketInput = {
  subject: string;
  body: string;
  priority?: Ticket["priority"];
  type?: string;
  category?: string;
  customerId?: string;
  channel?: Ticket["channel"];
  source?: string;
  tags?: string[];
  departmentId?: string;
  groupId?: string;
  assigneeId?: string;
  customFields?: Record<string, unknown>;
  serviceId?: string;
};

export async function createStaffTicket(
  actor: Actor,
  input: CreateStaffTicketInput,
): Promise<Ticket> {
  const {
    subject,
    body,
    priority,
    type,
    category,
    customerId,
    channel,
    tags: ticketTags,
    groupId,
    assigneeId,
    serviceId,
  } = input;
  const tenantId = actor.tenantId;

  // the service must exist, be active and belong to this tenant.
  if (serviceId) {
    const [row] = await db
      .select({ id: services.id })
      .from(services)
      .where(
        and(
          eq(services.id, serviceId),
          eq(services.tenantId, tenantId),
          eq(services.isActive, true),
        ),
      )
      .limit(1);
    if (!row) throw new ServiceError(400, "Service not found");
  }

  // Department + group must be inside the actor's scope for ticket.create.
  const covered = coveredDepartments(actor, "ticket.create");
  let departmentId: string | null = input.departmentId ?? null;
  if (departmentId) {
    if (!covered.all && !covered.ids.includes(departmentId)) {
      throw new ServiceError(
        403,
        "You cannot create tickets in that department",
      );
    }
    const [dept] = await db
      .select({
        id: departments.id,
        isActive: departments.isActive,
        isRestricted: departments.isRestricted,
      })
      .from(departments)
      .where(
        and(
          eq(departments.id, departmentId),
          eq(departments.tenantId, tenantId),
        ),
      )
      .limit(1);
    if (!dept || !dept.isActive)
      throw new ServiceError(400, "Department not found");
    if (
      dept.isRestricted &&
      !covered.all &&
      !actor.departmentIds.includes(dept.id)
    ) {
      throw new ServiceError(
        403,
        "You are not a member of this restricted department",
      );
    }
  }
  if (groupId) {
    const [group] = await db
      .select({
        id: teams.id,
        departmentId: teams.departmentId,
        isActive: teams.isActive,
      })
      .from(teams)
      .where(and(eq(teams.id, groupId), eq(teams.tenantId, tenantId)))
      .limit(1);
    if (!group || !group.isActive)
      throw new ServiceError(400, "Group not found");
    if (!departmentId) departmentId = group.departmentId;
    if (group.departmentId !== departmentId)
      throw new ServiceError(400, "Group does not belong to that department");
    if (!covered.all) {
      const groupCovered = actor.assignments.some(
        (a) =>
          a.permissions.includes("ticket.create") &&
          a.scopeType === "group" &&
          a.scopeId === groupId,
      );
      const deptCovered = actor.assignments.some(
        (a) =>
          a.permissions.includes("ticket.create") &&
          a.scopeType === "department" &&
          a.scopeId === group.departmentId,
      );
      if (!groupCovered && !deptCovered)
        throw new ServiceError(403, "You cannot create tickets in that group");
    }
  }
  if (!departmentId) {
    if (covered.all) {
      departmentId = (await getDefaultDepartment(tenantId))?.id ?? null;
    } else {
      departmentId = covered.ids[0] ?? null;
    }
  }
  if (!departmentId) throw new ServiceError(400, "No department available");

  // validate ticket type + custom fields against the tenant catalogue.
  let typeValue: string | undefined = type;
  let customFieldsValue: Record<string, unknown> | undefined;
  const [tenantRow] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (isFeatureEnabled("customFields", tenantRow?.settings)) {
    const result = await validateTicketFields({
      tenantId,
      departmentId,
      type: type ?? null,
      customFields: input.customFields ?? null,
    });
    if (!result.ok) throw new ServiceError(400, result.error);
    typeValue = result.typeSlug ?? typeValue;
    customFieldsValue = result.values;
  }

  if (assigneeId) {
    const assignee = await activeTenantUser(tenantId, assigneeId);
    if (!assignee) throw new ServiceError(400, "Assignee not found");
    const restricted = (
      await db
        .select({ isRestricted: departments.isRestricted })
        .from(departments)
        .where(eq(departments.id, departmentId))
        .limit(1)
    )[0]?.isRestricted;
    if (restricted) {
      // Restricted departments: only members may be assigned their tickets.
      const member = await db
        .select({ userId: userDepartments.userId })
        .from(userDepartments)
        .where(
          and(
            eq(userDepartments.departmentId, departmentId),
            eq(userDepartments.userId, assigneeId),
            eq(userDepartments.isActive, true),
          ),
        )
        .limit(1);
      if (!member.length)
        throw new ServiceError(
          400,
          "Assignee is not a member of this restricted department",
        );
    }
  }

  let customerName = actor.name;
  if (customerId) {
    const [customer] = await db
      .select({ name: customers.name })
      .from(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)),
      )
      .limit(1);
    if (!customer) throw new ServiceError(404, "Customer not found");
    customerName = customer.name;
  }

  const ticket = await createTicket({
    tenantId,
    subject,
    body,
    priority,
    type: typeValue,
    category: category || null,
    customerId: customerId ?? null,
    channel: channel ?? "portal",
    source: input.source,
    departmentId,
    groupId: groupId ?? null,
    assigneeId: assigneeId ?? null,
    tags: ticketTags ?? [],
    authorName: customerName,
    authorId: actor.userId,
    customFields: customFieldsValue,
    serviceId: serviceId ?? null,
  });

  for (const name of ticketTags ?? []) {
    const exists = await db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.tenantId, tenantId), eq(tags.name, name)))
      .limit(1);
    if (!exists.length)
      await db.insert(tags).values({ tenantId, name }).onConflictDoNothing();
  }

  return ticket;
}

export type UpdateStaffTicketInput = TicketChanges & {
  parentTicketId?: string | null;
};

async function isDepartmentMember(
  userId: string,
  departmentId: string,
): Promise<boolean> {
  const rows = await db
    .select({ userId: userDepartments.userId })
    .from(userDepartments)
    .where(
      and(
        eq(userDepartments.departmentId, departmentId),
        eq(userDepartments.userId, userId),
        eq(userDepartments.isActive, true),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Validate and apply a partial ticket update. `basePermission` defaults to
 * `ticket.update` (the staff dashboard rule); the public REST API may pass
 * `ticket.assign` / `ticket.close` for updates that only touch those fields.
 */
export async function updateStaffTicket(
  actor: Actor,
  ticketId: string,
  input: UpdateStaffTicketInput,
  opts: { basePermission?: PermissionCode } = {},
): Promise<Ticket> {
  const changes: UpdateStaffTicketInput = { ...input };
  const target = await authorizeTicket(
    actor,
    ticketId,
    opts.basePermission ?? "ticket.update",
  );

  // Editable statuses: the chosen key must exist and be active for this tenant.
  if (changes.status !== undefined) {
    const { getTicketStatus } = await import("./ticket-statuses");
    const statusDef = await getTicketStatus(actor.tenantId, changes.status);
    if (!statusDef || !statusDef.isActive)
      throw new ServiceError(400, "Unknown or inactive ticket status");
    if (
      (statusDef.stage === "resolved" || statusDef.stage === "closed") &&
      !canAccessTicket(actor, target, target.isRestricted, "ticket.close")
    ) {
      throw new ServiceError(403, "Missing permission: ticket.close");
    }
  }
  if (changes.assigneeId !== undefined || changes.teamId !== undefined) {
    if (!canAccessTicket(actor, target, target.isRestricted, "ticket.assign")) {
      throw new ServiceError(403, "Missing permission: ticket.assign");
    }
  }
  if (changes.assigneeId) {
    const assignee = await activeTenantUser(actor.tenantId, changes.assigneeId);
    if (!assignee) throw new ServiceError(400, "Assignee not found");
    if (
      target.departmentId &&
      target.isRestricted &&
      !(await isDepartmentMember(assignee.id, target.departmentId))
    ) {
      throw new ServiceError(
        400,
        "Assignee is not a member of this restricted department",
      );
    }
  }
  if (changes.teamId) {
    const [group] = await db
      .select({
        id: teams.id,
        departmentId: teams.departmentId,
        isActive: teams.isActive,
      })
      .from(teams)
      .where(
        and(eq(teams.id, changes.teamId), eq(teams.tenantId, actor.tenantId)),
      )
      .limit(1);
    if (!group || !group.isActive)
      throw new ServiceError(400, "Group not found");
    if (target.departmentId && group.departmentId !== target.departmentId) {
      throw new ServiceError(
        400,
        "Group does not belong to the ticket's department. Transfer the ticket instead.",
      );
    }
  }
  if (changes.tags !== undefined && !hasPermission(actor, "ticket.update")) {
    throw new ServiceError(403, "Forbidden");
  }
  if (
    (changes.type !== undefined || changes.customFields !== undefined) &&
    !canAccessTicket(actor, target, target.isRestricted, "ticket.update")
  ) {
    throw new ServiceError(403, "Missing permission: ticket.update");
  }

  // validate type + custom fields against the tenant catalogue.
  const [tenantRow] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  if (isFeatureEnabled("customFields", tenantRow?.settings)) {
    const [row] = await db
      .select({ customFields: tickets.customFields })
      .from(tickets)
      .where(
        and(eq(tickets.id, ticketId), eq(tickets.tenantId, actor.tenantId)),
      )
      .limit(1);
    const merged = {
      ...((row?.customFields as Record<string, unknown>) ?? {}),
      ...(changes.customFields ?? {}),
    };
    const result = await validateTicketFields({
      tenantId: actor.tenantId,
      departmentId: target.departmentId,
      type: changes.type ?? null,
      customFields: changes.customFields !== undefined ? merged : null,
      checkType: changes.type !== undefined,
      skipRequiredCheck: changes.customFields === undefined,
    });
    if (!result.ok) throw new ServiceError(400, result.error);
    if (changes.type !== undefined)
      changes.type = result.typeSlug ?? changes.type;
    if (changes.customFields !== undefined)
      changes.customFields = result.values;
  }

  // parent linking is handled separately (cycle-safe, audited).
  const { parentTicketId, ...rest } = changes;
  let updated: Ticket;
  try {
    updated = await updateTicket({
      tenantId: actor.tenantId,
      ticketId,
      actorId: actor.userId,
      actorName: actor.name,
      changes: rest,
    });
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    if (e instanceof Error && /not found|does not belong/i.test(e.message)) {
      throw new ServiceError(
        e.message === "Ticket not found" ? 404 : 400,
        e.message,
      );
    }
    throw e;
  }

  if (parentTicketId !== undefined) {
    if (!isFeatureEnabled("ticketLinks", tenantRow?.settings)) {
      throw new ServiceError(
        404,
        "Ticket links are disabled for this workspace",
      );
    }
    const { setParentTicket } = await import("@/lib/services/ticket-links");
    return setParentTicket(actor, ticketId, parentTicketId);
  }

  return updated;
}

export async function addStaffTicketMessage(
  actor: Actor,
  ticketId: string,
  input: {
    body: string;
    isInternal: boolean;
    resolve?: boolean;
    /** "reply" emails the requester only; "replyAll" also emails the ticket CCs. */
    replyMode?: "reply" | "replyAll";
  },
): Promise<Message> {
  const target = await authorizeTicket(
    actor,
    ticketId,
    input.isInternal ? "ticket.note" : "ticket.reply",
  );
  if (
    input.resolve &&
    !canAccessTicket(actor, target, target.isRestricted, "ticket.close")
  ) {
    throw new ServiceError(403, "Missing permission: ticket.close");
  }
  if (!input.isInternal) {
    // Durable collision guard: do not let two agents talk over each other.
    const { assertNoReplyingPeer } = await import("@/lib/ticket-presence");
    await assertNoReplyingPeer(actor.tenantId, ticketId, actor.userId);
  }
  return addMessage({
    tenantId: actor.tenantId,
    ticketId,
    authorId: actor.userId,
    authorName: actor.name,
    body: input.body,
    isInternal: input.isInternal,
    resolve: input.resolve,
    replyMode: input.replyMode,
  });
}

