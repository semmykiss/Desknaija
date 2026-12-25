import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { canForGroup, canInDepartment, hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { ROLE_DEFS, isPermissionCode, type ScopeType } from "@/lib/authz/permissions";
import { db } from "@/lib/db";
import { inviteTokens, users, tenants, roles, rolePermissions, teams, departments } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { sendEmail, appUrl } from "@/lib/services/email";
import { getDefaultDepartment } from "@/lib/services/rbac";
import { writeAudit } from "@/lib/audit";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(2).max(200),
  email: z.string().email(),
  /** Legacy alias: "admin" → tenant_admin/tenant, "agent" → agent/department. */
  role: z.enum(["admin", "agent"]).optional(),
  roleKey: z.string().max(60).optional(),
  scopeType: z.enum(["own", "group", "department", "tenant"]).optional(),
  scopeId: z.string().uuid().nullable().optional(),
  title: z.string().max(150).optional(),
});

export async function POST(req: Request) {
  const guard = await guardPermission("user.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { name, email, title, role } = parsed.data;
  const normalized = email.toLowerCase();
  const tenantId = actor.tenantId;

  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, normalized)).limit(1);
  if (existing.length) return NextResponse.json({ error: "A user with that email already exists." }, { status: 409 });

  // Resolve the role to grant. Legacy `role` maps onto the default roles.
  let roleKey = parsed.data.roleKey ?? (role === "admin" ? "tenant_admin" : role === "agent" ? "agent" : "agent");
  if (!(roleKey in ROLE_DEFS)) {
    const [custom] = await db
      .select({ key: roles.key })
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.key, roleKey), eq(roles.isActive, true)))
      .limit(1);
    if (!custom) return NextResponse.json({ error: "Unknown role" }, { status: 400 });
  } else {
    roleKey = roleKey as keyof typeof ROLE_DEFS;
  }

  // Only role managers may invite into a role other than the plain agent role.
  if (roleKey !== "agent" && !hasPermission(actor, "role.manage")) {
    return NextResponse.json({ error: "Missing permission: role.manage" }, { status: 403 });
  }

  const defaultScope: ScopeType =
    roleKey === "tenant_admin" || roleKey === "auditor"
      ? "tenant"
      : roleKey === "requester"
        ? "own"
        : "department";
  const scopeType: ScopeType = parsed.data.scopeType ?? defaultScope;
  let scopeId: string | null = null;

  if (scopeType === "tenant") {
    if (!hasTenantScope(actor, "user.manage")) return NextResponse.json({ error: "Granting tenant scope requires tenant-scoped user.manage" }, { status: 403 });
  } else if (scopeType === "own") {
    scopeId = null;
  } else if (scopeType === "department") {
    scopeId = parsed.data.scopeId ?? (await getDefaultDepartment(tenantId))?.id ?? null;
    if (!scopeId) return NextResponse.json({ error: "Choose a department" }, { status: 400 });
    const [dept] = await db
      .select({ id: departments.id, isActive: departments.isActive })
      .from(departments)
      .where(and(eq(departments.id, scopeId), eq(departments.tenantId, tenantId)))
      .limit(1);
    if (!dept || !dept.isActive) return NextResponse.json({ error: "Department not found" }, { status: 400 });
    const actorCan = scopeType === "department" && (hasTenantScope(actor, "user.manage") || canInDepartment(actor, "user.manage", scopeId));
    if (!actorCan) return NextResponse.json({ error: "You cannot invite members into that department" }, { status: 403 });
  } else {
    if (!parsed.data.scopeId) return NextResponse.json({ error: "Choose a group" }, { status: 400 });
    scopeId = parsed.data.scopeId;
    const [group] = await db
      .select({ id: teams.id, departmentId: teams.departmentId, isActive: teams.isActive })
      .from(teams)
      .where(and(eq(teams.id, scopeId), eq(teams.tenantId, tenantId)))
      .limit(1);
    if (!group || !group.isActive) return NextResponse.json({ error: "Group not found" }, { status: 400 });
    if (!canForGroup(actor, "user.manage", group.id, group.departmentId)) {
      return NextResponse.json({ error: "You cannot invite members into that group" }, { status: 403 });
    }
  }

  // No privilege escalation through invitations.
  const rolePerms: string[] =
    roleKey in ROLE_DEFS
      ? [...ROLE_DEFS[roleKey as keyof typeof ROLE_DEFS].permissions]
      : (
          await db
            .select({ code: rolePermissions.permissionCode })
            .from(rolePermissions)
            .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
            .where(and(eq(roles.tenantId, tenantId), eq(roles.key, roleKey)))
        ).map((r) => r.code);
  if (!hasTenantScope(actor, "role.manage")) {
    const extra = rolePerms.filter((p) => isPermissionCode(p) && !hasPermission(actor, p));
    if (extra.length) return NextResponse.json({ error: "You cannot grant a role that bundles permissions you do not hold" }, { status: 403 });
  }
  if (rolePerms.includes("platform.operate") && !hasPermission(actor, "platform.operate")) {
    return NextResponse.json({ error: "platform_admin cannot be granted from a tenant" }, { status: 403 });
  }

  const legacyRole: "admin" | "agent" | "customer" =
    roleKey === "tenant_admin" ? "admin" : roleKey === "requester" ? "customer" : "agent";

  const token = randomBytes(24).toString("hex");
  await db.insert(inviteTokens).values({
    tenantId,
    email: normalized,
    name,
    role: legacyRole,
    roleKey,
    scopeType,
    scopeId,
    token,
    expiresAt: new Date(Date.now() + 7 * 24 * 3600_000),
    createdBy: actor.userId,
  });

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "user.invited",
    entityType: "user",
    entityId: null,
    details: { email: normalized, name, roleKey, scopeType, scopeId },
  });

  const [tenant] = await db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const link = `${appUrl()}/invite/${token}`;
  const emailResult = await sendEmail({
    tenantId,
    to: normalized,
    subject: `You're invited to join ${tenant?.name ?? "a workspace"} on DeskNaija`,
    body: `Hi ${name},\n\n${actor.name} invited you to join the ${tenant?.name ?? ""} support workspace on DeskNaija${title ? ` as ${title}` : ""}.\n\nAccept your invitation and set your password:\n${link}\n\nThis link expires in 7 days.`,
    kind: "invite",
  });
  return NextResponse.json({ ok: true, link: emailResult.status === "stub" ? link : undefined, emailStatus: emailResult.status }, { status: 201 });
}
