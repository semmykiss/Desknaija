/**
 * platform owner console service.
 *
 * Operator-only operations that sit above all tenant walls:
 *  - owner accounts (soft-disabled, never deleted) + signed console sessions
 *  - tenant provisioning with a unique subdomain, first workspace owner,
 *    RBAC defaults, default SLA/tags and an initial license
 *  - license management (plan, seats, status, expiry) that syncs tenant plan
 *    features and immediately gates dashboard access, portal and widget
 *  - cross-tenant platform audit trail
 *
 * Every mutation writes both a platform audit row and a tenant audit row so
 * workspace admins can see operator changes to their workspace.
 */
import { cookies } from "next/headers";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  auditLogs,
  platformAuditLogs,
  platformOwners,
  slaPolicies,
  tags,
  tenantLicenses,
  tenants,
  tickets,
  users,
  type PlatformOwner,
  type Tenant,
  type TenantLicense,
} from "@/lib/db/schema";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { writeAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/features";
import {
  effectiveSeats,
  isPlanKey,
  licenseStatus,
  planFeatureMap,
  planFor,
  rootDomainFromEnv,
  tenantDomainForSlug,
  trialExpiryFor,
  validateLicenseInput,
  validateOwnerAccount,
  validateProvisionTenant,
  type EffectiveLicenseStatus,
  type LicenseStatus,
  type PlanKey,
} from "@/lib/platform-engine";
import {
  OWNER_SESSION_COOKIE,
  ownerSessionSecret,
  verifyOwnerSession,
} from "@/lib/platform-session";
import {
  createLicenseForTenant,
  getTenantLicense,
  syncTenantPlan,
} from "./licenses";
import {
  getPlatformBillingOverview,
  getTenantBillingSnapshot,
  type PlatformBillingOverview,
  type TenantBillingSnapshot,
} from "./billing";
import { provisionTenantRbac } from "./rbac";
import { ServiceError } from "./errors";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAFF_ROLES = ["owner", "admin", "agent"] as const;

/* -------------------------------------------------------------------------- */
/* Flag gate                                                                  */
/* -------------------------------------------------------------------------- */

/** Deployment-level kill switch for the console (env `FEATURE_PLATFORM_CONSOLE`). */
export function ownerConsoleEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return isFeatureEnabled("platformConsole", null, env);
}

/* -------------------------------------------------------------------------- */
/* Views                                                                      */
/* -------------------------------------------------------------------------- */

export type PlatformOwnerView = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
};

