import { db } from "@/lib/db";
import {
  users,
  tenants,
  roleAssignments,
  roles,
  rolePermissions,
  tenantLicenses,
  userDepartments,
  teamMembers,
  teams,
  agentAccessProfiles,
} from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { cache } from "react";
import { redirect } from "next/navigation";
import { isFeatureEnabled } from "@/lib/features";
import { stateForLicense } from "@/lib/services/licenses";
import { getSession } from "@/lib/auth/session";
import {
  DASHBOARD_ENTRY_PERMISSIONS,
  ROLE_DEFS,
  isPermissionCode,
  type PermissionCode,
  type ScopeType,
} from "./permissions";
import {
  canUseSupervisorMonitor,
  hasPermission,
  hasTenantScope,
  type Actor,
  type Assignment,
} from "./policy";
import {
  normalizeModuleSelection,
  permissionsForSelection,
} from "./modules";

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Synthetic assignments used while the rbacV2 flag is off (legacy role model). */
export function legacyAssignmentsFor(legacyRole: string): Assignment[] {
  let roleKey: keyof typeof ROLE_DEFS | null = null;
  if (legacyRole === "owner" || legacyRole === "admin")
    roleKey = "tenant_admin";
  else if (legacyRole === "agent") roleKey = "agent";
  else if (legacyRole === "customer") roleKey = "requester";
  if (!roleKey) return [];
  const def = ROLE_DEFS[roleKey];
  return [
    {
      id: `legacy:${legacyRole}`,
      roleId: `legacy:${roleKey}`,
      roleKey,
      roleName: def.name,
      scopeType: legacyRole === "customer" ? "own" : "tenant",
      scopeId: null,
      permissions: [...def.permissions],
    },
  ];
}

export function buildActor(input: {
  userId: string;
  tenantId: string;
  name: string;
  email: string;
  legacyRole: string;
  rbacV2: boolean;
  assignments?: Assignment[];
  departmentIds?: string[];
  groupIds?: string[];
  groupDepartments?: Record<string, string>;
}): Actor {
  const assignments = input.rbacV2
    ? (input.assignments ?? [])
    : legacyAssignmentsFor(input.legacyRole);
  const permissions = new Set<string>();
  for (const a of assignments)
    for (const p of a.permissions) permissions.add(p);
  return {
    userId: input.userId,
    tenantId: input.tenantId,
    name: input.name,
    email: input.email,
    legacyRole: input.legacyRole,
    rbacV2: input.rbacV2,
    assignments,
    permissions,
    departmentIds: input.rbacV2 ? (input.departmentIds ?? []) : [],
    groupIds: input.rbacV2 ? (input.groupIds ?? []) : [],
    groupDepartments: input.rbacV2 ? (input.groupDepartments ?? {}) : {},
  };
}

