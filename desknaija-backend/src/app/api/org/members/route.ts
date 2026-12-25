import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users, userDepartments, teamMembers, teams } from "@/lib/db/schema";
import { listAgentModuleAccess } from "@/lib/services/rbac";
import { and, eq } from "drizzle-orm";

/** Workspace members (including deactivated ones so they can be reactivated). */
export async function GET() {
  const guard = await guardPermission("user.view");
  if (!guard.ok) return guard.response;
  const tenantId = guard.actor.tenantId;

  const [memberRows, deptRows, groupRows] = await Promise.all([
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
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.tenantId, tenantId))
      .orderBy(users.name),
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
    db
      .select({ userId: teamMembers.userId, groupId: teamMembers.teamId })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .where(
        and(
          eq(teamMembers.tenantId, tenantId),
          eq(teamMembers.isActive, true),
          eq(teams.isActive, true),
        ),
      ),
  ]);

  const moduleAccess = await listAgentModuleAccess(tenantId);
  const members = memberRows.map((m) => ({
    ...m,
    departmentIds: deptRows
      .filter((d) => d.userId === m.id)
      .map((d) => d.departmentId),
    groupIds: groupRows.filter((g) => g.userId === m.id).map((g) => g.groupId),
    moduleAccess: moduleAccess[m.id] ?? null,
  }));
  return NextResponse.json({ members });
}
