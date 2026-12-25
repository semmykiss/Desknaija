import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  inviteTokens,
  users,
  roles,
  roleAssignments,
  teams,
  userDepartments,
  teamMembers,
  agentAccessProfiles,
} from "@/lib/db/schema";
import { normalizeModuleSelection } from "@/lib/authz/modules";
import { and, eq, isNull, gt } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";
import { writeAudit } from "@/lib/audit";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(2).max(200),
  password: z.string().min(8),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      { error: "Password must be at least 8 characters." },
      { status: 400 },
    );

  const [invite] = await db
    .select()
    .from(inviteTokens)
    .where(
      and(
        eq(inviteTokens.token, token),
        isNull(inviteTokens.acceptedAt),
        gt(inviteTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!invite)
    return NextResponse.json(
      { error: "This invitation is invalid or has expired." },
      { status: 404 },
    );

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, invite.email))
    .limit(1);
  if (existing)
    return NextResponse.json(
      { error: "An account with this email already exists." },
      { status: 409 },
    );

  const [user] = await db
    .insert(users)
    .values({
      tenantId: invite.tenantId,
      name: parsed.data.name,
      email: invite.email,
      passwordHash: await hashPassword(parsed.data.password),
      role: invite.role,
      title: invite.name,
      emailVerified: new Date(),
    })
    .returning();

  // Grant the role and scope captured on the invitation.
  // Older tenants/invites may predate provisioning: make sure the system roles exist.
  const { provisionTenantRbac } = await import("@/lib/services/rbac");
  await provisionTenantRbac(invite.tenantId);
  const roleKey =
    invite.roleKey ??
    (invite.role === "admin"
      ? "tenant_admin"
      : invite.role === "customer"
        ? "requester"
        : "agent");
  const [role] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(
      and(
        eq(roles.tenantId, invite.tenantId),
        eq(roles.key, roleKey),
        eq(roles.isActive, true),
      ),
    )
    .limit(1);
  if (role) {
    const scopeType =
      invite.scopeType ??
      (roleKey === "tenant_admin" || roleKey === "auditor"
        ? "tenant"
        : roleKey === "requester"
          ? "own"
          : "department");
    let scopeId =
      scopeType === "tenant" || scopeType === "own" ? null : invite.scopeId;
    if (scopeType === "department" && !scopeId) {
      const { getDefaultDepartment } = await import("@/lib/services/rbac");
      const dept = await getDefaultDepartment(invite.tenantId);
      scopeId = dept?.id ?? null;
    }
    if (scopeType === "tenant" || scopeType === "own" || scopeId) {
      const already = await db
        .select({ id: roleAssignments.id })
        .from(roleAssignments)
        .where(
          and(
            eq(roleAssignments.tenantId, invite.tenantId),
            eq(roleAssignments.userId, user.id),
            eq(roleAssignments.roleId, role.id),
            eq(roleAssignments.scopeType, scopeType),
            eq(roleAssignments.isActive, true),
          ),
        )
        .limit(1);
      if (!already.length) {
        await db.insert(roleAssignments).values({
          tenantId: invite.tenantId,
          userId: user.id,
          roleId: role.id,
          scopeType,
          scopeId: scopeId ?? null,
          assignedBy: invite.createdBy ?? null,
        });
      }
    }

    // Memberships implied by the granted scope.
    if (scopeType === "department" && scopeId) {
      await db
        .insert(userDepartments)
        .values({
          departmentId: scopeId,
          userId: user.id,
          tenantId: invite.tenantId,
        })
        .onConflictDoUpdate({
          target: [userDepartments.departmentId, userDepartments.userId],
          set: { isActive: true },
        });
    } else if (scopeType === "group" && scopeId) {
      const [group] = await db
        .select({ departmentId: teams.departmentId })
        .from(teams)
        .where(eq(teams.id, scopeId))
        .limit(1);
      if (group?.departmentId) {
        await db
          .insert(userDepartments)
          .values({
            departmentId: group.departmentId,
            userId: user.id,
            tenantId: invite.tenantId,
          })
          .onConflictDoUpdate({
            target: [userDepartments.departmentId, userDepartments.userId],
            set: { isActive: true },
          });
      }
      await db
        .insert(teamMembers)
        .values({
          teamId: scopeId,
          userId: user.id,
          tenantId: invite.tenantId,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: [teamMembers.teamId, teamMembers.userId],
          set: { isActive: true },
        });
    } else if (scopeType === "tenant") {
      // Tenant-wide members join the default department (needed for assigning them tickets).
      const { getDefaultDepartment } = await import("@/lib/services/rbac");
      const general = await getDefaultDepartment(invite.tenantId);
      if (general) {
        await db
          .insert(userDepartments)
          .values({
            departmentId: general.id,
            userId: user.id,
            tenantId: invite.tenantId,
          })
          .onConflictDoUpdate({
            target: [userDepartments.departmentId, userDepartments.userId],
            set: { isActive: true },
          });
      }
    }
  }

  // Direct module profile captured on the invitation (overrides role perms).
  if (invite.modules !== undefined && invite.modules !== null) {
    const normalized = normalizeModuleSelection(invite.modules);
    const now = new Date();
    await db
      .insert(agentAccessProfiles)
      .values({
        tenantId: invite.tenantId,
        userId: user.id,
        modules: normalized.ok ? normalized.value : [],
        jobDescription: invite.jobDescription ?? null,
        updatedBy: invite.createdBy ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [agentAccessProfiles.tenantId, agentAccessProfiles.userId],
        set: {
          modules: normalized.ok ? normalized.value : [],
          jobDescription: invite.jobDescription ?? null,
          updatedBy: invite.createdBy ?? null,
          updatedAt: now,
        },
      });
  }

  await db
    .update(inviteTokens)
    .set({ acceptedAt: new Date() })
    .where(eq(inviteTokens.id, invite.id));

  await writeAudit({
    tenantId: invite.tenantId,
    actorId: invite.createdBy ?? null,
    actorName: "Invitation",
    action: "user.invite_accepted",
    entityType: "user",
    entityId: user.id,
    details: {
      email: invite.email,
      roleKey,
      scopeType: invite.scopeType ?? null,
      scopeId: invite.scopeId ?? null,
      modules: invite.modules ?? null,
      jobDescription: invite.jobDescription ?? null,
    },
  });

  return NextResponse.json({ ok: true }, { status: 201 });
}