export function canEnterDashboard(actor: Actor): boolean {
  return DASHBOARD_ENTRY_PERMISSIONS.some((p) => hasPermission(actor, p));
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * Resolve the current actor from the database on every request.
 * Permissions are never trusted from the JWT: role changes and deactivation
 * take effect immediately, and an inactive or deleted user resolves to null.
 */
export async function resolveActor(
  userId: string | null | undefined,
): Promise<Actor | null> {
  if (!userId || !UUID_RE.test(userId)) return null;

  const [row] = await db
    .select({
      id: users.id,
      tenantId: users.tenantId,
      name: users.name,
      email: users.email,
      legacyRole: users.role,
      isActive: users.isActive,
      settings: tenants.settings,
      license: tenantLicenses,
    })
    .from(users)
    .leftJoin(tenants, eq(tenants.id, users.tenantId))
    .leftJoin(tenantLicenses, eq(tenantLicenses.tenantId, users.tenantId))
    .where(eq(users.id, userId))
    .limit(1);

  if (!row || !row.tenantId || !row.isActive) return null;
  if (stateForLicense(row.license, new Date()).blocked) return null;

  const rbacV2 = isFeatureEnabled("rbacV2", row.settings);

  if (!rbacV2) {
    return buildActor({
      userId: row.id,
      tenantId: row.tenantId,
      name: row.name,
      email: row.email,
      legacyRole: row.legacyRole,
      rbacV2: false,
    });
  }

  const assignmentRows = await db
    .select({
      id: roleAssignments.id,
      roleId: roles.id,
      roleKey: roles.key,
      roleName: roles.name,
      scopeType: roleAssignments.scopeType,
      scopeId: roleAssignments.scopeId,
      permissionCode: rolePermissions.permissionCode,
    })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(
      and(
        eq(roleAssignments.tenantId, row.tenantId),
        eq(roleAssignments.userId, row.id),
        eq(roleAssignments.isActive, true),
        eq(roles.isActive, true),
      ),
    );

  const assignmentMap = new Map<string, Assignment>();
  for (const a of assignmentRows) {
    if (!["own", "group", "department", "tenant"].includes(a.scopeType))
      continue;
    let assignment = assignmentMap.get(a.id);
    if (!assignment) {
      assignment = {
        id: a.id,
        roleId: a.roleId,
        roleKey: a.roleKey,
        roleName: a.roleName,
        scopeType: a.scopeType as ScopeType,
        scopeId: a.scopeId,
        permissions: [],
      };
      assignmentMap.set(a.id, assignment);
    }
    if (a.permissionCode && isPermissionCode(a.permissionCode)) {
      assignment.permissions.push(a.permissionCode);
    }
  }
  const assignments = [...assignmentMap.values()];

  const [deptRows, groupRows, profileRows] = await Promise.all([
    db
      .select({ departmentId: userDepartments.departmentId })
      .from(userDepartments)
      .where(
        and(
          eq(userDepartments.tenantId, row.tenantId),
          eq(userDepartments.userId, row.id),
          eq(userDepartments.isActive, true),
        ),
      ),
    db
      .select({ groupId: teams.id, departmentId: teams.departmentId })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .where(
        and(
          eq(teams.tenantId, row.tenantId),
          eq(teams.isActive, true),
          eq(teamMembers.userId, row.id),
          eq(teamMembers.isActive, true),
        ),
      ),
    db
      .select({ modules: agentAccessProfiles.modules })
      .from(agentAccessProfiles)
      .where(
        and(
          eq(agentAccessProfiles.tenantId, row.tenantId),
          eq(agentAccessProfiles.userId, row.id),
        ),
      )
      .limit(1),
  ]);

  // A per-agent module profile replaces the role's permission bundle while
  // keeping each active assignment's scope (own/group/department/tenant).
  const profile = profileRows[0];
  if (profile) {
    const normalized = normalizeModuleSelection(profile.modules);
    const modulePermissions = normalized.ok
      ? permissionsForSelection(normalized.value)
      : [];
    for (const assignment of assignments) {
      assignment.permissions = [...modulePermissions];
    }
  }

  return buildActor({
    userId: row.id,
    tenantId: row.tenantId,
    name: row.name,
    email: row.email,
    legacyRole: row.legacyRole,
    rbacV2: true,
    assignments,
    departmentIds: deptRows.map((d) => d.departmentId),
    groupIds: groupRows.map((g) => g.groupId),
    groupDepartments: Object.fromEntries(
      groupRows
        .filter((g) => g.departmentId)
        .map((g) => [g.groupId, g.departmentId as string]),
    ),
  });
}

/* -------------------------------------------------------------------------- */
/* Server helpers (pages + API routes)                                        */
/* -------------------------------------------------------------------------- */

/**
 * Layout and page components in the same render render pass both ask for the
 * actor. React's request cache keeps that to one database resolution without
 * trusting anything from the JWT across requests.
 */
const actorForRequest = cache(async (): Promise<Actor | null> => {
  const session = await getSession();
  return resolveActor(session?.user?.id);
});

/** For pages: returns the active actor or redirects to /login. */
export async function requireActor(): Promise<Actor> {
  const actor = await actorForRequest();
  if (!actor) redirect("/login");
  return actor;
}

function denied(permission: string): never {
  redirect("/dashboard?denied=" + encodeURIComponent(permission));
}

/** For pages: actor must hold the permission (at any scope), otherwise redirected. */
export async function requirePermission(
  permission: PermissionCode,
): Promise<Actor> {
  const actor = await requireActor();
  if (!hasPermission(actor, permission)) denied(permission);
  return actor;
}

/** For pages: Supervisor Monitor is only for supervisors and workspace admins. */
export async function requireMonitorAccess(): Promise<Actor> {
  const actor = await requireActor();
  if (!canUseSupervisorMonitor(actor)) denied("monitor.view");
  return actor;
}

/** For pages: actor must hold the permission with tenant scope. */
export async function requireTenantPermission(
  permission: PermissionCode,
): Promise<Actor> {
  const actor = await requirePermission(permission);
  if (!hasTenantScope(actor, permission)) denied(permission);
  return actor;
}
