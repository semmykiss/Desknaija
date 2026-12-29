/**
 * Pure authorization policy - no DB or framework imports.
 *
 * Everything is deny-by-default: an actor may only do something when one of
 * their active role assignments bundles the permission *and* the assignment's
 * scope covers the resource.
 */
import type { PermissionCode, ScopeType } from "./permissions";

export type Assignment = {
  id: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  scopeType: ScopeType;
  scopeId: string | null;
  permissions: PermissionCode[];
};

export type Actor = {
  userId: string;
  tenantId: string;
  name: string;
  email: string;
  /** Legacy `users.role` value, kept for display/rollback only. Never used for authorization when rbacV2 is on. */
  legacyRole: string;
  /** true = assignments came from role_assignments; false = synthesized from legacy role while the flag is off. */
  rbacV2: boolean;
  assignments: Assignment[];
  permissions: Set<string>;
  /** Active department memberships (needed for restricted-department access). */
  departmentIds: string[];
  /** Active group memberships. */
  groupIds: string[];
  /** groupId -> departmentId (for active groups of the actor's tenant). */
  groupDepartments: Record<string, string>;
};

export type ScopedResource = {
  departmentId: string | null;
  groupId?: string | null;
};

export function hasPermission(
  actor: Actor,
  permission: PermissionCode | string,
): boolean {
  return actor.permissions.has(permission);
}

/** True when the actor holds `permission` through a tenant-scoped assignment. */
export function hasTenantScope(
  actor: Actor,
  permission: PermissionCode | string,
): boolean {
  return actor.assignments.some(
    (a) =>
      a.scopeType === "tenant" &&
      a.permissions.includes(permission as PermissionCode),
  );
}

/** Does this single assignment cover the given ticket? */
export function assignmentCoversTicket(
  assignment: Assignment,
  actor: Pick<Actor, "userId" | "groupDepartments">,
  ticket: {
    departmentId: string | null;
    groupId: string | null;
    assigneeId: string | null;
  },
): boolean {
  switch (assignment.scopeType) {
    case "tenant":
      return true;
    case "own":
      return ticket.assigneeId === actor.userId;
    case "department":
      return (
        ticket.departmentId !== null &&
        ticket.departmentId === assignment.scopeId
      );
    case "group":
      return ticket.groupId !== null && ticket.groupId === assignment.scopeId;
    default:
      return false;
  }
}

/**
 * Can the actor perform `permission` on this ticket?
 * Restricted departments additionally require active department membership.
 */
export function canAccessTicket(
  actor: Actor,
  ticket: {
    departmentId: string | null;
    groupId: string | null;
    assigneeId: string | null;
  },
  isRestrictedDepartment: boolean,
  permission: PermissionCode,
): boolean {
  if (isRestrictedDepartment) {
    if (
      !ticket.departmentId ||
      !actor.departmentIds.includes(ticket.departmentId)
    )
      return false;
  }
  return actor.assignments.some(
    (a) =>
      a.permissions.includes(permission) &&
      assignmentCoversTicket(a, actor, ticket),
  );
}

/**
 * Ticket visibility for staff:
 *  1. restricted departments: only active members of that department may see its tickets
 *     (the requester is served by the tokenised portal, which is outside this check);
 *  2. otherwise the ticket must be covered by at least one assignment that bundles
 *     `ticket.view`.
 */
export function canSeeTicketFor(
  actor: Actor,
  ticket: {
    departmentId: string | null;
    groupId: string | null;
    assigneeId: string | null;
  },
  isRestrictedDepartment: boolean,
  permission: PermissionCode,
): boolean {
  if (isRestrictedDepartment) {
    if (
      !ticket.departmentId ||
      !actor.departmentIds.includes(ticket.departmentId)
    )
      return false;
  }
  return actor.assignments.some(
    (a) =>
      a.permissions.includes(permission) &&
      assignmentCoversTicket(a, actor, ticket),
  );
}

export function canSeeTicket(
  actor: Actor,
  ticket: {
    departmentId: string | null;
    groupId: string | null;
    assigneeId: string | null;
  },
  isRestrictedDepartment: boolean,
): boolean {
  return canSeeTicketFor(actor, ticket, isRestrictedDepartment, "ticket.view");
}

/**
 * Supervisor Monitor is reserved for supervisors and workspace admins. Holding
 * `monitor.view` through a custom role or module profile is not enough.
 */
