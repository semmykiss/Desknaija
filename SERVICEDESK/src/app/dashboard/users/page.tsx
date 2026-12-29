import { redirect } from "next/navigation";
import { requireActor } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { listDepartments } from "@/lib/services/rbac";
import { db } from "@/lib/db";
import { users, userDepartments } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { UsersManager } from "@/components/users-manager";

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const actor = await requireActor();
  if (!hasPermission(actor, "user.view")) {
    redirect("/dashboard?denied=users");
  }
  const tenantId = actor.tenantId;

  const canViewDepartments = hasPermission(actor, "department.view");
  const [memberRows, deptRows, deptMemberRows] = await Promise.all([
    db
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
      })
      .from(users)
      .where(eq(users.tenantId, tenantId))
      .orderBy(users.name),
    canViewDepartments
      ? listDepartments(tenantId)
      : Promise.resolve([]),
    db
      .select({
        userId: userDepartments.userId,
        departmentId: userDepartments.departmentId,
      })
      .from(userDepartments)
      .where(
        and(
          eq(userDepartments.tenantId, tenantId),
          eq(userDepartments.isActive, true),
        ),
      ),
  ]);

  const departments = deptRows
    .filter((d) => d.department.isActive)
    .map((d) => ({
      id: d.department.id,
      name: d.department.name,
      slug: d.department.slug,
    }));

  const members = memberRows.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    role: m.role,
    title: m.title,
    availability: m.availability,
    isActive: m.isActive,
    deactivatedAt: m.deactivatedAt
      ? new Date(m.deactivatedAt).toISOString()
      : null,
    mfaEnabled: Boolean(m.mfaEnabledAt),
    departmentIds: deptMemberRows
      .filter((d) => d.userId === m.id)
      .map((d) => d.departmentId),
  }));

  return (
    <UsersManager
      members={members}
      departments={departments}
      currentUserId={actor.userId}
      canManage={hasTenantScope(actor, "user.manage")}
    />
  );
}
