/**
 * tenant licensing primitives shared by auth, portal, signup and
 * the platform console service.
 *
 * A workspace without a license row is treated as active/unlimited (back-compat
 * with pre-2l data and the rollback path). Suspended, cancelled or expired
 * licenses block staff sign-in/API access and public portal resolution.
 */
import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  tenantLicenses,
  tenants,
  users,
  type TenantLicense,
} from "@/lib/db/schema";
import {
  effectiveSeats,
  formatLicenseKey,
  licenseStatus,
  planFeatureMap,
  planFor,
  trialExpiryFor,
  type EffectiveLicenseState,
  type LicenseStatus,
  type PlanKey,
} from "@/lib/platform-engine";
import { ServiceError } from "./errors";

export function generateLicenseKey(): string {
  return formatLicenseKey(randomBytes(10).toString("hex"));
}

export async function getTenantLicense(
  tenantId: string,
): Promise<TenantLicense | null> {
  const [row] = await db
    .select()
    .from(tenantLicenses)
    .where(eq(tenantLicenses.tenantId, tenantId))
    .limit(1);
  return row ?? null;
}

/** Effective state for a license row (or the active back-compat default). */
export function stateForLicense(
  license: Pick<TenantLicense, "status" | "expiresAt"> | null | undefined,
  now: Date = new Date(),
): EffectiveLicenseState {
  if (!license)
    return {
      status: "active",
      blocked: false,
      label: "Active",
      expired: false,
    };
  return licenseStatus(license, now);
}

export async function getTenantLicenseState(
  tenantId: string,
  now: Date = new Date(),
): Promise<{ license: TenantLicense | null; state: EffectiveLicenseState }> {
  const license = await getTenantLicense(tenantId);
  return { license, state: stateForLicense(license, now) };
}

export async function isTenantBlocked(
  tenantId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const { state } = await getTenantLicenseState(tenantId, now);
  return state.blocked;
}

/** Insert a license row for a tenant (one per tenant). */
export async function createLicenseForTenant(params: {
  tenantId: string;
  plan?: PlanKey;
  status?: LicenseStatus;
  seats?: number | null;
  expiresAt?: Date | null;
  notes?: string | null;
  createdBy?: string | null;
  now?: Date;
}): Promise<TenantLicense> {
  const plan = params.plan ?? "free";
  const now = params.now ?? new Date();
  const defaultStatus: LicenseStatus = planFor(plan).trialDays
    ? "trialing"
    : "active";
  const status = params.status ?? defaultStatus;
  const expiresAt =
    params.expiresAt !== undefined
      ? params.expiresAt
      : status === "trialing" || plan === "free"
        ? trialExpiryFor(plan, now)
        : null;
  const [row] = await db
    .insert(tenantLicenses)
    .values({
      tenantId: params.tenantId,
      plan,
      status,
      seats: params.seats ?? null,
      licenseKey: generateLicenseKey(),
      expiresAt: expiresAt ?? null,
      notes: params.notes ?? null,
      createdBy: params.createdBy ?? null,
    })
    .returning();
  return row;
}

/** Auto-issue the trial license for a self-service signup workspace. */
export async function createTrialLicense(
  tenantId: string,
  createdBy?: string | null,
  now?: Date,
): Promise<TenantLicense> {
  return createLicenseForTenant({
    tenantId,
    plan: "free",
    status: "trialing",
    createdBy: createdBy ?? null,
    now,
  });
}

/** Return a copy of tenant settings whose module flags match the given plan. */
export function settingsWithPlanFeatures(
  settings: unknown,
  plan: string,
): Record<string, unknown> {
  const base =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? { ...(settings as Record<string, unknown>) }
      : {};
  const existing =
    base.features &&
    typeof base.features === "object" &&
    !Array.isArray(base.features)
      ? { ...(base.features as Record<string, unknown>) }
      : {};
  const map = planFeatureMap(plan);
  for (const [key, value] of Object.entries(map)) existing[key] = value;
  return { ...base, features: existing };
}

export async function countActiveStaff(tenantId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    );
  return Number(row?.count ?? 0);
}

/** Seat enforcement for member invitations. Throws 403 when the license is full. */
export async function assertSeatAvailable(tenantId: string): Promise<void> {
  const license = await getTenantLicense(tenantId);
  if (!license) return; // legacy / unlicensed workspace: unchanged behaviour
  const seats = effectiveSeats(license);
  const used = await countActiveStaff(tenantId);
  if (used >= seats) {
    throw new ServiceError(
      403,
      `Seat limit reached (${used} of ${seats} seats used on the ${planFor(license.plan).name} plan). Add seats or change the workspace plan.`,
      "seat_limit_reached",
    );
  }
}

/** Update tenants.plan + tenants.settings.features to match a plan. */
export async function syncTenantPlan(
  tenantId: string,
  plan: PlanKey,
): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  const nextSettings = settingsWithPlanFeatures(tenant.settings, plan);
  await db
    .update(tenants)
    .set({ plan, settings: nextSettings, updatedAt: new Date() })
    .where(eq(tenants.id, tenantId));
}