export type LicenseView = {
  id: string | null;
  plan: PlanKey;
  planName: string;
  status: LicenseStatus;
  effectiveStatus: EffectiveLicenseStatus;
  blocked: boolean;
  statusLabel: string;
  seats: number | null;
  effectiveSeats: number;
  licenseKey: string;
  expiresAt: string | null;
  notes: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type PlatformTenantView = {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  subdomain: string | null;
  plan: PlanKey;
  license: LicenseView;
  staffCount: number;
  ticketCount: number;
  createdAt: string;
};

export type TenantStaffView = {
  id: string;
  name: string;
  email: string;
  role: string;
  availability: string;
  isActive: boolean;
  lastSeenAt: string | null;
};

export type TenantAuditView = {
  id: string;
  actorName: string | null;
  action: string;
  entityType: string;
  details: Record<string, unknown>;
  createdAt: string;
};

export type PlatformTenantDetail = PlatformTenantView & {
  staff: TenantStaffView[];
  recentAudit: TenantAuditView[];
  billing: TenantBillingSnapshot;
};

export type PlatformAuditView = {
  id: string;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
};

export type PlatformOverview = {
  tenants: { total: number; active: number; trialing: number; blocked: number };
  plans: Record<PlanKey, number>;
  members: number;
  tickets: number;
  billing: {
    mrrNgn: number;
    arrNgn: number;
    subscriptions: PlatformBillingOverview["subscriptions"];
    invoices: PlatformBillingOverview["invoices"];
  };
  recentAudit: PlatformAuditView[];
};

function serializeOwner(owner: PlatformOwner): PlatformOwnerView {
  return {
    id: owner.id,
    name: owner.name,
    email: owner.email,
    isActive: owner.isActive,
    lastLoginAt: owner.lastLoginAt
      ? new Date(owner.lastLoginAt).toISOString()
      : null,
    createdAt: new Date(owner.createdAt).toISOString(),
  };
}

function resolvePlan(value: string | null | undefined): PlanKey {
  return isPlanKey(value) ? value : "free";
}

function serializeLicense(
  tenant: Tenant,
  license: TenantLicense | null,
): LicenseView {
  if (!license) {
    const plan = resolvePlan(tenant.plan);
    const state = licenseStatus({ status: "active", expiresAt: null });
    return {
      id: null,
      plan,
      planName: planFor(plan).name,
      status: "active",
      effectiveStatus: state.status,
      blocked: state.blocked,
      statusLabel: state.label,
      seats: null,
      effectiveSeats: effectiveSeats({ seats: null, plan }),
      licenseKey: "",
      expiresAt: null,
      notes: null,
      createdAt: null,
      updatedAt: null,
    };
  }
  const plan = resolvePlan(license.plan);
  const state = licenseStatus(license);
  return {
    id: license.id,
    plan,
    planName: planFor(plan).name,
    status: (license.status as LicenseStatus) ?? "active",
    effectiveStatus: state.status,
    blocked: state.blocked,
    statusLabel: state.label,
    seats: license.seats ?? null,
    effectiveSeats: effectiveSeats({ seats: license.seats, plan }),
    licenseKey: license.licenseKey,
    expiresAt: license.expiresAt
      ? new Date(license.expiresAt).toISOString()
      : null,
    notes: license.notes ?? null,
    createdAt: new Date(license.createdAt).toISOString(),
    updatedAt: new Date(license.updatedAt).toISOString(),
  };
}

function serializeTenant(
  tenant: Tenant,
  license: TenantLicense | null,
  staffCount: number,
  ticketCount: number,
): PlatformTenantView {
  const licenseView = serializeLicense(tenant, license);
  const subdomain =
    tenant.domain?.trim() ||
    tenantDomainForSlug(tenant.slug, rootDomainFromEnv()) ||
    null;
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    domain: tenant.domain ?? null,
    subdomain,
    plan: licenseView.plan,
    license: licenseView,
    staffCount,
    ticketCount,
    createdAt: new Date(tenant.createdAt).toISOString(),
  };
}

async function writePlatformAudit(params: {
  actor?: PlatformOwner | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(platformAuditLogs).values({
      actorOwnerId: params.actor?.id ?? null,
      actorName: params.actor
        ? `${params.actor.name} (${params.actor.email})`
        : null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      details: params.details ?? {},
    });
  } catch (err) {
    console.error("platform audit write failed", params.action, err);
  }
}

/* -------------------------------------------------------------------------- */
/* Console authentication                                                     */
/* -------------------------------------------------------------------------- */

export async function authenticatePlatformOwner(
  emailRaw: string,
  password: string,
): Promise<PlatformOwner> {
  const email = String(emailRaw ?? "")
    .trim()
    .toLowerCase();
  const [owner] = await db
    .select()
    .from(platformOwners)
    .where(sql`lower(${platformOwners.email}) = ${email}`)
    .limit(1);
  const valid = owner
    ? await verifyPassword(password, owner.passwordHash)
    : false;
  if (!owner || !owner.isActive || !valid) {
    throw new ServiceError(401, "Invalid email or password");
  }
  const now = new Date();
  await db
    .update(platformOwners)
    .set({ lastLoginAt: now, updatedAt: now })
    .where(eq(platformOwners.id, owner.id));
  await writePlatformAudit({
    actor: owner,
    action: "platform.login",
    entityType: "platform_owner",
    entityId: owner.id,
  });
  return owner;
}

export async function getPlatformOwnerFromSession(): Promise<PlatformOwner | null> {
  const store = await cookies();
  const token = store.get(OWNER_SESSION_COOKIE)?.value;
  const session = verifyOwnerSession(token, ownerSessionSecret());
  if (!session) return null;
  if (!UUID_RE.test(session.ownerId)) return null;
  const [owner] = await db
    .select()
    .from(platformOwners)
    .where(eq(platformOwners.id, session.ownerId))
    .limit(1);
  if (!owner || !owner.isActive) return null;
  return owner;
}

export async function requirePlatformOwner(): Promise<PlatformOwner> {
  const owner = await getPlatformOwnerFromSession();
  if (!owner) throw new ServiceError(401, "Owner sign-in required");
  return owner;
}

/* -------------------------------------------------------------------------- */
/* Platform owners                                                            */
/* -------------------------------------------------------------------------- */

