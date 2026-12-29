/**
 * Organisation + RBAC administration services.
 *
 * Every mutation:
 *   - is tenant-scoped,
 *   - checks the calling actor's permissions and scope,
 *   - refuses to hard-delete anything with ticket history (deactivate instead),
 *   - writes an entry to the append-only audit log.
 */
import { db } from "@/lib/db";
import {
  departments,
  teams,
  teamMembers,
  tickets,
  users,
  userDepartments,
  roles,
  rolePermissions,
  roleAssignments,
  agentAccessProfiles,
  auditLogs,
} from "@/lib/db/schema";
import { and, eq, inArray, ne, sql, count } from "drizzle-orm";
import {
  canForGroup,
  canInDepartment,
  coveredDepartments,
  hasPermission,
  hasTenantScope,
  type Actor,
} from "@/lib/authz/policy";
import {
  PERMISSIONS,
  PERMISSION_CODES,
  ROLE_DEFS,
  SYSTEM_ROLE_KEYS,
  isPermissionCode,
  type PermissionCode,
  type ScopeType,
  type SystemRoleKey,
} from "@/lib/authz/permissions";
import { isUuid } from "@/lib/authz/actor";
import {
  deriveModuleSelectionFromPermissions,
  normalizeModuleSelection,
  permissionsForSelection,
  type ModuleSelection,
} from "@/lib/authz/modules";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "./errors";

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 60) || "department"
  );
}

/* -------------------------------------------------------------------------- */
/* Provisioning                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Idempotently provision a tenant's RBAC defaults: General department, the
 * system roles with their default permissions, and (optionally) the owner's
 * tenant_admin assignment + membership. Used by signup and by the seed.
 */
export async function provisionTenantRbac(
  tenantId: string,
  ownerUserId?: string | null,
): Promise<{ departmentId: string }> {
  await ensurePermissionsCatalogue();
  let [dept] = await db
    .select({ id: departments.id })
    .from(departments)
    .where(
      and(eq(departments.tenantId, tenantId), eq(departments.slug, "general")),
    )
    .limit(1);
  if (!dept) {
    [dept] = await db
      .insert(departments)
      .values({
        tenantId,
        name: "General",
        slug: "general",
        description: "Default department",
      })
      .returning({ id: departments.id });
  }

  for (const key of SYSTEM_ROLE_KEYS) {
    const def = ROLE_DEFS[key];
    let [role] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.key, key)))
      .limit(1);
    const created = !role;
    if (!role) {
      [role] = await db
        .insert(roles)
        .values({
          tenantId,
          key,
          name: def.name,
          description: def.description,
          isSystem: true,
        })
        .returning({ id: roles.id });
    }
    // Only seed defaults when the role is first provisioned. Existing roles
    // may have been customised by the workspace, so never overwrite them.
    if (created && def.permissions.length) {
      await db
        .insert(rolePermissions)
        .values(
          def.permissions.map((code) => ({
            roleId: role.id,
            permissionCode: code,
          })),
        )
        .onConflictDoNothing();
    }
  }

  if (ownerUserId) {
    await db
      .insert(userDepartments)
      .values({ departmentId: dept.id, userId: ownerUserId, tenantId })
      .onConflictDoNothing();
    const [adminRole] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.key, "tenant_admin")))
      .limit(1);
    if (adminRole) {
      const existing = await db
        .select({ id: roleAssignments.id })
        .from(roleAssignments)
        .where(
          and(
            eq(roleAssignments.tenantId, tenantId),
            eq(roleAssignments.userId, ownerUserId),
            eq(roleAssignments.roleId, adminRole.id),
            eq(roleAssignments.scopeType, "tenant"),
            eq(roleAssignments.isActive, true),
          ),
        )
        .limit(1);
      if (!existing.length) {
        await db.insert(roleAssignments).values({
          tenantId,
          userId: ownerUserId,
          roleId: adminRole.id,
          scopeType: "tenant",
          scopeId: null,
        });
      }
    }
  }

  // built-in ticket types for every provisioned tenant.
  const { ensureDefaultTicketTypes } = await import("./ticket-fields");
  await ensureDefaultTicketTypes(tenantId);

  return { departmentId: dept.id };
}

/** Ensure the global permissions catalogue has every code from the TypeScript catalogue. */
export async function ensurePermissionsCatalogue(): Promise<
  Record<string, unknown>
> {
  const { permissions } = await import("@/lib/db/schema");
  const rows = PERMISSION_CODES.map((code) => ({
    code,
    description: PERMISSIONS[code].description,
    category: PERMISSIONS[code].category,
  }));
  await db.insert(permissions).values(rows).onConflictDoNothing();
  return { permissions: rows.length };
}

/**
 * Idempotent backfill: grant every system role the permissions its ROLE_DEFS
 * bundle lists but its role_permissions rows are missing (e.g. permissions added
 * to the catalogue after a tenant was provisioned). Returns the row count added.
 */
export async function syncSystemRolePermissions(): Promise<number> {
  const roleRows = await db
    .select({
      id: roles.id,
      key: roles.key,
      createdAt: roles.createdAt,
      updatedAt: roles.updatedAt,
    })
    .from(roles)
    .where(eq(roles.isSystem, true));
  let inserted = 0;
  for (const r of roleRows) {
    // Roles edited in the workspace are intentionally customised; do not
    // re-add default permissions the admin removed.
    if (
      new Date(r.updatedAt).getTime() > new Date(r.createdAt).getTime()
    ) {
      continue;
    }
    const def = ROLE_DEFS[r.key as SystemRoleKey];
    if (!def || def.permissions.length === 0) continue;
    const existing = await db
      .select({ code: rolePermissions.permissionCode })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, r.id));
    const have = new Set(existing.map((e) => e.code));
    const missing = def.permissions.filter((p) => !have.has(p));
    if (missing.length === 0) continue;
    await db
      .insert(rolePermissions)
      .values(missing.map((code) => ({ roleId: r.id, permissionCode: code })))
      .onConflictDoNothing();
    inserted += missing.length;
  }
  return inserted;
}

/**
 * Newly introduced permissions that must roll out to existing system roles
 * even when an admin has customised that role (because the permission did not
 * exist when they customised it). Kept separate from default-role syncing so
 * permissions an admin deliberately removed after rollout are not re-added.
 */
const NEW_PERMISSION_BACKFILL: Partial<Record<SystemRoleKey, PermissionCode[]>> = {
  group_supervisor: ["monitor.view", "monitor.note"],
  tenant_admin: ["monitor.view", "monitor.note"],
};