export const SUPERVISOR_MONITOR_ROLE_KEYS = [
  "group_supervisor",
  "tenant_admin",
] as const;

export function canUseSupervisorMonitor(actor: Actor): boolean {
  return actor.assignments.some(
    (a) =>
      (SUPERVISOR_MONITOR_ROLE_KEYS as readonly string[]).includes(a.roleKey) &&
      a.permissions.includes("monitor.view"),
  );
}

/**
 * Silent monitoring visibility for tickets. Uses the dedicated `monitor.view`
 * permission and the assignment's scope, while keeping the restricted-
 * department membership rule.
 */
export function canMonitorTicket(
  actor: Actor,
  ticket: {
    departmentId: string | null;
    groupId: string | null;
    assigneeId: string | null;
  },
  isRestrictedDepartment: boolean,
): boolean {
  return canSeeTicketFor(
    actor,
    ticket,
    isRestrictedDepartment,
    "monitor.view",
  );
}

/** Departments for which the actor's assignment covers the given permission. */
export function coveredDepartments(
  actor: Actor,
  permission: PermissionCode,
): { all: boolean; ids: string[] } {
  const ids = new Set<string>();
  for (const a of actor.assignments) {
    if (!a.permissions.includes(permission)) continue;
    if (a.scopeType === "tenant") return { all: true, ids: [] };
    if (a.scopeType === "department" && a.scopeId) ids.add(a.scopeId);
    if (a.scopeType === "group" && a.scopeId) {
      const dept = actor.groupDepartments[a.scopeId];
      if (dept) ids.add(dept);
    }
  }
  return { all: false, ids: [...ids] };
}

/** Can the actor use `permission` on something owned by `departmentId`? */
export function canInDepartment(
  actor: Actor,
  permission: PermissionCode,
  departmentId: string | null,
): boolean {
  if (!departmentId) return hasTenantScope(actor, permission);
  const covered = coveredDepartments(actor, permission);
  return covered.all || covered.ids.includes(departmentId);
}

/** Can the actor use `permission` on a group (owned by departmentId) - e.g. manage members? */
export function canForGroup(
  actor: Actor,
  permission: PermissionCode,
  groupId: string,
  departmentId: string | null,
): boolean {
  return actor.assignments.some((a) => {
    if (!a.permissions.includes(permission)) return false;
    if (a.scopeType === "tenant") return true;
    if (a.scopeType === "department")
      return departmentId !== null && a.scopeId === departmentId;
    if (a.scopeType === "group") return a.scopeId === groupId;
    return false;
  });
}

/**
 * Visibility of a scoped configuration row (SLA policy, canned reply, macro,
 * category, tag, group). Tenant-wide rows (no department, no group) are visible
 * to every holder of the view permission; scoped rows only within scope.
 */
export function canViewScoped(
  actor: Actor,
  permission: PermissionCode,
  row: ScopedResource,
): boolean {
  if (!hasPermission(actor, permission)) return false;
  const departmentId = row.departmentId ?? null;
  const groupId = row.groupId ?? null;
  if (!departmentId && !groupId) return true;
  if (departmentId && canInDepartment(actor, permission, departmentId))
    return true;
  if (groupId && actor.groupIds.includes(groupId)) return true;
  // A group-scoped actor can also see rows attached to their groups' departments
  if (departmentId) {
    return actor.assignments.some(
      (a) =>
        a.permissions.includes(permission) &&
        a.scopeType === "group" &&
        a.scopeId !== null &&
        actor.groupDepartments[a.scopeId] === departmentId,
    );
  }
  return false;
}

/** Can the actor create/update/delete a row with the given target scope? */
export function canManageScoped(
  actor: Actor,
  permission: PermissionCode,
  row: ScopedResource,
): boolean {
  if (!hasPermission(actor, permission)) return false;
  const departmentId = row.departmentId ?? null;
  const groupId = row.groupId ?? null;
  if (!departmentId && !groupId) return hasTenantScope(actor, permission);
  if (groupId) {
    // A row attached to a specific group is manageable only by tenant scope, the
    // department that owns that group, or that exact group's scope.
    return actor.assignments.some((a) => {
      if (!a.permissions.includes(permission)) return false;
      if (a.scopeType === "tenant") return true;
      if (a.scopeType === "department")
        return departmentId !== null && a.scopeId === departmentId;
      if (a.scopeType === "group") return a.scopeId === groupId;
      return false;
    });
  }
  return canInDepartment(actor, permission, departmentId);
}
