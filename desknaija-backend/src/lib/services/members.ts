import { db } from "@/lib/db";
import {
  users,
  roles,
  roleAssignments,
  departments,
  userDepartments,
} from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "@/lib/services/errors";
import {
  deactivateUser,
  getDefaultDepartment,
  provisionTenantRbac,
  reactivateUser,
} from "@/lib/services/rbac";
import { assertSeatAvailable } from "@/lib/services/licenses";
import type { Actor } from "@/lib/authz/policy";
import { hasTenantScope } from "@/lib/authz/policy";

export type MemberRole = "admin" | "agent" | "customer";

const ROLE_KEY_BY_LEGACY: Record<MemberRole, string> = {
  admin: "tenant_admin",
  agent: "agent",
  customer: "requester",
};

const SYSTEM_MEMBER_ROLE_KEYS = ["tenant_admin", "agent", "requester"];

function requireTenantUserManage(actor: Actor) {
  if (!hasTenantScope(actor, "user.manage")) {
    throw new ServiceError(
      403,
      "Managing users requires tenant-scoped user.manage",
    );
  }
}

async function assertDepartment(tenantId: string, departmentId: string) {
  const [dept] = await db
    .select({ id: departments.id, isActive: departments.isActive })
    .from(departments)
    .where(
      and(eq(departments.id, departmentId), eq(departments.tenantId, tenantId)),
    )
    .limit(1);
  if (!dept || !dept.isActive) {
    throw new ServiceError(400, "Department not found");
  }
  return dept;
}

/**
 * Keep the legacy role column and the RBAC v2 system role assignment in sync.
 * Custom role assignments are left untouched.
 */
async function syncSystemRole(
  actor: Actor,
  userId: string,
  role: MemberRole,
  departmentId: string | null,
) {
  const tenantId = actor.tenantId;
  await provisionTenantRbac(tenantId);
  const roleKey = ROLE_KEY_BY_LEGACY[role];
  const [roleRow] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(
      and(
        eq(roles.tenantId, tenantId),
        eq(roles.key, roleKey),
        eq(roles.isActive, true),
      ),
    )
    .limit(1);
  if (!roleRow) {
    throw new ServiceError(500, "Workspace role could not be provisioned");
  }

  // Deactivate previous system-role grants so a role change takes effect now.
  const existing = await db
    .select({ id: roleAssignments.id, key: roles.key })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .where(
      and(
        eq(roleAssignments.tenantId, tenantId),
        eq(roleAssignments.userId, userId),
        eq(roleAssignments.isActive, true),
      ),
    );
  for (const row of existing) {
    if (SYSTEM_MEMBER_ROLE_KEYS.includes(row.key)) {
      await db
        .update(roleAssignments)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(roleAssignments.id, row.id));
    }
  }

  let scopeType: "tenant" | "department" | "own" = "department";
  let scopeId: string | null = null;
  if (role === "admin") {
    scopeType = "tenant";
  } else if (role === "customer") {
    scopeType = "own";
  } else {
    const deptId = departmentId ?? (await getDefaultDepartment(tenantId))?.id;
    if (!deptId) throw new ServiceError(400, "Choose a department");
    scopeType = "department";
    scopeId = deptId;
  }

  await db.insert(roleAssignments).values({
    tenantId,
    userId,
    roleId: roleRow.id,
    scopeType,
    scopeId,
    assignedBy: actor.userId,
  });
}

async function setPrimaryDepartment(
  tenantId: string,
  userId: string,
  departmentId: string | null,
) {
  await db
    .update(userDepartments)
    .set({ isActive: false })
    .where(
      and(
        eq(userDepartments.tenantId, tenantId),
        eq(userDepartments.userId, userId),
      ),
    );
  if (!departmentId) return;
  await db
    .insert(userDepartments)
    .values({ departmentId, userId, tenantId, isActive: true })
    .onConflictDoUpdate({
      target: [userDepartments.departmentId, userDepartments.userId],
      set: { isActive: true },
    });
}

async function getMemberRow(tenantId: string, userId: string) {
  const [row] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      title: users.title,
      availability: users.availability,
      isActive: users.isActive,
      deactivatedAt: users.deactivatedAt,
      mfaEnabledAt: users.mfaEnabledAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "User not found");
  const depts = await db
    .select({ departmentId: userDepartments.departmentId })
    .from(userDepartments)
    .where(
      and(
        eq(userDepartments.tenantId, tenantId),
        eq(userDepartments.userId, userId),
        eq(userDepartments.isActive, true),
      ),
    );
  const { mfaEnabledAt, ...rest } = row;
  return {
    ...rest,
    mfaEnabled: Boolean(mfaEnabledAt),
    departmentIds: depts.map((d) => d.departmentId),
  };
}