/** Grant newly introduced permissions to existing system roles missing them. */
export async function backfillNewSystemPermissions(): Promise<number> {
  const roleRows = await db
    .select({ id: roles.id, key: roles.key })
    .from(roles)
    .where(eq(roles.isSystem, true));
  let inserted = 0;
  for (const r of roleRows) {
    const target = NEW_PERMISSION_BACKFILL[r.key as SystemRoleKey];
    if (!target || target.length === 0) continue;
    const existing = await db
      .select({ code: rolePermissions.permissionCode })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, r.id));
    const have = new Set(existing.map((e) => e.code));
    const missing = target.filter(
      (p) => !have.has(p) && isPermissionCode(p),
    );
    if (missing.length === 0) continue;
    await db
      .insert(rolePermissions)
      .values(missing.map((code) => ({ roleId: r.id, permissionCode: code })))
      .onConflictDoNothing();
    inserted += missing.length;
  }
  return inserted;
}

export async function getDefaultDepartment(
  tenantId: string,
): Promise<{ id: string; name: string } | null> {
  const [row] = await db
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .where(
      and(eq(departments.tenantId, tenantId), eq(departments.isActive, true)),
    )
    .orderBy(
      sql`case when ${departments.slug} = 'general' then 0 else 1 end`,
      departments.createdAt,
    )
    .limit(1);
  return row ?? null;
}

/* -------------------------------------------------------------------------- */
/* Departments                                                                */
/* -------------------------------------------------------------------------- */

export async function listDepartments(tenantId: string) {
  const rows = await db
    .select({
      department: departments,
      // Literal qualified correlations: drizzle renders interpolated columns
      // unqualified, which would resolve to the subquery table's own id column.
      memberCount: sql<number>`(select count(*)::int from user_departments ud where ud.department_id = departments.id and ud.is_active = true)`,
      groupCount: sql<number>`(select count(*)::int from teams t where t.department_id = departments.id and t.is_active = true)`,
      ticketCount: sql<number>`(select count(*)::int from tickets tk where tk.department_id = departments.id)`,
      openCount: sql<number>`(select count(*)::int from tickets tk where tk.department_id = departments.id and tk.status in ('open','pending'))`,
    })
    .from(departments)
    .where(eq(departments.tenantId, tenantId))
    .orderBy(
      sql`case when ${departments.slug} = 'general' then 0 else 1 end`,
      departments.createdAt,
    );
  return rows;
}

export async function createDepartment(
  actor: Actor,
  input: { name: string; description?: string | null; isRestricted?: boolean },
) {
  if (!hasTenantScope(actor, "department.manage"))
    throw new ServiceError(403, "Creating departments requires tenant scope");
  const name = input.name?.trim();
  if (!name || name.length < 2 || name.length > 200)
    throw new ServiceError(400, "Department name must be 2-200 characters");

  const base = slugify(name);
  const existing = await db
    .select({ slug: departments.slug })
    .from(departments)
    .where(
      and(
        eq(departments.tenantId, actor.tenantId),
        sql`${departments.slug} like ${base + "%"}`,
      ),
    );
  const taken = new Set(existing.map((e) => e.slug));
  let slug = base;
  let n = 2;
  while (taken.has(slug)) slug = `${base}-${n++}`;

  const [row] = await db
    .insert(departments)
    .values({
      tenantId: actor.tenantId,
      name,
      slug,
      description: input.description?.trim() || null,
      isRestricted: input.isRestricted === true,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "department.created",
    entityType: "department",
    entityId: row.id,
    details: { name: row.name, slug: row.slug, isRestricted: row.isRestricted },
  });
  return row;
}

export async function updateDepartment(
  actor: Actor,
  id: string,
  input: {
    name?: string;
    description?: string | null;
    isRestricted?: boolean;
    isActive?: boolean;
  },
) {
  if (!isUuid(id)) throw new ServiceError(404, "Department not found");
  const [dept] = await db
    .select()
    .from(departments)
    .where(
      and(eq(departments.id, id), eq(departments.tenantId, actor.tenantId)),
    )
    .limit(1);
  if (!dept) throw new ServiceError(404, "Department not found");

  const canManage =
    hasTenantScope(actor, "department.manage") ||
    canInDepartment(actor, "department.manage", id);
  if (!canManage)
    throw new ServiceError(403, "You cannot manage this department");

  if (input.isActive === false && dept.isActive) {
    if (dept.slug === "general")
      throw new ServiceError(
        400,
        "The default department cannot be deactivated",
      );
    if (hasTenantScope(actor, "department.manage")) {
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(departments)
        .where(
          and(
            eq(departments.tenantId, actor.tenantId),
            eq(departments.isActive, true),
            ne(departments.id, id),
          ),
        );
      if (Number(n) === 0)
        throw new ServiceError(
          400,
          "At least one active department must remain",
        );
    } else {
      throw new ServiceError(
        403,
        "Deactivating a department requires tenant scope",
      );
    }
  }

  const patch: Partial<typeof departments.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 200)
      throw new ServiceError(400, "Department name must be 2-200 characters");
    patch.name = name;
  }
  if (input.description !== undefined)
    patch.description = input.description?.trim() || null;
  if (input.isRestricted !== undefined)
    patch.isRestricted = Boolean(input.isRestricted);
  if (input.isActive !== undefined) patch.isActive = Boolean(input.isActive);

  const [updated] = await db
    .update(departments)
    .set(patch)
    .where(eq(departments.id, id))
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action:
      input.isActive === false
        ? "department.deactivated"
        : input.isActive === true && !dept.isActive
          ? "department.reactivated"
          : "department.updated",
    entityType: "department",
    entityId: id,
    details: {
      before: {
        name: dept.name,
        description: dept.description,
        isRestricted: dept.isRestricted,
        isActive: dept.isActive,
      },
      after: {
        name: updated.name,
        description: updated.description,
        isRestricted: updated.isRestricted,
        isActive: updated.isActive,
      },
    },
  });
  return updated;
}

