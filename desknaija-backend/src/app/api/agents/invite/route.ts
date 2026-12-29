import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  canForGroup,
  canInDepartment,
  hasPermission,
  hasTenantScope,
} from "@/lib/authz/policy";
import {
  isPermissionCode,
  type ScopeType,
} from "@/lib/authz/permissions";
import {
  normalizeModuleSelection,
  permissionsForSelection,
  type ModuleSelection,
} from "@/lib/authz/modules";
import { db } from "@/lib/db";
import {
  inviteTokens,
  users,
  tenants,
  roles,
  rolePermissions,
  teams,
  departments,
} from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { sendEmail, appUrl } from "@/lib/services/email";
import { getDefaultDepartment } from "@/lib/services/rbac";
import { assertSeatAvailable } from "@/lib/services/licenses";
import { ServiceError } from "@/lib/services/errors";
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
  /** Optional direct module selection; overrides the role's permission bundle. */
  modules: z.array(z.unknown()).optional(),
  jobDescription: z.string().max(2000).optional(),
});

export async function POST(req: Request) {
  const guard = await guardPermission("user.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsedInput = parsed.data;
  const { name, email, title, role } = parsedInput;
  const normalized = email.toLowerCase();
  const tenantId = actor.tenantId;

  let moduleSelection: ModuleSelection[] | undefined;
  if (parsedInput.modules !== undefined) {
    const normalizedModules = normalizeModuleSelection(parsedInput.modules);
    if (!normalizedModules.ok)
      return NextResponse.json(
        { error: normalizedModules.error },
        { status: 400 },
      );
    moduleSelection = normalizedModules.value;
  }
  const jobDescription = parsedInput.jobDescription?.trim() || null;

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, normalized))
    .limit(1);
  if (existing.length)
    return NextResponse.json(
      { error: "A user with that email already exists." },
      { status: 409 },
    );

  // Resolve the role to grant from the workspace's live role catalogue so
  // customised system roles use their current name and permissions.
  let roleKey =
    parsed.data.roleKey ??
    (role === "admin" ? "tenant_admin" : role === "agent" ? "agent" : "agent");
  const [roleRow] = await db
    .select({ id: roles.id, key: roles.key })
    .from(roles)
    .where(
      and(
        eq(roles.tenantId, tenantId),
        eq(roles.key, roleKey),
        eq(roles.isActive, true),
      ),
    )
    .limit(1);
  if (!roleRow)
    return NextResponse.json({ error: "Unknown or inactive role" }, { status: 400 });
  roleKey = roleRow.key;

  // Only role managers may invite into a role other than the plain agent role.
  if (roleKey !== "agent" && !hasPermission(actor, "role.manage")) {
    return NextResponse.json(
      { error: "Missing permission: role.manage" },
      { status: 403 },
    );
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
    if (!hasTenantScope(actor, "user.manage"))
      return NextResponse.json(
        { error: "Granting tenant scope requires tenant-scoped user.manage" },
        { status: 403 },
      );
  } else if (scopeType === "own") {
    scopeId = null;
  } else if (scopeType === "department") {
    scopeId =
      parsed.data.scopeId ?? (await getDefaultDepartment(tenantId))?.id ?? null;
    if (!scopeId)
      return NextResponse.json(
        { error: "Choose a department" },
        { status: 400 },
      );
    const [dept] = await db
      .select({ id: departments.id, isActive: departments.isActive })
      .from(departments)
      .where(
        and(eq(departments.id, scopeId), eq(departments.tenantId, tenantId)),
      )
      .limit(1);
    if (!dept || !dept.isActive)
      return NextResponse.json(
        { error: "Department not found" },
        { status: 400 },
      );
    const actorCan =
      scopeType === "department" &&
      (hasTenantScope(actor, "user.manage") ||
        canInDepartment(actor, "user.manage", scopeId));
    if (!actorCan)
      return NextResponse.json(
        { error: "You cannot invite members into that department" },
        { status: 403 },
      );
  } else {
    if (!parsed.data.scopeId)
      return NextResponse.json({ error: "Choose a group" }, { status: 400 });
    scopeId = parsed.data.scopeId;
    const [group] = await db
      .select({
        id: teams.id,
        departmentId: teams.departmentId,
        isActive: teams.isActive,
      })
      .from(teams)
      .where(and(eq(teams.id, scopeId), eq(teams.tenantId, tenantId)))
      .limit(1);
    if (!group || !group.isActive)
      return NextResponse.json({ error: "Group not found" }, { status: 400 });
    if (!canForGroup(actor, "user.manage", group.id, group.departmentId)) {
      return NextResponse.json(
        { error: "You cannot invite members into that group" },
        { status: 403 },
      );
    }
  }

  // No privilege escalation through invitations. Check the role's current
  // permissions (which may have been customised by the workspace).
  const rolePerms: string[] = (
    await db
      .select({ code: rolePermissions.permissionCode })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, roleRow.id))
  ).map((r) => r.code);
  if (!hasTenantScope(actor, "role.manage")) {
    const extra = rolePerms.filter(
      (p) => isPermissionCode(p) && !hasPermission(actor, p),
    );
    if (extra.length)
      return NextResponse.json(
        {
          error:
            "You cannot grant a role that bundles permissions you do not hold",
        },
        { status: 403 },
      );
  }
  if (
    rolePerms.includes("platform.operate") &&
    !hasPermission(actor, "platform.operate")
  ) {
    return NextResponse.json(
      { error: "platform_admin cannot be granted from a tenant" },
      { status: 403 },
    );
  }
  // A module profile narrows or reshapes the role's permissions; it can never
  // grant permissions the inviter does not hold.
  if (moduleSelection && !hasTenantScope(actor, "role.manage")) {
    const extraModules = permissionsForSelection(moduleSelection).filter(
      (p) => !hasPermission(actor, p),
    );
    if (extraModules.length) {
      return NextResponse.json(
        {
          error: `You cannot grant permissions you do not hold: ${extraModules.join(", ")}`,
        },
        { status: 403 },
      );
    }
  }

  const legacyRole: "admin" | "agent" | "customer" =
    roleKey === "tenant_admin"
      ? "admin"
      : roleKey === "requester"
        ? "customer"
        : "agent";

  // staff invitations consume a seat on the workspace license.
  if (legacyRole !== "customer") {
    try {
      await assertSeatAvailable(tenantId);
    } catch (e) {
      if (e instanceof ServiceError)
        return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
  }

  const token = randomBytes(24).toString("hex");
  await db.insert(inviteTokens).values({
    tenantId,
    email: normalized,
    name,
    role: legacyRole,
    roleKey,
    scopeType,
    scopeId,
    modules: moduleSelection,
    jobDescription,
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
    details: {
      email: normalized,
      name,
      roleKey,
      scopeType,
      scopeId,
      modules: moduleSelection ?? null,
      jobDescription,
    },
  });

  const [tenant] = await db
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const workspaceName = tenant?.name ?? "your workspace";
  const roleLabel =
    roleKey === "tenant_admin"
      ? "workspace admin"
      : roleKey === "agent"
        ? "support agent"
        : roleKey
            .replace(/[_-]+/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase());
  const roleTitle = `${roleLabel[0]?.toUpperCase() ?? ""}${roleLabel.slice(1)}`;
  const link = `${appUrl()}/invite/${token}`;
  const emailResult = await sendEmail({
    tenantId,
    to: normalized,
    subject: `You're invited to join ${tenant?.name ?? "a workspace"} on DeskNaija`,
    content: {
      eyebrow: "You're invited",
      heading: `Join ${workspaceName} on DeskNaija`,
      preheader: `${actor.name} invited you to join ${workspaceName} as ${roleLabel}. Accept your invitation to get started.`,
      greeting: `Hi ${name},`,
      paragraphs: [
        `${actor.name} invited you to join ${workspaceName} on DeskNaija as ${roleLabel}.`,
        "Accept your invitation to set up your password and get started with your workspace.",
      ],
      details: [
        { label: "Workspace", value: workspaceName },
        { label: "Role", value: roleTitle },
        ...(title ? [{ label: "Title", value: title }] : []),
        { label: "Invited by", value: actor.name },
        { label: "Expires", value: "In 7 days" },
      ],
      cta: { label: "Accept invitation", url: link },
      callout: {
        title: "Keep this invitation private",
        body: "This link is unique to you and expires in 7 days. If you weren't expecting this invitation, you can safely ignore this email.",
        tone: "info",
      },
    },
    kind: "invite",
  });
  // The inviting admin always gets the link back so they can copy/share it
  // (and so automation/tests can complete the invite); the email is a copy,
  // not the only delivery route.
  return NextResponse.json(
    { ok: true, link, emailStatus: emailResult.status },
    { status: 201 },
  );
}