export async function listPlatformOwners(): Promise<PlatformOwnerView[]> {
  const rows = await db
    .select()
    .from(platformOwners)
    .orderBy(asc(platformOwners.createdAt));
  return rows.map(serializeOwner);
}

export async function createPlatformOwner(
  actor: PlatformOwner,
  body: unknown,
): Promise<PlatformOwnerView> {
  const parsed = validateOwnerAccount(body);
  if (!parsed.ok) throw new ServiceError(400, parsed.error);
  const { name, email, password } = parsed.value;
  const [existing] = await db
    .select({ id: platformOwners.id })
    .from(platformOwners)
    .where(sql`lower(${platformOwners.email}) = ${email}`)
    .limit(1);
  if (existing)
    throw new ServiceError(
      409,
      "A platform owner with that email already exists",
    );

  const [row] = await db
    .insert(platformOwners)
    .values({ name, email, passwordHash: await hashPassword(password) })
    .returning();
  await writePlatformAudit({
    actor,
    action: "platform.owner.created",
    entityType: "platform_owner",
    entityId: row.id,
    details: { email, name },
  });
  return serializeOwner(row);
}

export async function setPlatformOwnerActive(
  actor: PlatformOwner,
  id: string,
  body: unknown,
): Promise<PlatformOwnerView> {
  if (!UUID_RE.test(id))
    throw new ServiceError(404, "Platform owner not found");
  const isActive = (body as { isActive?: unknown })?.isActive;
  if (typeof isActive !== "boolean")
    throw new ServiceError(400, "isActive must be true or false");

  const [target] = await db
    .select()
    .from(platformOwners)
    .where(eq(platformOwners.id, id))
    .limit(1);
  if (!target) throw new ServiceError(404, "Platform owner not found");
  if (target.id === actor.id && !isActive) {
    throw new ServiceError(400, "You cannot deactivate your own account");
  }
  if (!isActive && target.isActive) {
    const activeOwners = await db
      .select({ id: platformOwners.id })
      .from(platformOwners)
      .where(eq(platformOwners.isActive, true));
    if (activeOwners.filter((o) => o.id !== target.id).length === 0) {
      throw new ServiceError(
        400,
        "At least one active platform owner is required",
      );
    }
  }
  if (target.isActive === isActive) return serializeOwner(target);

  const [row] = await db
    .update(platformOwners)
    .set({ isActive, updatedAt: new Date() })
    .where(eq(platformOwners.id, id))
    .returning();
  await writePlatformAudit({
    actor,
    action: isActive
      ? "platform.owner.activated"
      : "platform.owner.deactivated",
    entityType: "platform_owner",
    entityId: id,
    details: { email: target.email, name: target.name },
  });
  return serializeOwner(row);
}

/* -------------------------------------------------------------------------- */
/* Tenants & licensing                                                        */
/* -------------------------------------------------------------------------- */

export type TenantListFilters = {
  search?: string;
  status?: string;
  plan?: string;
};

export async function listPlatformTenants(
  filters: TenantListFilters = {},
): Promise<PlatformTenantView[]> {
  const [tenantRows, licenseRows, staffRows, ticketRows] = await Promise.all([
    db.select().from(tenants).orderBy(desc(tenants.createdAt)),
    db.select().from(tenantLicenses),
    db
      .select({ tenantId: users.tenantId, count: sql<number>`count(*)::int` })
      .from(users)
      .where(
        and(eq(users.isActive, true), inArray(users.role, [...STAFF_ROLES])),
      )
      .groupBy(users.tenantId),
    db
      .select({ tenantId: tickets.tenantId, count: sql<number>`count(*)::int` })
      .from(tickets)
      .groupBy(tickets.tenantId),
  ]);
  const licenseByTenant = new Map(licenseRows.map((l) => [l.tenantId, l]));
  const staffByTenant = new Map(
    staffRows.map((r) => [r.tenantId ?? "", Number(r.count)]),
  );
  const ticketByTenant = new Map(
    ticketRows.map((r) => [r.tenantId, Number(r.count)]),
  );

  let views = tenantRows.map((t) =>
    serializeTenant(
      t,
      licenseByTenant.get(t.id) ?? null,
      staffByTenant.get(t.id) ?? 0,
      ticketByTenant.get(t.id) ?? 0,
    ),
  );

  const search = filters.search?.trim().toLowerCase();
  if (search) {
    views = views.filter((v) =>
      [
        v.name,
        v.slug,
        v.domain ?? "",
        v.license.licenseKey,
        v.license.planName,
      ].some((field) => field.toLowerCase().includes(search)),
    );
  }
  if (filters.plan && isPlanKey(filters.plan)) {
    views = views.filter((v) => v.plan === filters.plan);
  }
  if (filters.status === "blocked") {
    views = views.filter((v) => v.license.blocked);
  } else if (filters.status === "active" || filters.status === "trialing") {
    views = views.filter((v) => v.license.effectiveStatus === filters.status);
  } else if (filters.status && filters.status !== "all") {
    views = views.filter((v) => v.license.effectiveStatus === filters.status);
  }
  return views;
}