/** Replace the active members of a department. Department managers may manage their own department. */
export async function setDepartmentMembers(
  actor: Actor,
  departmentId: string,
  userIds: string[],
) {
  if (!isUuid(departmentId))
    throw new ServiceError(404, "Department not found");
  const [dept] = await db
    .select()
    .from(departments)
    .where(
      and(
        eq(departments.id, departmentId),
        eq(departments.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!dept) throw new ServiceError(404, "Department not found");
  const allowed =
    hasTenantScope(actor, "user.manage") ||
    (hasPermission(actor, "user.manage") &&
      canInDepartment(actor, "user.manage", departmentId));
  if (!allowed)
    throw new ServiceError(403, "You cannot manage members of this department");

  const wanted = [...new Set(userIds.filter(isUuid))];
  const valid = wanted.length
    ? await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(
          and(eq(users.tenantId, actor.tenantId), inArray(users.id, wanted)),
        )
    : [];
  const validIds = valid.map((v) => v.id);

  const current = await db
    .select({ userId: userDepartments.userId })
    .from(userDepartments)
    .where(eq(userDepartments.departmentId, departmentId));
  const before = new Set(current.map((c) => c.userId));
  const after = new Set(validIds);

  const added = validIds.filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !after.has(id));

  for (const userId of added) {
    await db
      .insert(userDepartments)
      .values({
        departmentId,
        userId,
        tenantId: actor.tenantId,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: [userDepartments.departmentId, userDepartments.userId],
        set: { isActive: true },
      });
  }
  for (const userId of removed) {
    await db
      .update(userDepartments)
      .set({ isActive: false })
      .where(
        and(
          eq(userDepartments.departmentId, departmentId),
          eq(userDepartments.userId, userId),
        ),
      );
  }

  // Restricted departments: members removed from the department lose group access within it.
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "department.members.updated",
    entityType: "department",
    entityId: departmentId,
    details: { added, removed },
  });
  return { added, removed };
}

/* -------------------------------------------------------------------------- */
/* Groups (physical table: teams)                                             */
/* -------------------------------------------------------------------------- */

export async function listGroups(tenantId: string) {
  const [groupRows, memberRows] = await Promise.all([
    db
      .select({
        group: teams,
        departmentName: departments.name,
        openCount: sql<number>`(select count(*)::int from tickets tk where tk.group_id = teams.id and tk.status in ('open','pending'))`,
        ticketCount: sql<number>`(select count(*)::int from tickets tk where tk.group_id = teams.id)`,
      })
      .from(teams)
      .leftJoin(departments, eq(departments.id, teams.departmentId))
      .where(eq(teams.tenantId, tenantId))
      .orderBy(teams.createdAt),
    db
      .select({ teamId: teamMembers.teamId, userId: teamMembers.userId })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .where(and(eq(teams.tenantId, tenantId), eq(teamMembers.isActive, true))),
  ]);
  const byGroup = new Map<string, string[]>();
  for (const m of memberRows) {
    const list = byGroup.get(m.teamId) ?? [];
    list.push(m.userId);
    byGroup.set(m.teamId, list);
  }
  return groupRows.map((g) => ({
    ...g,
    memberIds: byGroup.get(g.group.id) ?? [],
  }));
}

export async function createGroup(
  actor: Actor,
  input: {
    name: string;
    description?: string | null;
    departmentId: string;
    memberIds?: string[];
  },
) {
  const name = input.name?.trim();
  if (!name || name.length < 2 || name.length > 200)
    throw new ServiceError(400, "Group name must be 2-200 characters");
  if (!isUuid(input.departmentId))
    throw new ServiceError(400, "Choose a department");
  const [dept] = await db
    .select()
    .from(departments)
    .where(
      and(
        eq(departments.id, input.departmentId),
        eq(departments.tenantId, actor.tenantId),
        eq(departments.isActive, true),
      ),
    )
    .limit(1);
  if (!dept) throw new ServiceError(400, "Department not found");
  if (!canInDepartment(actor, "group.manage", dept.id))
    throw new ServiceError(403, "You cannot create groups in this department");

  const dup = await db
    .select({ id: teams.id })
    .from(teams)
    .where(
      and(
        eq(teams.tenantId, actor.tenantId),
        eq(teams.name, name),
        eq(teams.isActive, true),
      ),
    )
    .limit(1);
  if (dup.length)
    throw new ServiceError(
      409,
      "An active group with that name already exists",
    );

  const [group] = await db
    .insert(teams)
    .values({
      tenantId: actor.tenantId,
      name,
      description: input.description?.trim() || null,
      departmentId: dept.id,
    })
    .returning();

  if (input.memberIds?.length)
    await setGroupMembers(actor, group.id, input.memberIds);

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "group.created",
    entityType: "group",
    entityId: group.id,
    details: { name: group.name, departmentId: dept.id },
  });
  return group;
}

export async function updateGroup(
  actor: Actor,
  id: string,
  input: {
    name?: string;
    description?: string | null;
    departmentId?: string;
    isActive?: boolean;
  },
) {
  if (!isUuid(id)) throw new ServiceError(404, "Group not found");
  const [group] = await db
    .select()
    .from(teams)
    .where(and(eq(teams.id, id), eq(teams.tenantId, actor.tenantId)))
    .limit(1);
  if (!group) throw new ServiceError(404, "Group not found");
  if (!canForGroup(actor, "group.manage", group.id, group.departmentId)) {
    throw new ServiceError(403, "You cannot manage this group");
  }

  const patch: Partial<typeof teams.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 200)
      throw new ServiceError(400, "Group name must be 2-200 characters");
    patch.name = name;
  }
  if (input.description !== undefined)
    patch.description = input.description?.trim() || null;
  if (
    input.departmentId !== undefined &&
    input.departmentId !== group.departmentId
  ) {
    if (!isUuid(input.departmentId))
      throw new ServiceError(400, "Department not found");
    const [dept] = await db
      .select()
      .from(departments)
      .where(
        and(
          eq(departments.id, input.departmentId),
          eq(departments.tenantId, actor.tenantId),
          eq(departments.isActive, true),
        ),
      )
      .limit(1);
    if (!dept) throw new ServiceError(400, "Department not found");
    if (!canInDepartment(actor, "group.manage", dept.id))
      throw new ServiceError(403, "You cannot move groups to that department");
    patch.departmentId = dept.id;
  }
  if (input.isActive !== undefined) {
    if (input.isActive === false && group.isActive) patch.isActive = false;
    if (input.isActive === true) patch.isActive = true;
  }

  const [updated] = await db
    .update(teams)
    .set(patch)
    .where(eq(teams.id, id))
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action:
      input.isActive === false
        ? "group.deactivated"
        : input.isActive === true && !group.isActive
          ? "group.reactivated"
          : "group.updated",
    entityType: "group",
    entityId: id,
    details: {
      before: {
        name: group.name,
        description: group.description,
        departmentId: group.departmentId,
        isActive: group.isActive,
      },
      after: {
        name: updated.name,
        description: updated.description,
        departmentId: updated.departmentId,
        isActive: updated.isActive,
      },
    },
  });
  return updated;
}

