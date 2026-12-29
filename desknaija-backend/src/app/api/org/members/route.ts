import { NextResponse } from "next/server";
import { z } from "zod";
import {
  guardPermission,
  guardTenantPermission,
  readJson,
  errorResponse,
} from "@/lib/authz/http";
import { db } from "@/lib/db";
import { users, userDepartments, teamMembers, teams } from "@/lib/db/schema";
import { listAgentModuleAccess } from "@/lib/services/rbac";
import { createMember } from "@/lib/services/members";
import { and, eq } from "drizzle-orm";

const createSchema = z.object({
  name: z.string().trim().min(2).max(200),
  email: z.string().trim().email().max(320),
  password: z.string().min(8).max(200),
  role: z.enum(["admin", "agent", "customer"]),
  title: z.string().max(150).nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  availability: z.enum(["online", "away", "offline"]).optional(),
  isActive: z.boolean().optional(),
});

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
        mfaEnabledAt: users.mfaEnabledAt,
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
  const members = memberRows.map(({ mfaEnabledAt, ...m }) => ({
    ...m,
    mfaEnabled: Boolean(mfaEnabledAt),
    departmentIds: deptRows
      .filter((d) => d.userId === m.id)
      .map((d) => d.departmentId),
    groupIds: groupRows.filter((g) => g.userId === m.id).map((g) => g.groupId),
    moduleAccess: moduleAccess[m.id] ?? null,
  }));
  return NextResponse.json({ members });
}

/** Create a workspace user directly (admin user management). */
export async function POST(req: Request) {
  const guard = await guardTenantPermission("user.manage");
  if (!guard.ok) return guard.response;
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  try {
    const member = await createMember(guard.actor, parsed.data);
    return NextResponse.json({ member }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
