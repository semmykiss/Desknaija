/**
 * Server-side ticket authorization helper used by every staff API route that
 * acts on a single ticket. Loads the ticket within the actor's tenant, checks
 * visibility (including restricted departments) and the required permission
 * within the ticket's scope.
 */
import { db } from "@/lib/db";
import { departments, tickets, users } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { canAccessTicket, canSeeTicket, type Actor } from "@/lib/authz/policy";
import type { PermissionCode } from "./permissions";
import { isUuid, resolveActor } from "./actor";
import { ServiceError } from "@/lib/services/errors";
import { inArray } from "drizzle-orm";

export type TicketAuthzTarget = {
  id: string;
  tenantId: string;
  number: number;
  subject: string;
  status: string;
  departmentId: string | null;
  groupId: string | null;
  assigneeId: string | null;
  isRestricted: boolean;
};

export async function authorizeTicket(
  actor: Actor,
  ticketId: string,
  permission: PermissionCode,
): Promise<TicketAuthzTarget> {
  if (!isUuid(ticketId)) throw new ServiceError(404, "Ticket not found");
  const [row] = await db
    .select({
      id: tickets.id,
      tenantId: tickets.tenantId,
      number: tickets.number,
      subject: tickets.subject,
      status: tickets.status,
      departmentId: tickets.departmentId,
      groupId: tickets.groupId,
      assigneeId: tickets.assigneeId,
      isRestricted: departments.isRestricted,
    })
    .from(tickets)
    .leftJoin(departments, eq(departments.id, tickets.departmentId))
    .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Ticket not found");

  const target: TicketAuthzTarget = {
    ...row,
    isRestricted: row.isRestricted === true,
  };
  // Invisible tickets (outside scope, or in a restricted department the actor
  // does not belong to) are reported as not found so their existence is not confirmed.
  if (!canSeeTicket(actor, target, target.isRestricted)) {
    throw new ServiceError(404, "Ticket not found");
  }
  if (!canAccessTicket(actor, target, target.isRestricted, permission)) {
    throw new ServiceError(
      403,
      `Missing permission ${permission} for this ticket`,
    );
  }
  return target;
}

/**
 * Active users of the tenant that may see this ticket (used to scope
 * notifications so a ticket in a restricted department never leaks its
 * subject to non-members).
 */
export async function usersWhoCanSeeTicket(
  tenantId: string,
  ticket: {
    departmentId: string | null;
    groupId: string | null;
    assigneeId: string | null;
  },
): Promise<string[]> {
  let isRestricted = false;
  if (ticket.departmentId) {
    const [dept] = await db
      .select({ isRestricted: departments.isRestricted })
      .from(departments)
      .where(eq(departments.id, ticket.departmentId))
      .limit(1);
    isRestricted = dept?.isRestricted === true;
  }
  const staff = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    );
  const allowed: string[] = [];
  for (const s of staff) {
    const actor = await resolveActor(s.id);
    if (actor && canSeeTicket(actor, ticket, isRestricted)) allowed.push(s.id);
  }
  // The assignee can always see the ticket they own.
  if (
    ticket.assigneeId &&
    staff.some((s) => s.id === ticket.assigneeId) &&
    !allowed.includes(ticket.assigneeId)
  ) {
    allowed.push(ticket.assigneeId);
  }
  return allowed;
}

/** Active user in the actor's tenant (for assignee validation). */
export async function activeTenantUser(
  tenantId: string,
  userId: string | null | undefined,
) {
  if (!userId) return null;
  if (!isUuid(userId)) return null;
  const [u] = await db
    .select({
      id: users.id,
      name: users.name,
      isActive: users.isActive,
      role: users.role,
    })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  return u && u.isActive ? u : null;
}