export async function setGroupMembers(
  actor: Actor,
  groupId: string,
  userIds: string[],
) {
  if (!isUuid(groupId)) throw new ServiceError(404, "Group not found");
  const [group] = await db
    .select()
    .from(teams)
    .where(and(eq(teams.id, groupId), eq(teams.tenantId, actor.tenantId)))
    .limit(1);
  if (!group) throw new ServiceError(404, "Group not found");
  if (!canForGroup(actor, "group.manage", group.id, group.departmentId)) {
    throw new ServiceError(403, "You cannot manage members of this group");
  }

  const wanted = [...new Set(userIds.filter(isUuid))];
  const valid = wanted.length
    ? await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.tenantId, actor.tenantId),
            inArray(users.id, wanted),
            eq(users.isActive, true),
          ),
        )
    : [];
  const validIds = valid.map((v) => v.id);

  const current = await db
    .select({ userId: teamMembers.userId, isActive: teamMembers.isActive })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, groupId));
  const before = new Set(
    current.filter((c) => c.isActive).map((c) => c.userId),
  );
  const after = new Set(validIds);

  const added = validIds.filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !after.has(id));

  for (const userId of added) {
    await db
      .insert(teamMembers)
      .values({
        teamId: groupId,
        userId,
        tenantId: actor.tenantId,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: [teamMembers.teamId, teamMembers.userId],
        set: { isActive: true, tenantId: actor.tenantId },
      });
  }
  for (const userId of removed) {
    await db
      .update(teamMembers)
      .set({ isActive: false })
      .where(
        and(eq(teamMembers.teamId, groupId), eq(teamMembers.userId, userId)),
      );
  }

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "group.members.updated",
    entityType: "group",
    entityId: groupId,
    details: { added, removed },
  });
  return { added, removed };
}

/**
 * Hard-delete a group ONLY when it has no ticket history at all. Groups with
 * any ticket history must be deactivated instead.
 */
export async function deleteGroup(
  actor: Actor,
  groupId: string,
): Promise<{ deleted: true }> {
  if (!isUuid(groupId)) throw new ServiceError(404, "Group not found");
  const [group] = await db
    .select()
    .from(teams)
    .where(and(eq(teams.id, groupId), eq(teams.tenantId, actor.tenantId)))
    .limit(1);
  if (!group) throw new ServiceError(404, "Group not found");
  if (!canForGroup(actor, "group.manage", group.id, group.departmentId)) {
    throw new ServiceError(403, "You cannot delete this group");
  }
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(tickets)
    .where(
      and(
        eq(tickets.tenantId, actor.tenantId),
        sql`(${tickets.groupId} = ${groupId} or ${tickets.teamId} = ${groupId})`,
      ),
    );
  if (Number(n) > 0) {
    throw new ServiceError(
      409,
      "This group has ticket history and cannot be deleted. Deactivate it instead.",
    );
  }
  await db.delete(teamMembers).where(eq(teamMembers.teamId, groupId));
  await db.delete(teams).where(eq(teams.id, groupId));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "group.deleted",
    entityType: "group",
    entityId: groupId,
    details: { name: group.name },
  });
  return { deleted: true };
}

/* -------------------------------------------------------------------------- */
/* Roles & assignments                                                        */
/* -------------------------------------------------------------------------- */

export async function listRoles(tenantId: string) {
  const [roleRows, permRows, countRows] = await Promise.all([
    db
      .select()
      .from(roles)
      .where(eq(roles.tenantId, tenantId))
      .orderBy(roles.isSystem, roles.name),
    db
      .select({
        roleId: rolePermissions.roleId,
        code: rolePermissions.permissionCode,
      })
      .from(rolePermissions)
      .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
      .where(eq(roles.tenantId, tenantId)),
    db
      .select({ roleId: roleAssignments.roleId, n: sql<number>`count(*)::int` })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.tenantId, tenantId),
          eq(roleAssignments.isActive, true),
        ),
      )
      .groupBy(roleAssignments.roleId),
  ]);
  const perms = new Map<string, string[]>();
  for (const p of permRows) {
    const list = perms.get(p.roleId) ?? [];
    list.push(p.code);
    perms.set(p.roleId, list);
  }
  const counts = new Map(countRows.map((c) => [c.roleId, Number(c.n)]));
  return roleRows.map((r) => ({
    ...r,
    permissions: (perms.get(r.id) ?? []).sort(),
    assignmentCount: counts.get(r.id) ?? 0,
  }));
}

export async function listAssignments(tenantId: string, actor?: Actor) {
  const rows = await db
    .select({
      id: roleAssignments.id,
      userId: roleAssignments.userId,
      userName: users.name,
      userEmail: users.email,
      roleId: roles.id,
      roleKey: roles.key,
      roleName: roles.name,
      scopeType: roleAssignments.scopeType,
      scopeId: roleAssignments.scopeId,
      createdAt: roleAssignments.createdAt,
      assignedBy: roleAssignments.assignedBy,
    })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .innerJoin(users, eq(users.id, roleAssignments.userId))
    .where(
      and(
        eq(roleAssignments.tenantId, tenantId),
        eq(roleAssignments.isActive, true),
      ),
    )
    .orderBy(users.name, roles.name);

  // Without tenant scope, only show assignments the caller can actually see:
  // their own, plus department/group assignments inside their covered scope.
  if (actor && !hasTenantScope(actor, "role.view")) {
    const covered = coveredDepartments(actor, "role.view");
    return rows.filter((r) => {
      if (r.userId === actor.userId) return true;
      if (r.scopeType === "department" && r.scopeId)
        return covered.all || covered.ids.includes(r.scopeId);
      if (r.scopeType === "group" && r.scopeId)
        return actor.groupIds.includes(r.scopeId);
      return false;
    });
  }
  return rows;
}

/**
 * Active users of the tenant whose role assignments grant `permission` at
 * TENANT scope (the "manager tier": tenant admins, tenant-scoped department
 * managers, auditors, …). Used for SLA escalation and other tenant-wide
 * announcements.
 */
export async function tenantScopedUserIds(
  tenantId: string,
  permission: PermissionCode,
): Promise<string[]> {
  const rows = await db
    .select({ userId: roleAssignments.userId })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .innerJoin(users, eq(users.id, roleAssignments.userId))
    .where(
      and(
        eq(roleAssignments.tenantId, tenantId),
        eq(roleAssignments.isActive, true),
        eq(roles.isActive, true),
        eq(roleAssignments.scopeType, "tenant"),
        eq(rolePermissions.permissionCode, permission),
      ),
    );
  return [...new Set(rows.map((r) => r.userId))];
}