export async function getPlatformTenant(
  id: string,
): Promise<PlatformTenantDetail | null> {
  if (!UUID_RE.test(id)) return null;
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, id))
    .limit(1);
  if (!tenant) return null;
  const [
    license,
    staffRows,
    staffCountRows,
    ticketCountRows,
    auditRows,
    billing,
  ] = await Promise.all([
    getTenantLicense(id),
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        availability: users.availability,
        isActive: users.isActive,
        lastSeenAt: users.lastSeenAt,
      })
      .from(users)
      .where(and(eq(users.tenantId, id), inArray(users.role, [...STAFF_ROLES])))
      .orderBy(asc(users.createdAt))
      .limit(100),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(
        and(
          eq(users.tenantId, id),
          eq(users.isActive, true),
          inArray(users.role, [...STAFF_ROLES]),
        ),
      ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(tickets)
      .where(eq(tickets.tenantId, id)),
    db
      .select({
        id: auditLogs.id,
        actorName: auditLogs.actorName,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        details: auditLogs.details,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(15),
    getTenantBillingSnapshot(id),
  ]);

  const view = serializeTenant(
    tenant,
    license,
    Number(staffCountRows[0]?.count ?? 0),
    Number(ticketCountRows[0]?.count ?? 0),
  );
  return {
    ...view,
    billing,
    staff: staffRows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      availability: u.availability,
      isActive: u.isActive,
      lastSeenAt: u.lastSeenAt ? new Date(u.lastSeenAt).toISOString() : null,
    })),
    recentAudit: auditRows.map((a) => ({
      id: a.id,
      actorName: a.actorName ?? null,
      action: a.action,
      entityType: a.entityType,
      details: (a.details ?? {}) as Record<string, unknown>,
      createdAt: new Date(a.createdAt).toISOString(),
    })),
  };
}