/** Admin action: set a new password for a workspace user. */
export async function resetMemberPassword(
  actor: Actor,
  userId: string,
  password: string,
) {
  requireTenantUserManage(actor);
  const tenantId = actor.tenantId;
  const [target] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "User not found");

  await db
    .update(users)
    .set({ passwordHash: await hashPassword(password), updatedAt: new Date() })
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "user.password_reset",
    entityType: "user",
    entityId: userId,
    details: { name: target.name, email: target.email },
  });
  return { ok: true };
}

/** Admin action: clear a user's TOTP / 2FA enrollment so they can set it up again. */
export async function resetMemberMfa(actor: Actor, userId: string) {
  requireTenantUserManage(actor);
  const tenantId = actor.tenantId;
  const [target] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      mfaEnabledAt: users.mfaEnabledAt,
      mfaSecret: users.mfaSecret,
      twoFactorEnabled: users.twoFactorEnabled,
    })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "User not found");

  const hadMfa = Boolean(
    target.mfaEnabledAt || target.mfaSecret || target.twoFactorEnabled,
  );
  if (!hadMfa) {
    throw new ServiceError(400, "This user does not have 2FA enabled");
  }

  await db
    .update(users)
    .set({
      mfaSecret: null,
      mfaEnabledAt: null,
      twoFactorEnabled: false,
      updatedAt: new Date(),
    })
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "user.mfa_reset",
    entityType: "user",
    entityId: userId,
    details: { name: target.name, email: target.email },
  });
  return { ok: true };
}

export async function createMember(
  actor: Actor,
  input: {
    name: string;
    email: string;
    password: string;
    role: MemberRole;
    title?: string | null;
    departmentId?: string | null;
    availability?: string;
    isActive?: boolean;
  },
) {
  requireTenantUserManage(actor);
  const tenantId = actor.tenantId;
  const email = input.email.trim().toLowerCase();

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (existing) throw new ServiceError(409, "A user with that email already exists.");

  let departmentId = input.departmentId ?? null;
  if (departmentId) await assertDepartment(tenantId, departmentId);

  const isActive = input.isActive !== false;
  if (isActive && input.role !== "customer") {
    await assertSeatAvailable(tenantId);
  }

  if (input.role === "agent") {
    departmentId =
      departmentId ?? (await getDefaultDepartment(tenantId))?.id ?? null;
    if (!departmentId) throw new ServiceError(400, "Choose a department");
  }

  const [created] = await db
    .insert(users)
    .values({
      tenantId,
      name: input.name.trim(),
      email,
      passwordHash: await hashPassword(input.password),
      role: input.role,
      title: input.title?.trim() || null,
      availability: input.availability ?? "online",
      isActive,
      deactivatedAt: isActive ? null : new Date(),
      emailVerified: new Date(),
    })
    .returning({ id: users.id });

  await syncSystemRole(actor, created.id, input.role, departmentId);
  if (departmentId) {
    await setPrimaryDepartment(tenantId, created.id, departmentId);
  } else if (input.role !== "customer") {
    const fallback = await getDefaultDepartment(tenantId);
    if (fallback) await setPrimaryDepartment(tenantId, created.id, fallback.id);
  }

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "user.created",
    entityType: "user",
    entityId: created.id,
    details: {
      name: input.name.trim(),
      email,
      role: input.role,
      title: input.title?.trim() || null,
      departmentId,
      isActive,
    },
  });

  return getMemberRow(tenantId, created.id);
}