export async function createRole(
  actor: Actor,
  input: {
    key?: string;
    name: string;
    description?: string | null;
    permissions: string[];
  },
) {
  if (!hasTenantScope(actor, "role.manage"))
    throw new ServiceError(403, "Managing roles requires tenant scope");
  const name = input.name?.trim();
  if (!name || name.length < 2 || name.length > 120)
    throw new ServiceError(400, "Role name must be 2-120 characters");

  const permissions = [...new Set(input.permissions ?? [])];
  const invalid = permissions.filter((p) => !isPermissionCode(p));
  if (invalid.length)
    throw new ServiceError(400, `Unknown permission(s): ${invalid.join(", ")}`);
  // No privilege escalation: a custom role can only bundle permissions the creator holds.
  const missing = permissions.filter((p) => !hasPermission(actor, p));
  if (missing.length)
    throw new ServiceError(
      403,
      `You cannot grant permissions you do not hold: ${missing.join(", ")}`,
    );

  let key = slugify(input.key || name).replace(/-/g, "_");
  if (SYSTEM_ROLE_KEYS.includes(key as (typeof SYSTEM_ROLE_KEYS)[number]))
    key = `custom_${key}`;
  const base = key.slice(0, 50);
  let n = 2;
  for (;;) {
    const dup = await db
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.tenantId, actor.tenantId), eq(roles.key, key)))
      .limit(1);
    if (!dup.length) break;
    key = `${base}_${n++}`;
  }

  const [role] = await db
    .insert(roles)
    .values({
      tenantId: actor.tenantId,
      key,
      name,
      description: input.description?.trim() || null,
      isSystem: false,
    })
    .returning();
  if (permissions.length) {
    await db
      .insert(rolePermissions)
      .values(
        permissions.map((code) => ({ roleId: role.id, permissionCode: code })),
      );
  }
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "role.created",
    entityType: "role",
    entityId: role.id,
    details: { key, name, permissions },
  });
  return role;
}

export async function updateRole(
  actor: Actor,
  id: string,
  input: {
    name?: string;
    description?: string | null;
    permissions?: string[];
    isActive?: boolean;
  },
) {
  if (!hasTenantScope(actor, "role.manage"))
    throw new ServiceError(403, "Managing roles requires tenant scope");
  if (!isUuid(id)) throw new ServiceError(404, "Role not found");
  const [role] = await db
    .select()
    .from(roles)
    .where(and(eq(roles.id, id), eq(roles.tenantId, actor.tenantId)))
    .limit(1);
  if (!role) throw new ServiceError(404, "Role not found");

  const patch: Partial<typeof roles.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120)
      throw new ServiceError(400, "Role name must be 2-120 characters");
    patch.name = name;
  }
  if (input.description !== undefined)
    patch.description = input.description?.trim() || null;

  let permissions: string[] | undefined;
  if (input.permissions !== undefined) {
    permissions = [...new Set(input.permissions)];
    const invalid = permissions.filter((p) => !isPermissionCode(p));
    if (invalid.length)
      throw new ServiceError(
        400,
        `Unknown permission(s): ${invalid.join(", ")}`,
      );
    const missing = permissions.filter((p) => !hasPermission(actor, p));
    if (missing.length)
      throw new ServiceError(
        403,
        `You cannot grant permissions you do not hold: ${missing.join(", ")}`,
      );
  }

  if (input.isActive === false && role.isActive) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.roleId, id),
          eq(roleAssignments.isActive, true),
        ),
      );
    if (Number(n) > 0)
      throw new ServiceError(
        409,
        "This role is still assigned. Revoke its assignments first before deactivating it.",
      );
  }
  if (
    role.key === "tenant_admin" &&
    permissions !== undefined &&
    (await activeTenantAdminCount(actor.tenantId)) > 0
  ) {
    if (
      !permissions.includes("user.manage") ||
      !permissions.includes("role.manage")
    )
      throw new ServiceError(
        400,
        "The Tenant admin role must keep member and role management access while it is assigned.",
      );
  }
  if (input.isActive !== undefined) patch.isActive = Boolean(input.isActive);

  const [updated] = await db
    .update(roles)
    .set(patch)
    .where(eq(roles.id, id))
    .returning();
  if (permissions !== undefined) {
    await db.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
    if (permissions.length) {
      await db
        .insert(rolePermissions)
        .values(
          permissions.map((code) => ({ roleId: id, permissionCode: code })),
        );
    }
  }
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "role.updated",
    entityType: "role",
    entityId: id,
    details: {
      before: {
        name: role.name,
        description: role.description,
        isActive: role.isActive,
      },
      after: {
        name: updated.name,
        description: updated.description,
        isActive: updated.isActive,
      },
      permissions,
    },
  });
  return updated;
}

export async function deleteRole(actor: Actor, id: string) {
  if (!hasTenantScope(actor, "role.manage"))
    throw new ServiceError(403, "Managing roles requires tenant scope");
  if (!isUuid(id)) throw new ServiceError(404, "Role not found");
  const [role] = await db
    .select()
    .from(roles)
    .where(and(eq(roles.id, id), eq(roles.tenantId, actor.tenantId)))
    .limit(1);
  if (!role) throw new ServiceError(404, "Role not found");
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(roleAssignments)
    .where(
      and(eq(roleAssignments.roleId, id), eq(roleAssignments.isActive, true)),
    );
  if (Number(n) > 0)
    throw new ServiceError(
      409,
      "This role is still assigned. Revoke its assignments first (or deactivate the role).",
    );
  await db.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
  await db
    .update(roles)
    .set({ isActive: false, updatedAt: new Date() })
    .where(eq(roles.id, id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "role.deleted",
    entityType: "role",
    entityId: id,
    details: { key: role.key, name: role.name },
  });
  return { ok: true };
}