export async function provisionTenant(
  actor: PlatformOwner,
  body: unknown,
): Promise<PlatformTenantDetail> {
  const parsed = validateProvisionTenant(body);
  if (!parsed.ok) throw new ServiceError(400, parsed.error);
  const v = parsed.value;
  const root = rootDomainFromEnv();
  const domain = tenantDomainForSlug(v.slug, root);

  const [slugTaken] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(sql`lower(${tenants.slug}) = ${v.slug}`)
    .limit(1);
  if (slugTaken)
    throw new ServiceError(409, `Subdomain "${v.slug}" is already in use`);
  if (domain) {
    const [domainTaken] = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(sql`lower(${tenants.domain}) = ${domain}`)
      .limit(1);
    if (domainTaken)
      throw new ServiceError(409, "That workspace subdomain is already in use");
  }

  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${v.ownerEmail}`)
    .limit(1);
  if (existingUser)
    throw new ServiceError(
      409,
      "A workspace user with that email already exists",
    );
  const [existingPlatformOwner] = await db
    .select({ id: platformOwners.id })
    .from(platformOwners)
    .where(sql`lower(${platformOwners.email}) = ${v.ownerEmail}`)
    .limit(1);
  if (existingPlatformOwner)
    throw new ServiceError(409, "That email belongs to a platform owner");

  const now = new Date();
  const planDef = planFor(v.plan);
  const status: LicenseStatus = planDef.trialDays ? "trialing" : "active";
  const expiresAt =
    v.expiresAt !== undefined
      ? v.expiresAt
        ? new Date(v.expiresAt)
        : null
      : trialExpiryFor(v.plan, now);

  const passwordHash = await hashPassword(v.ownerPassword);
  const [tenant] = await db
    .insert(tenants)
    .values({
      name: v.name,
      slug: v.slug,
      domain,
      plan: v.plan,
      settings: { features: planFeatureMap(v.plan) },
    })
    .returning();

  await db.insert(slaPolicies).values({
    tenantId: tenant.id,
    name: "Standard support",
    firstResponseMinutes: 60,
    resolutionMinutes: 1440,
    businessHoursOnly: true,
    isDefault: true,
  });
  await db.insert(tags).values([
    { tenantId: tenant.id, name: "billing", color: "#8A5A0A" },
    { tenantId: tenant.id, name: "technical", color: "#4C1D95" },
    { tenantId: tenant.id, name: "account", color: "#1D6B43" },
    { tenantId: tenant.id, name: "feedback", color: "#7C5BB8" },
  ]);

  const [owner] = await db
    .insert(users)
    .values({
      tenantId: tenant.id,
      name: v.ownerName,
      email: v.ownerEmail,
      passwordHash,
      role: "owner",
      emailVerified: now,
    })
    .returning({ id: users.id });
  await provisionTenantRbac(tenant.id, owner.id);

  const license = await createLicenseForTenant({
    tenantId: tenant.id,
    plan: v.plan,
    status,
    seats: v.seats ?? null,
    expiresAt,
    createdBy: actor.id,
    now,
  });

  await writeAudit({
    tenantId: tenant.id,
    actorId: null,
    actorName: `Platform · ${actor.name}`,
    action: "tenant.created",
    entityType: "tenant",
    entityId: tenant.id,
    details: {
      slug: v.slug,
      domain,
      plan: v.plan,
      licenseKey: license.licenseKey,
      ownerEmail: v.ownerEmail,
      provisionedBy: "platform_owner",
    },
  });
  await writePlatformAudit({
    actor,
    action: "platform.tenant.created",
    entityType: "tenant",
    entityId: tenant.id,
    details: {
      name: v.name,
      slug: v.slug,
      domain,
      plan: v.plan,
      ownerEmail: v.ownerEmail,
    },
  });

  const detail = await getPlatformTenant(tenant.id);
  if (!detail)
    throw new ServiceError(
      500,
      "Workspace was created but could not be loaded",
    );
  return detail;
}

export async function updateTenantLicense(
  actor: PlatformOwner,
  tenantId: string,
  body: unknown,
): Promise<PlatformTenantDetail> {
  if (!UUID_RE.test(tenantId))
    throw new ServiceError(404, "Workspace not found");
  const parsed = validateLicenseInput(body);
  if (!parsed.ok) throw new ServiceError(400, parsed.error);
  const v = parsed.value;

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");

  let license = await getTenantLicense(tenantId);
  if (!license) {
    license = await createLicenseForTenant({
      tenantId,
      plan: resolvePlan(tenant.plan),
      createdBy: actor.id,
    });
  }

  const currentPlan = resolvePlan(license.plan);
  const planChanged = v.plan !== undefined && v.plan !== currentPlan;
  const nextPlan = v.plan ?? currentPlan;
  let nextStatus: LicenseStatus =
    v.status ?? (license.status as LicenseStatus) ?? "active";
  let nextExpires: Date | null =
    v.expiresAt !== undefined
      ? v.expiresAt
        ? new Date(v.expiresAt)
        : null
      : license.expiresAt
        ? new Date(license.expiresAt)
        : null;
  let nextSeats: number | null =
    v.seats !== undefined ? v.seats : (license.seats ?? null);
  const nextNotes: string | null =
    v.notes !== undefined ? v.notes : (license.notes ?? null);

  // Moving a trial onto a paid plan auto-activates it and clears the trial
  // expiry / seat override unless the operator set them explicitly.
  if (
    planChanged &&
    v.status === undefined &&
    nextStatus === "trialing" &&
    !planFor(nextPlan).trialDays
  ) {
    nextStatus = "active";
    if (v.expiresAt === undefined) nextExpires = null;
  }
  if (planChanged && v.seats === undefined) nextSeats = null;

  const [updated] = await db
    .update(tenantLicenses)
    .set({
      plan: nextPlan,
      status: nextStatus,
      seats: nextSeats,
      expiresAt: nextExpires,
      notes: nextNotes,
      updatedAt: new Date(),
    })
    .where(eq(tenantLicenses.id, license.id))
    .returning();

  // Keep tenants.plan + tenants.settings.features consistent with the license plan.
  if (planChanged || nextPlan !== tenant.plan) {
    await syncTenantPlan(tenantId, nextPlan);
  }

  const changed: Record<string, { from: unknown; to: unknown }> = {};
  if (license.plan !== updated.plan)
    changed.plan = { from: license.plan, to: updated.plan };
  if (license.status !== updated.status)
    changed.status = { from: license.status, to: updated.status };
  if ((license.seats ?? null) !== (updated.seats ?? null))
    changed.seats = { from: license.seats ?? null, to: updated.seats ?? null };
  if (
    (license.expiresAt ? new Date(license.expiresAt).toISOString() : null) !==
    (updated.expiresAt ? new Date(updated.expiresAt).toISOString() : null)
  ) {
    changed.expiresAt = {
      from: license.expiresAt
        ? new Date(license.expiresAt).toISOString()
        : null,
      to: updated.expiresAt ? new Date(updated.expiresAt).toISOString() : null,
    };
  }
  if ((license.notes ?? null) !== (updated.notes ?? null))
    changed.notes = { from: license.notes ?? null, to: updated.notes ?? null };

  const nextState = licenseStatus(updated);
  if (Object.keys(changed).length) {
    await writeAudit({
      tenantId,
      actorId: null,
      actorName: `Platform · ${actor.name}`,
      action: "platform.license.updated",
      entityType: "tenant_license",
      entityId: updated.id,
      details: {
        changed,
        plan: updated.plan,
        status: nextState.status,
        blocked: nextState.blocked,
      },
    });
    await writePlatformAudit({
      actor,
      action: "platform.tenant.license_updated",
      entityType: "tenant",
      entityId: tenantId,
      details: {
        tenantName: tenant.name,
        changed,
        plan: updated.plan,
        status: nextState.status,
      },
    });
  }

  const detail = await getPlatformTenant(tenantId);
  if (!detail) throw new ServiceError(404, "Workspace not found");
  return detail;
}

/* -------------------------------------------------------------------------- */
/* Overview & activity                                                        */
/* -------------------------------------------------------------------------- */

export async function listPlatformAudit(
  limit = 50,
): Promise<PlatformAuditView[]> {
  const bounded = Math.min(Math.max(Math.floor(limit), 1), 200);
  const rows = await db
    .select()
    .from(platformAuditLogs)
    .orderBy(desc(platformAuditLogs.createdAt))
    .limit(bounded);
  return rows.map((r) => ({
    id: r.id,
    actorName: r.actorName ?? null,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId ?? null,
    details: (r.details ?? {}) as Record<string, unknown>,
    createdAt: new Date(r.createdAt).toISOString(),
  }));
}

export async function platformOverview(): Promise<PlatformOverview> {
  const [
    tenantRows,
    licenseRows,
    memberRows,
    ticketRows,
    recentAudit,
    billingOverview,
  ] = await Promise.all([
    db.select({ id: tenants.id, plan: tenants.plan }).from(tenants),
    db.select().from(tenantLicenses),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(
        and(eq(users.isActive, true), inArray(users.role, [...STAFF_ROLES])),
      ),
    db.select({ count: sql<number>`count(*)::int` }).from(tickets),
    listPlatformAudit(12),
    getPlatformBillingOverview(),
  ]);
  const licenseByTenant = new Map(licenseRows.map((l) => [l.tenantId, l]));
  const plans: Record<PlanKey, number> = {
    free: 0,
    starter: 0,
    pro: 0,
    enterprise: 0,
  };
  const summary = {
    total: tenantRows.length,
    active: 0,
    trialing: 0,
    blocked: 0,
  };

  for (const t of tenantRows) {
    const lic = licenseByTenant.get(t.id) ?? null;
    const plan = resolvePlan(lic?.plan ?? t.plan);
    plans[plan] += 1;
    const state = lic
      ? licenseStatus(lic)
      : licenseStatus({ status: "active", expiresAt: null });
    if (state.blocked) summary.blocked += 1;
    else if (state.status === "trialing") summary.trialing += 1;
    else summary.active += 1;
  }

  return {
    tenants: summary,
    plans,
    members: Number(memberRows[0]?.count ?? 0),
    tickets: Number(ticketRows[0]?.count ?? 0),
    billing: {
      mrrNgn: billingOverview.mrrNgn,
      arrNgn: billingOverview.arrNgn,
      subscriptions: billingOverview.subscriptions,
      invoices: billingOverview.invoices,
    },
    recentAudit,
  };
}