export async function updateMember(
  actor: Actor,
  userId: string,
  input: {
    name?: string;
    email?: string;
    password?: string;
    role?: MemberRole;
    title?: string | null;
    departmentId?: string | null;
    availability?: string;
    isActive?: boolean;
  },
) {
  requireTenantUserManage(actor);
  const tenantId = actor.tenantId;

  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "User not found");
  if (target.id === actor.userId && input.isActive === false) {
    throw new ServiceError(400, "You cannot deactivate yourself");
  }
  if (
    target.role === "owner" &&
    input.role &&
    (input.role as string) !== target.role
  ) {
    throw new ServiceError(400, "The workspace owner's role cannot be changed");
  }
  if (target.role === "owner" && input.isActive === false) {
    throw new ServiceError(400, "The workspace owner cannot be deactivated");
  }

  let email: string | undefined;
  if (input.email !== undefined) {
    email = input.email.trim().toLowerCase();
    const [conflict] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, email), ne(users.id, userId)))
      .limit(1);
    if (conflict)
      throw new ServiceError(409, "A user with that email already exists.");
  }

  if (input.departmentId) {
    await assertDepartment(tenantId, input.departmentId);
  }

  const nextRole = (input.role ?? target.role) as MemberRole;
  if (
    input.role === "agent" &&
    input.departmentId === null
  ) {
    throw new ServiceError(400, "Agents need a department");
  }

  const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) patch.name = input.name.trim();
  if (email !== undefined) patch.email = email;
  if (input.title !== undefined) patch.title = input.title?.trim() || null;
  if (input.availability !== undefined) patch.availability = input.availability;
  if (input.password !== undefined) {
    patch.passwordHash = await hashPassword(input.password);
  }
  if (input.role !== undefined && target.role !== "owner") {
    patch.role = input.role;
  }
  await db
    .update(users)
    .set(patch)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));

  let nextDepartmentId: string | null | undefined;
  if (input.departmentId !== undefined) {
    nextDepartmentId = input.departmentId;
  } else if (target.role !== nextRole && nextRole === "agent") {
    nextDepartmentId = (await getDefaultDepartment(tenantId))?.id ?? null;
  }
  if (nextRole === "agent" && nextDepartmentId === null) {
    nextDepartmentId = (await getDefaultDepartment(tenantId))?.id ?? null;
  }
  if (nextRole === "agent" && !nextDepartmentId) {
    throw new ServiceError(400, "Choose a department for this agent");
  }

  if (
    target.role !== "owner" &&
    ((input.role !== undefined && input.role !== target.role) ||
      input.departmentId !== undefined)
  ) {
    await syncSystemRole(actor, userId, nextRole, nextDepartmentId ?? null);
  }
  if (nextDepartmentId !== undefined) {
    await setPrimaryDepartment(tenantId, userId, nextDepartmentId);
  }

  if (input.isActive !== undefined && input.isActive !== target.isActive) {
    if (input.isActive) {
      await reactivateUser(actor, userId);
    } else {
      await deactivateUser(actor, userId);
    }
  }

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "user.updated",
    entityType: "user",
    entityId: userId,
    details: {
      name: input.name?.trim() ?? target.name,
      email: email ?? target.email,
      role: patch.role ?? target.role,
      title:
        input.title !== undefined ? input.title?.trim() || null : target.title,
      departmentId: nextDepartmentId ?? null,
      isActive: input.isActive ?? target.isActive,
      passwordChanged: input.password !== undefined,
    },
  });

  return getMemberRow(tenantId, userId);
}

export async function deleteMember(actor: Actor, userId: string) {
  requireTenantUserManage(actor);
  const tenantId = actor.tenantId;
  if (userId === actor.userId) {
    throw new ServiceError(400, "You cannot delete yourself");
  }
  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  if (!target) throw new ServiceError(404, "User not found");
  if (target.role === "owner") {
    throw new ServiceError(400, "The workspace owner cannot be deleted");
  }

  // Never remove the last active tenant admin.
  const adminRows = await db
    .select({ userId: roleAssignments.userId })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .innerJoin(users, eq(users.id, roleAssignments.userId))
    .where(
      and(
        eq(roleAssignments.tenantId, tenantId),
        eq(roleAssignments.isActive, true),
        eq(roleAssignments.scopeType, "tenant"),
        eq(roles.key, "tenant_admin"),
        eq(users.isActive, true),
      ),
    );
  const isAdmin = adminRows.some((r) => r.userId === userId);
  if (isAdmin && adminRows.filter((r) => r.userId !== userId).length === 0) {
    throw new ServiceError(400, "At least one active tenant admin must remain");
  }

  try {
    await db
      .delete(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));
  } catch (e: any) {
    const code = e?.code ?? e?.cause?.code;
    if (code === "23503") {
      // The user has ticket/chat history. Preserve that history by revoking
      // access instead of breaking foreign keys.
      await deactivateUser(actor, userId);
      await writeAudit({
        tenantId,
        actorId: actor.userId,
        actorName: actor.name,
        action: "user.deleted",
        entityType: "user",
        entityId: userId,
        details: {
          name: target.name,
          email: target.email,
          mode: "deactivated",
        },
      });
      return { ok: true, deleted: false, deactivated: true };
    }
    throw e;
  }

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "user.deleted",
    entityType: "user",
    entityId: userId,
    details: { name: target.name, email: target.email, mode: "deleted" },
  });
  return { ok: true, deleted: true, deactivated: false };
}
