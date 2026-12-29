import type { Principal, TicketRef } from "./types.js";

export const STAFF_LEGACY_ROLES = ["owner", "admin", "agent"] as const;

export const STAFF_ROLE_KEYS = [
  "tenant_admin",
  "department_manager",
  "group_supervisor",
  "agent",
] as const;

const ADMIN_ROLE_KEYS = new Set(["tenant_admin"]);
const SUPERVISOR_ROLE_KEYS = new Set([
  "tenant_admin",
  "department_manager",
  "group_supervisor",
]);

const TRUTHY = new Set(["1", "true", "on", "yes"]);
const FALSY = new Set(["0", "false", "off", "no"]);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Mirrors `isFeatureEnabled("rbacV2", tenantSettings)` in the Next.js app. */
export function resolveRbacV2(
  settings: unknown,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.FEATURE_RBAC_V2;
  if (raw !== undefined && raw !== "") {
    const value = raw.trim().toLowerCase();
    if (TRUTHY.has(value)) return true;
    if (FALSY.has(value)) return false;
  }
  const features =
    isRecord(settings) && isRecord(settings.features)
      ? settings.features
      : null;
  return features?.rbacV2 === true;
}

export interface BuildPrincipalInput {
  userId: string;
  tenantId: string;
  name: string;
  email: string;
  legacyRole: string;
  roleKeys: string[];
  rbacV2: boolean;
}

/**
 * Resolve staff access using the same role sources as the main app:
 * legacy roles when RBAC v2 is off, active role keys when it is on.
 * Customers, deactivated users and platform-only admins never become staff.
 */
export function buildPrincipal(
  input: BuildPrincipalInput,
): Principal | null {
  if (!isUuid(input.userId) || !isUuid(input.tenantId)) return null;
  const roleKeys = [...new Set(input.roleKeys)];

  let isAdmin = false;
  let isSupervisor = false;

  if (input.rbacV2) {
    const hasStaffRole = roleKeys.some((key) =>
      (STAFF_ROLE_KEYS as readonly string[]).includes(key),
    );
    if (!hasStaffRole) return null;
    isAdmin = roleKeys.some((key) => ADMIN_ROLE_KEYS.has(key));
    isSupervisor = roleKeys.some((key) => SUPERVISOR_ROLE_KEYS.has(key));
  } else {
    if (!(STAFF_LEGACY_ROLES as readonly string[]).includes(input.legacyRole))
      return null;
    isAdmin = input.legacyRole === "owner" || input.legacyRole === "admin";
    isSupervisor = isAdmin;
  }

  return {
    userId: input.userId,
    tenantId: input.tenantId,
    name: input.name,
    email: input.email,
    legacyRole: input.legacyRole,
    roleKeys,
    isAdmin,
    isSupervisor: isSupervisor || isAdmin,
  };
}

/* -------------------------------------------------------------------------- */
/* Server-owned room names. Every room carries tenantId, so a room name can    */
/* never cross a tenant boundary even if an id is supplied by a client.       */
/* -------------------------------------------------------------------------- */

export function tenantStaffRoom(tenantId: string): string {
  return `tenant:${tenantId}:staff`;
}

export function tenantQueueRoom(tenantId: string): string {
  return `tenant:${tenantId}:queue`;
}

export function tenantMonitorRoom(tenantId: string): string {
  return `tenant:${tenantId}:monitor`;
}

export function userRoom(tenantId: string, userId: string): string {
  return `tenant:${tenantId}:user:${userId}`;
}

export function ticketRoom(tenantId: string, ticketId: string): string {
  return `tenant:${tenantId}:ticket:${ticketId}`;
}

export function roomsForPrincipal(principal: Principal): string[] {
  const rooms = [
    userRoom(principal.tenantId, principal.userId),
    tenantStaffRoom(principal.tenantId),
    tenantQueueRoom(principal.tenantId),
  ];
  if (principal.isSupervisor) rooms.push(tenantMonitorRoom(principal.tenantId));
  return rooms;
}

/**
 * Live-chat room access. Supervisors/admins may follow any ticket in their
 * tenant; agents may follow unassigned tickets and tickets assigned to them.
 */
export function canJoinTicket(principal: Principal, ticket: TicketRef): boolean {
  if (ticket.tenantId !== principal.tenantId) return false;
  if (principal.isSupervisor) return true;
  return ticket.assigneeId === null || ticket.assigneeId === principal.userId;
}

export type EmitTarget =
  | { type: "tenant"; tenantId: string }
  | { type: "queue"; tenantId: string }
  | { type: "monitor"; tenantId: string }
  | { type: "ticket"; tenantId: string; ticketId: string }
  | { type: "user"; tenantId: string; userId: string };

export function roomForEmitTarget(target: EmitTarget): string {
  switch (target.type) {
    case "tenant":
      return tenantStaffRoom(target.tenantId);
    case "queue":
      return tenantQueueRoom(target.tenantId);
    case "monitor":
      return tenantMonitorRoom(target.tenantId);
    case "ticket":
      return ticketRoom(target.tenantId, target.ticketId);
    case "user":
      return userRoom(target.tenantId, target.userId);
  }
}