async function activeTenantAdminCount(
  tenantId: string,
  excludeAssignmentId?: string,
): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(distinct ${roleAssignments.userId})::int` })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .innerJoin(users, eq(users.id, roleAssignments.userId))
    .where(
      and(
        eq(roleAssignments.tenantId, tenantId),
        eq(roleAssignments.isActive, true),
        eq(roles.key, "tenant_admin"),
        eq(roleAssignments.scopeType, "tenant"),
        eq(users.isActive, true),
        excludeAssignmentId
          ? ne(roleAssignments.id, excludeAssignmentId)
          : sql`true`,
      ),
    );
  return Number(rows[0]?.n ?? 0);
}

export async function assignRole(
  actor: Actor,
  input: {
    userId: string;
    roleId: string;
    scopeType: ScopeType;
    scopeId?: string | null;
  },
) {
  if (!isUuid(input.userId) || !isUuid(input.roleId))
    throw new ServiceError(400, "User and role are required");
  if (!["own", "group", "department", "tenant"].includes(input.scopeType))
    throw new ServiceError(400, "Invalid scope type");

  if (!hasPermission(actor, "role.manage"))
    throw new ServiceError(403, "Missing permission: role.manage");

  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, input.userId), eq(users.tenantId, actor.tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "User not found");
  if (!target.isActive)
    throw new ServiceError(400, "Cannot assign a role to a deactivated user");

  const [role] = await db
    .select()
    .from(roles)
    .where(
      and(
        eq(roles.id, input.roleId),
        eq(roles.tenantId, actor.tenantId),
        eq(roles.isActive, true),
      ),
    )
    .limit(1);
  if (!role) throw new ServiceError(404, "Role not found");

  const rolePerms = (
    await db
      .select({ code: rolePermissions.permissionCode })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, role.id))
  ).map((p) => p.code);

  // Scope validation
  let scopeId: string | null = null;
  if (input.scopeType === "tenant") {
    if (!hasTenantScope(actor, "role.manage"))
      throw new ServiceError(
        403,
        "Granting tenant scope requires tenant-scoped role.manage",
      );
  } else if (input.scopeType === "own") {
    // allowed for any holder of role.manage, subject to the permission-subset rule below
  } else if (input.scopeType === "department") {
    if (!isUuid(input.scopeId))
      throw new ServiceError(400, "Choose a department for this scope");
    const [dept] = await db
      .select()
      .from(departments)
      .where(
        and(
          eq(departments.id, input.scopeId),
          eq(departments.tenantId, actor.tenantId),
          eq(departments.isActive, true),
        ),
      )
      .limit(1);
    if (!dept) throw new ServiceError(400, "Department not found");
    if (!canInDepartment(actor, "role.manage", dept.id))
      throw new ServiceError(403, "You cannot grant roles in this department");
    scopeId = dept.id;
  } else {
    if (!isUuid(input.scopeId))
      throw new ServiceError(400, "Choose a group for this scope");
    const [group] = await db
      .select()
      .from(teams)
      .where(
        and(
          eq(teams.id, input.scopeId),
          eq(teams.tenantId, actor.tenantId),
          eq(teams.isActive, true),
        ),
      )
      .limit(1);
    if (!group) throw new ServiceError(400, "Group not found");
    if (!canForGroup(actor, "role.manage", group.id, group.departmentId))
      throw new ServiceError(403, "You cannot grant roles for this group");
    scopeId = group.id;
  }

  // No privilege escalation: without tenant-scoped role.manage, the assigner must hold every permission being granted.
  if (!hasTenantScope(actor, "role.manage")) {
    const extra = rolePerms.filter((p) => !hasPermission(actor, p));
    if (extra.length)
      throw new ServiceError(
        403,
        "You cannot grant a role that bundles permissions you do not hold",
      );
  }
  if (
    rolePerms.includes("platform.operate") &&
    !hasPermission(actor, "platform.operate")
  ) {
    throw new ServiceError(
      403,
      "platform_admin cannot be granted from a tenant",
    );
  }

  const existing = await db
    .select({ id: roleAssignments.id })
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.tenantId, actor.tenantId),
        eq(roleAssignments.userId, target.id),
        eq(roleAssignments.roleId, role.id),
        eq(roleAssignments.scopeType, input.scopeType),
        scopeId
          ? eq(roleAssignments.scopeId, scopeId)
          : sql`${roleAssignments.scopeId} is null`,
        eq(roleAssignments.isActive, true),
      ),
    )
    .limit(1);
  if (existing.length)
    throw new ServiceError(409, "This role assignment already exists");

  const [assignment] = await db
    .insert(roleAssignments)
    .values({
      tenantId: actor.tenantId,
      userId: target.id,
      roleId: role.id,
      scopeType: input.scopeType,
      scopeId,
      assignedBy: actor.userId,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "role.assigned",
    entityType: "user",
    entityId: target.id,
    details: {
      assignmentId: assignment.id,
      roleKey: role.key,
      scopeType: input.scopeType,
      scopeId,
    },
  });
  return assignment;
}

export async function revokeAssignment(actor: Actor, assignmentId: string) {
  if (!hasPermission(actor, "role.manage"))
    throw new ServiceError(403, "Missing permission: role.manage");
  if (!isUuid(assignmentId))
    throw new ServiceError(404, "Assignment not found");

  const [row] = await db
    .select({
      assignment: roleAssignments,
      roleKey: roles.key,
      roleName: roles.name,
      userName: users.name,
    })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .innerJoin(users, eq(users.id, roleAssignments.userId))
    .where(
      and(
        eq(roleAssignments.id, assignmentId),
        eq(roleAssignments.tenantId, actor.tenantId),
        eq(roleAssignments.isActive, true),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Assignment not found");

  // Scope check: revoking requires covering the assignment's scope.
  const a = row.assignment;
  if (a.scopeType === "tenant" || a.scopeType === "own") {
    if (!hasTenantScope(actor, "role.manage"))
      throw new ServiceError(
        403,
        "Revoking tenant/own-scope assignments requires tenant scope",
      );
  } else if (a.scopeType === "department") {
    if (!canInDepartment(actor, "role.manage", a.scopeId))
      throw new ServiceError(
        403,
        "You cannot revoke assignments outside your scope",
      );
  } else if (a.scopeType === "group") {
    const [group] = await db
      .select()
      .from(teams)
      .where(eq(teams.id, a.scopeId as string))
      .limit(1);
    if (
      !group ||
      !canForGroup(actor, "role.manage", group.id, group.departmentId)
    ) {
      throw new ServiceError(
        403,
        "You cannot revoke assignments outside your scope",
      );
    }
  }

  if (row.roleKey === "tenant_admin" && a.scopeType === "tenant") {
    const remaining = await activeTenantAdminCount(actor.tenantId, a.id);
    if (remaining === 0)
      throw new ServiceError(
        400,
        "At least one active tenant admin must remain",
      );
  }

  await db
    .update(roleAssignments)
    .set({ isActive: false, updatedAt: new Date() })
    .where(eq(roleAssignments.id, assignmentId));

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "role.revoked",
    entityType: "user",
    entityId: a.userId,
    details: {
      assignmentId: a.id,
      roleKey: row.roleKey,
      scopeType: a.scopeType,
      scopeId: a.scopeId,
      userName: row.userName,
    },
  });
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Per-agent module access (job-description based module assignment)          */
/* -------------------------------------------------------------------------- */

export type AgentModuleAccess = {
  userId: string;
  modules: ModuleSelection[];
  jobDescription: string | null;
  hasCustomProfile: boolean;
  effectivePermissions: string[];
  updatedAt: string | null;
};

/**
 * Effective module access for every member of a tenant. Agents with a saved
 * module profile use that selection; everyone else shows the closest modules
 * derived from their active role permissions.
 */
export async function listAgentModuleAccess(
  tenantId: string,
): Promise<Record<string, AgentModuleAccess>> {
  const [profileRows, permissionRows] = await Promise.all([
    db
      .select()
      .from(agentAccessProfiles)
      .where(eq(agentAccessProfiles.tenantId, tenantId)),
    db
      .select({
        userId: roleAssignments.userId,
        code: rolePermissions.permissionCode,
      })
      .from(roleAssignments)
      .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
      .innerJoin(
        rolePermissions,
        eq(rolePermissions.roleId, roleAssignments.roleId),
      )
      .where(
        and(
          eq(roleAssignments.tenantId, tenantId),
          eq(roleAssignments.isActive, true),
          eq(roles.isActive, true),
        ),
      ),
  ]);

  const rolePermsByUser = new Map<string, Set<string>>();
  for (const row of permissionRows) {
    const set = rolePermsByUser.get(row.userId) ?? new Set<string>();
    set.add(row.code);
    rolePermsByUser.set(row.userId, set);
  }
  const profileByUser = new Map(profileRows.map((p) => [p.userId, p]));
  const userIds = new Set([
    ...profileByUser.keys(),
    ...rolePermsByUser.keys(),
  ]);

  const result: Record<string, AgentModuleAccess> = {};
  for (const userId of userIds) {
    const profile = profileByUser.get(userId);
    if (profile) {
      const normalized = normalizeModuleSelection(profile.modules);
      const modules = normalized.ok ? normalized.value : [];
      result[userId] = {
        userId,
        modules,
        jobDescription: profile.jobDescription ?? null,
        hasCustomProfile: true,
        effectivePermissions: permissionsForSelection(modules).sort(),
        updatedAt: profile.updatedAt
          ? new Date(profile.updatedAt).toISOString()
          : null,
      };
    } else {
      const rolePerms = [...(rolePermsByUser.get(userId) ?? [])];
      result[userId] = {
        userId,
        modules: deriveModuleSelectionFromPermissions(rolePerms),
        jobDescription: null,
        hasCustomProfile: false,
        effectivePermissions: rolePerms.sort(),
        updatedAt: null,
      };
    }
  }
  return result;
}

async function activeTenantAdminUserIds(tenantId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: roleAssignments.userId })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .innerJoin(users, eq(users.id, roleAssignments.userId))
    .where(
      and(
        eq(roleAssignments.tenantId, tenantId),
        eq(roleAssignments.isActive, true),
        eq(roles.isActive, true),
        eq(roles.key, "tenant_admin"),
        eq(roleAssignments.scopeType, "tenant"),
        eq(users.isActive, true),
      ),
    );
  return [...new Set(rows.map((r) => r.userId))];
}

/**
 * The last active tenant admin must keep both member and role management
 * permissions even when a module profile overrides their role bundle.
 */
async function assertTenantAdminManagementRemains(
  tenantId: string,
  targetUserId: string,
  nextPermissions: string[],
): Promise<void> {
  const admins = await activeTenantAdminUserIds(tenantId);
  if (!admins.includes(targetUserId)) return;
  const nextCanManage =
    nextPermissions.includes("user.manage") &&
    nextPermissions.includes("role.manage");
  if (nextCanManage) return;

  const otherAdmins = admins.filter((id) => id !== targetUserId);
  if (otherAdmins.length === 0) {
    throw new ServiceError(
      400,
      "At least one active tenant admin must keep member and role management access",
    );
  }
  const profiles = await db
    .select({
      userId: agentAccessProfiles.userId,
      modules: agentAccessProfiles.modules,
    })
    .from(agentAccessProfiles)
    .where(eq(agentAccessProfiles.tenantId, tenantId));
  const profileByUser = new Map(profiles.map((p) => [p.userId, p.modules]));
  const anyOtherAdminCanManage = otherAdmins.some((id) => {
    const stored = profileByUser.get(id);
    if (stored === undefined) return true;
    const normalized = normalizeModuleSelection(stored);
    const perms = normalized.ok
      ? permissionsForSelection(normalized.value)
      : [];
    return (
      perms.includes("user.manage") && perms.includes("role.manage")
    );
  });
  if (!anyOtherAdminCanManage) {
    throw new ServiceError(
      400,
      "At least one active tenant admin must keep member and role management access",
    );
  }
}

export async function setAgentModules(
  actor: Actor,
  userId: string,
  input: { modules: unknown; jobDescription?: string | null },
): Promise<AgentModuleAccess> {
  if (!hasTenantScope(actor, "user.manage"))
    throw new ServiceError(
      403,
      "Assigning module access requires tenant-scoped user.manage",
    );
  if (!isUuid(userId)) throw new ServiceError(404, "Member not found");

  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, actor.tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "Member not found");
  if (!target.isActive)
    throw new ServiceError(
      400,
      "Cannot assign module access to a deactivated member",
    );

  const normalized = normalizeModuleSelection(input.modules);
  if (!normalized.ok) throw new ServiceError(400, normalized.error);
  const modules = normalized.value;
  const selectedPermissions = permissionsForSelection(modules);

  // No privilege escalation: a module manager without tenant role.manage may
  // only assign module permissions they hold themselves.
  if (!hasTenantScope(actor, "role.manage")) {
    const missing = selectedPermissions.filter(
      (p) => !hasPermission(actor, p),
    );
    if (missing.length) {
      throw new ServiceError(
        403,
        `You cannot grant permissions you do not hold: ${missing.join(", ")}`,
      );
    }
  }

  const jobDescription = input.jobDescription?.trim() || null;
  if (jobDescription && jobDescription.length > 2000)
    throw new ServiceError(
      400,
      "Job description must be 2000 characters or fewer",
    );

  await assertTenantAdminManagementRemains(
    actor.tenantId,
    target.id,
    selectedPermissions,
  );

  const [existing] = await db
    .select()
    .from(agentAccessProfiles)
    .where(
      and(
        eq(agentAccessProfiles.tenantId, actor.tenantId),
        eq(agentAccessProfiles.userId, target.id),
      ),
    )
    .limit(1);

  const now = new Date();
  await db
    .insert(agentAccessProfiles)
    .values({
      tenantId: actor.tenantId,
      userId: target.id,
      modules,
      jobDescription,
      updatedBy: actor.userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [agentAccessProfiles.tenantId, agentAccessProfiles.userId],
      set: {
        modules,
        jobDescription,
        updatedBy: actor.userId,
        updatedAt: now,
      },
    });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "agent.modules.updated",
    entityType: "user",
    entityId: target.id,
    details: {
      userName: target.name,
      userEmail: target.email,
      before: existing
        ? {
            modules: existing.modules,
            jobDescription: existing.jobDescription,
          }
        : null,
      after: { modules, jobDescription },
    },
  });

  return {
    userId: target.id,
    modules,
    jobDescription,
    hasCustomProfile: true,
    effectivePermissions: selectedPermissions.sort(),
    updatedAt: now.toISOString(),
  };
}

export async function resetAgentModules(
  actor: Actor,
  userId: string,
): Promise<AgentModuleAccess> {
  if (!hasTenantScope(actor, "user.manage"))
    throw new ServiceError(
      403,
      "Resetting module access requires tenant-scoped user.manage",
    );
  if (!isUuid(userId)) throw new ServiceError(404, "Member not found");

  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, actor.tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "Member not found");

  const [existing] = await db
    .select()
    .from(agentAccessProfiles)
    .where(
      and(
        eq(agentAccessProfiles.tenantId, actor.tenantId),
        eq(agentAccessProfiles.userId, target.id),
      ),
    )
    .limit(1);
  if (existing && !hasTenantScope(actor, "role.manage")) {
    // Restoring the role's default permissions can also grant access the
    // actor does not hold; only a role manager may widen access this way.
    const defaultRows = await db
      .select({ code: rolePermissions.permissionCode })
      .from(roleAssignments)
      .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
      .innerJoin(
        rolePermissions,
        eq(rolePermissions.roleId, roleAssignments.roleId),
      )
      .where(
        and(
          eq(roleAssignments.tenantId, actor.tenantId),
          eq(roleAssignments.userId, target.id),
          eq(roleAssignments.isActive, true),
          eq(roles.isActive, true),
        ),
      );
    const missing = [
      ...new Set(defaultRows.map((r) => r.code)),
    ].filter((code) => !hasPermission(actor, code));
    if (missing.length) {
      throw new ServiceError(
        403,
        `You cannot restore permissions you do not hold: ${missing.join(", ")}`,
      );
    }
  }

  if (existing) {
    await db
      .delete(agentAccessProfiles)
      .where(
        and(
          eq(agentAccessProfiles.tenantId, actor.tenantId),
          eq(agentAccessProfiles.userId, target.id),
        ),
      );
  }

  if (existing) {
    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "agent.modules.reset",
      entityType: "user",
      entityId: target.id,
      details: {
        userName: target.name,
        userEmail: target.email,
        before: {
          modules: existing.modules,
          jobDescription: existing.jobDescription,
        },
      },
    });
  }

  const access = await listAgentModuleAccess(actor.tenantId);
  return (
    access[target.id] ?? {
      userId: target.id,
      modules: [],
      jobDescription: null,
      hasCustomProfile: false,
      effectivePermissions: [],
      updatedAt: null,
    }
  );
}

/* -------------------------------------------------------------------------- */
/* Members (users) - deactivation instead of hard delete                      */
/* -------------------------------------------------------------------------- */

export async function deactivateUser(actor: Actor, userId: string) {
  if (!isUuid(userId)) throw new ServiceError(404, "Member not found");
  if (!hasTenantScope(actor, "user.manage"))
    throw new ServiceError(403, "Deactivating members requires tenant scope");
  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, actor.tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "Member not found");
  if (target.id === actor.userId)
    throw new ServiceError(400, "You cannot deactivate yourself");
  if (!target.isActive) return target;

  // Guard: the last active tenant admin cannot be deactivated.
  if (actor.rbacV2) {
    const isAdmin = await db
      .select({ id: roleAssignments.id })
      .from(roleAssignments)
      .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
      .where(
        and(
          eq(roleAssignments.userId, target.id),
          eq(roleAssignments.tenantId, actor.tenantId),
          eq(roleAssignments.isActive, true),
          eq(roleAssignments.scopeType, "tenant"),
          eq(roles.key, "tenant_admin"),
        ),
      )
      .limit(1);
    if (isAdmin.length) {
      const [{ n }] = await db
        .select({
          n: sql<number>`count(distinct ${roleAssignments.userId})::int`,
        })
        .from(roleAssignments)
        .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
        .innerJoin(users, eq(users.id, roleAssignments.userId))
        .where(
          and(
            eq(roleAssignments.tenantId, actor.tenantId),
            eq(roleAssignments.isActive, true),
            eq(roleAssignments.scopeType, "tenant"),
            eq(roles.key, "tenant_admin"),
            eq(users.isActive, true),
            ne(roleAssignments.userId, target.id),
          ),
        );
      if (Number(n) === 0)
        throw new ServiceError(
          400,
          "At least one active tenant admin must remain",
        );
    }
  }

  const now = new Date();
  await db
    .update(users)
    .set({ isActive: false, deactivatedAt: now, updatedAt: now })
    .where(eq(users.id, target.id));

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "user.deactivated",
    entityType: "user",
    entityId: target.id,
    details: { name: target.name, email: target.email },
  });
  return { ...target, isActive: false, deactivatedAt: now };
}

export async function reactivateUser(actor: Actor, userId: string) {
  if (!isUuid(userId)) throw new ServiceError(404, "Member not found");
  if (!hasTenantScope(actor, "user.manage"))
    throw new ServiceError(403, "Reactivating members requires tenant scope");
  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, actor.tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "Member not found");
  const [updated] = await db
    .update(users)
    .set({ isActive: true, deactivatedAt: null, updatedAt: new Date() })
    .where(eq(users.id, target.id))
    .returning();
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "user.reactivated",
    entityType: "user",
    entityId: target.id,
    details: { name: target.name, email: target.email },
  });
  return updated;
}

export async function listAudit(tenantId: string, limit = 50) {
  return db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.tenantId, tenantId))
    .orderBy(sql`${auditLogs.createdAt} desc`)
    .limit(limit);
}
