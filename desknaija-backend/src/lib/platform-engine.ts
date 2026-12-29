/**
 * pure helpers for the platform owner console.
 *
 * Everything here is side-effect free (no DB, no network, no framework), so
 * plan entitlements, subdomain/host parsing, license validation and expiry
 * rules are unit-testable and shared by the API, services and UI.
 */
import { FEATURE_FLAGS, type FeatureFlag } from "./features";

/* -------------------------------------------------------------------------- */
/* Plans & entitlements                                                       */
/* -------------------------------------------------------------------------- */

export type PlanKey = "free" | "starter" | "pro" | "enterprise";

export const PLAN_KEYS: PlanKey[] = ["free", "starter", "pro", "enterprise"];

/** Tenant-level module flags (the console flag is deployment-only). */
export const TENANT_FEATURE_FLAGS = (
  Object.keys(FEATURE_FLAGS) as FeatureFlag[]
).filter((f) => f !== "platformConsole");

const CORE_FEATURES: FeatureFlag[] = [
  "rbacV2",
  "slaMonitor",
  "customFields",
  "attachments",
  "ticketLinks",
  "emailInbound",
  "webhooks",
  "restApi",
  "liveChat",
  "chatRouting",
  "billing",
  "importExport",
];

const PRO_FEATURES: FeatureFlag[] = [
  ...CORE_FEATURES,
  "emailGraph",
  "whatsapp",
  "teams",
  "socialChannels",
  "sms",
  "scim",
  "workflowBuilder",
  "aiCopilot",
];

export type PlanDef = {
  key: PlanKey;
  name: string;
  tagline: string;
  /** Monthly price in Nigerian Naira (0 for the trial). */
  priceNgnMonthly: number;
  /** Default seat allowance; a license row may override it. */
  seats: number;
  /** Trial length in days; absent for paid plans. */
  trialDays?: number;
  features: FeatureFlag[];
};

export const PLANS: Record<PlanKey, PlanDef> = {
  free: {
    key: "free",
    name: "Trial",
    tagline:
      "Full-access evaluation for new workspaces - every module on for the trial window.",
    priceNgnMonthly: 0,
    seats: 10,
    trialDays: 14,
    features: [...TENANT_FEATURE_FLAGS],
  },
  starter: {
    key: "starter",
    name: "Starter",
    tagline:
      "Core ticketing, live chat, portal, webhooks and the REST API for small teams.",
    priceNgnMonthly: 15000,
    seats: 5,
    features: [...CORE_FEATURES],
  },
  pro: {
    key: "pro",
    name: "Pro",
    tagline:
      "Adds workflow builder, SCIM, WhatsApp, Teams, social channels and Microsoft Graph email.",
    priceNgnMonthly: 45000,
    seats: 25,
    features: [...PRO_FEATURES],
  },
  enterprise: {
    key: "enterprise",
    name: "Enterprise",
    tagline:
      "Every module including the full call center with numbers, IVR and recording.",
    priceNgnMonthly: 150000,
    seats: 100,
    features: [...TENANT_FEATURE_FLAGS],
  },
};

export const PLAN_LIST: PlanDef[] = PLAN_KEYS.map((k) => PLANS[k]);

export function isPlanKey(value: unknown): value is PlanKey {
  return typeof value === "string" && (PLAN_KEYS as string[]).includes(value);
}

export function planFor(key: string | null | undefined): PlanDef {
  return PLANS[isPlanKey(key) ? key : "free"];
}

export function planFeatures(plan: string | null | undefined): FeatureFlag[] {
  return [...planFor(plan).features];
}

/** Feature flag map written into tenants.settings.features when a plan is applied. */
export function planFeatureMap(
  plan: string | null | undefined,
): Record<string, boolean> {
  const enabled = new Set<string>(planFeatures(plan));
  const map: Record<string, boolean> = {};
  for (const flag of TENANT_FEATURE_FLAGS) map[flag] = enabled.has(flag);
  return map;
}

export function formatNaira(amount: number): string {
  return `\u20a6${Math.max(0, Math.round(amount))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

/* -------------------------------------------------------------------------- */
/* Subdomains & host parsing                                                  */
/* -------------------------------------------------------------------------- */

export const DEFAULT_ROOT_DOMAIN = "desknaija.localhost";
export const SLUG_MIN = 3;
export const SLUG_MAX = 40;

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** Subdomains that can never be assigned to a workspace. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "www",
  "app",
  "admin",
  "owner",
  "api",
  "auth",
  "login",
  "logout",
  "signup",
  "register",
  "dashboard",
  "portal",
  "support",
  "help",
  "status",
  "docs",
  "blog",
  "mail",
  "smtp",
  "imap",
  "pop",
  "ftp",
  "cdn",
  "static",
  "assets",
  "media",
  "img",
  "images",
  "billing",
  "pay",
  "payments",
  "checkout",
  "account",
  "accounts",
  "my",
  "demo",
  "test",
  "dev",
  "staging",
  "prod",
  "internal",
  "localhost",
  "desknaija",
  "system",
  "root",
  "security",
  "legal",
  "privacy",
  "terms",
  "about",
  "pricing",
  "contact",
  "sales",
  "partner",
  "partners",
  "webhook",
  "webhooks",
  "ws",
  "realtime",
  "socket",
  "sso",
  "id",
  "identity",
  "telemetry",
  "monitor",
  "metrics",
]);

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
}

export type SlugValidation =
  { ok: true; slug: string } | { ok: false; error: string };

export function validateSlug(raw: unknown): SlugValidation {
  if (typeof raw !== "string")
    return { ok: false, error: "Subdomain is required" };
  const slug = raw.trim().toLowerCase();
  if (slug.length < SLUG_MIN)
    return {
      ok: false,
      error: `Subdomain must be at least ${SLUG_MIN} characters`,
    };
  if (slug.length > SLUG_MAX)
    return {
      ok: false,
      error: `Subdomain must be at most ${SLUG_MAX} characters`,
    };
  if (!SLUG_RE.test(slug)) {
    return {
      ok: false,
      error:
        "Use lowercase letters, numbers and single hyphens (no leading or trailing hyphen)",
    };
  }
  if (RESERVED_SLUGS.has(slug))
    return {
      ok: false,
      error: `"${slug}" is reserved - choose another subdomain`,
    };
  return { ok: true, slug };
}

/** Lowercase hostname from a raw Host / X-Forwarded-Host header (port, scheme, path stripped). */
export function hostnameFromHeader(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const first = raw.split(",")[0]?.trim() ?? "";
  if (!first) return null;
  let value = first.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  value = value.split("/")[0] ?? "";
  if (!value) return null;
  // IPv6 literals: keep bracketed host, drop port after "]".
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    if (end < 0) return null;
    return value.slice(0, end + 1).toLowerCase();
  }
  value = value.split(":")[0] ?? "";
  const host = value.toLowerCase().replace(/\.$/, "");
  return host || null;
}

export function normalizeRootDomain(raw: string | null | undefined): string {
  const host = hostnameFromHeader(raw);
  if (!host) return "";
  const withoutWildcard = host.replace(/^\*\./, "");
  if (
    withoutWildcard === "localhost" ||
    IPV4_RE.test(withoutWildcard) ||
    withoutWildcard.startsWith("[")
  )
    return "";
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(withoutWildcard)) return "";
  if (withoutWildcard.includes("..")) return "";
  return withoutWildcard;
}

export function rootDomainFromEnv(
  env: Record<string, string | undefined> = process.env,
): string {
  return normalizeRootDomain(env.PLATFORM_ROOT_DOMAIN) || DEFAULT_ROOT_DOMAIN;
}

export function tenantDomainForSlug(
  slug: string,
  rootDomain: string,
): string | null {
  const s = slug.trim().toLowerCase();
  const root = normalizeRootDomain(rootDomain);
  if (!root || !SLUG_RE.test(s)) return null;
  return `${s}.${root}`;
}

export function isLocalOrIpHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    IPV4_RE.test(hostname) ||
    hostname.startsWith("[")
  );
}

/**
 * Extract the tenant subdomain label when `hostHeader` is `<slug>.<rootDomain>`.
 * Returns null for the bare root domain, other hosts, localhost/IPs and
 * multi-label subdomains.
 */
export function parseTenantHost(
  hostHeader: string | null | undefined,
  rootDomain: string,
): string | null {
  const hostname = hostnameFromHeader(hostHeader);
  if (!hostname || isLocalOrIpHost(hostname)) return null;
  const root = normalizeRootDomain(rootDomain);
  if (!root) return null;
  const suffix = `.${root}`;
  if (!hostname.endsWith(suffix)) return null;
  const label = hostname.slice(0, -suffix.length);
  if (!label || label.includes(".")) return null;
  if (label.length < SLUG_MIN || label.length > SLUG_MAX) return null;
  if (!SLUG_RE.test(label)) return null;
  return label;
}

/** The public workspace URL for a slug on the root domain (for the console UI). */
export function tenantPublicUrl(
  slug: string,
  rootDomain: string,
  protocol = "https",
): string | null {
  const host = tenantDomainForSlug(slug, rootDomain);
  return host ? `${protocol}://${host}` : null;
}

/* -------------------------------------------------------------------------- */
/* Licensing                                                                  */
/* -------------------------------------------------------------------------- */

export const LICENSE_STATUSES = [
  "active",
  "trialing",
  "suspended",
  "cancelled",
] as const;
export type LicenseStatus = (typeof LICENSE_STATUSES)[number];

export function isLicenseStatus(value: unknown): value is LicenseStatus {
  return (
    typeof value === "string" &&
    (LICENSE_STATUSES as readonly string[]).includes(value)
  );
}

export const LICENSE_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  trialing: "Trialing",
  suspended: "Suspended",
  cancelled: "Cancelled",
  expired: "Expired",
};

export type EffectiveLicenseStatus =
  "active" | "trialing" | "suspended" | "cancelled" | "expired";

export type EffectiveLicenseState = {
  status: EffectiveLicenseStatus;
  /** Derived state: expired is folded into the returned `status`. */
  blocked: boolean;
  label: string;
  expired: boolean;
};

/** Derive the effective license state (suspension/cancellation win over expiry). */
export function licenseStatus(
  license: { status: string; expiresAt?: string | Date | null },
  now: Date = new Date(),
): EffectiveLicenseState {
  const raw = license.status;
  const base: EffectiveLicenseStatus =
    raw === "suspended"
      ? "suspended"
      : raw === "cancelled"
        ? "cancelled"
        : raw === "trialing"
          ? "trialing"
          : "active";
  if (base === "suspended" || base === "cancelled") {
    return {
      status: base,
      blocked: true,
      label: LICENSE_STATUS_LABELS[base],
      expired: false,
    };
  }
  const expiry = license.expiresAt ? new Date(license.expiresAt) : null;
  if (
    expiry &&
    !Number.isNaN(expiry.getTime()) &&
    expiry.getTime() <= now.getTime()
  ) {
    return {
      status: "expired",
      blocked: true,
      label: LICENSE_STATUS_LABELS.expired,
      expired: true,
    };
  }
  return {
    status: base,
    blocked: false,
    label: LICENSE_STATUS_LABELS[base],
    expired: false,
  };
}

export function effectiveSeats(license: {
  seats?: number | null;
  plan: string;
}): number {
  if (typeof license.seats === "number" && license.seats > 0)
    return license.seats;
  return planFor(license.plan).seats;
}

/** Trial expiry for a plan (null for paid plans). */
export function trialExpiryFor(
  plan: string,
  now: Date = new Date(),
): Date | null {
  const days = planFor(plan).trialDays;
  if (!days) return null;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

export type LicensePatch = {
  plan?: PlanKey;
  status?: LicenseStatus;
  seats?: number | null;
  expiresAt?: string | null;
  notes?: string | null;
};

export type Validation<T> =
  { ok: true; value: T } | { ok: false; error: string };

/** Validate a partial license update (plan/status/seats/expiry/notes). */
export function validateLicenseInput(raw: unknown): Validation<LicensePatch> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid input" };
  }
  const input = raw as Record<string, unknown>;
  const out: LicensePatch = {};
  let seen = 0;

  if (input.plan !== undefined) {
    if (!isPlanKey(input.plan))
      return {
        ok: false,
        error: "Plan must be free, starter, pro or enterprise",
      };
    out.plan = input.plan;
    seen++;
  }
  if (input.status !== undefined) {
    if (!isLicenseStatus(input.status)) {
      return {
        ok: false,
        error: "Status must be active, trialing, suspended or cancelled",
      };
    }
    out.status = input.status;
    seen++;
  }
  if (input.seats !== undefined) {
    if (input.seats === null || input.seats === "") {
      out.seats = null;
    } else {
      const n =
        typeof input.seats === "number" ? input.seats : Number(input.seats);
      if (!Number.isInteger(n) || n < 1 || n > 100000) {
        return {
          ok: false,
          error:
            "Seats must be a whole number between 1 and 100000, or empty for the plan default",
        };
      }
      out.seats = n;
    }
    seen++;
  }
  if (input.expiresAt !== undefined) {
    if (input.expiresAt === null || input.expiresAt === "") {
      out.expiresAt = null;
    } else if (
      typeof input.expiresAt !== "string" &&
      !(input.expiresAt instanceof Date)
    ) {
      return { ok: false, error: "Expiry must be a valid date" };
    } else {
      const d = new Date(input.expiresAt);
      if (Number.isNaN(d.getTime()))
        return { ok: false, error: "Expiry must be a valid date" };
      out.expiresAt = d.toISOString();
    }
    seen++;
  }
  if (input.notes !== undefined) {
    if (input.notes === null) {
      out.notes = null;
    } else if (typeof input.notes !== "string") {
      return { ok: false, error: "Notes must be text" };
    } else {
      const notes = input.notes.trim();
      if (notes.length > 500)
        return { ok: false, error: "Notes must be at most 500 characters" };
      out.notes = notes || null;
    }
    seen++;
  }
  if (!seen) return { ok: false, error: "No license fields supplied" };
  return { ok: true, value: out };
}

/* -------------------------------------------------------------------------- */
/* Provisioning & owners                                                      */
/* -------------------------------------------------------------------------- */

export type ProvisionTenantInput = {
  name: string;
  slug: string;
  plan: PlanKey;
  seats?: number | null;
  expiresAt?: string | null;
  ownerName: string;
  ownerEmail: string;
  ownerPassword: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateProvisionTenant(
  raw: unknown,
): Validation<ProvisionTenantInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid input" };
  }
  const input = raw as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 200)
    return { ok: false, error: "Workspace name must be 2-200 characters" };

  const slugResult = validateSlug(input.slug);
  if (!slugResult.ok) return { ok: false, error: slugResult.error };

  const plan = input.plan === undefined ? "free" : input.plan;
  if (!isPlanKey(plan))
    return {
      ok: false,
      error: "Plan must be free, starter, pro or enterprise",
    };

  let seats: number | null | undefined;
  if (input.seats !== undefined) {
    if (input.seats === null || input.seats === "") seats = null;
    else {
      const n =
        typeof input.seats === "number" ? input.seats : Number(input.seats);
      if (!Number.isInteger(n) || n < 1 || n > 100000) {
        return {
          ok: false,
          error: "Seats must be a whole number between 1 and 100000",
        };
      }
      seats = n;
    }
  }

  let expiresAt: string | null | undefined;
  if (input.expiresAt !== undefined) {
    if (input.expiresAt === null || input.expiresAt === "") expiresAt = null;
    else {
      const d = new Date(input.expiresAt as string | Date);
      if (Number.isNaN(d.getTime()))
        return { ok: false, error: "Expiry must be a valid date" };
      expiresAt = d.toISOString();
    }
  }

  const ownerName =
    typeof input.ownerName === "string" ? input.ownerName.trim() : "";
  if (ownerName.length < 2 || ownerName.length > 200) {
    return { ok: false, error: "Owner name must be 2-200 characters" };
  }
  const ownerEmail =
    typeof input.ownerEmail === "string"
      ? input.ownerEmail.trim().toLowerCase()
      : "";
  if (!EMAIL_RE.test(ownerEmail) || ownerEmail.length > 320) {
    return { ok: false, error: "Enter a valid owner email address" };
  }
  const ownerPassword =
    typeof input.ownerPassword === "string" ? input.ownerPassword : "";
  if (ownerPassword.length < 8 || ownerPassword.length > 200) {
    return { ok: false, error: "Owner password must be 8-200 characters" };
  }

  return {
    ok: true,
    value: {
      name,
      slug: slugResult.slug,
      plan,
      seats,
      expiresAt,
      ownerName,
      ownerEmail,
      ownerPassword,
    },
  };
}

export type OwnerAccountInput = {
  name: string;
  email: string;
  password: string;
};

export function validateOwnerAccount(
  raw: unknown,
): Validation<OwnerAccountInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid input" };
  }
  const input = raw as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 200)
    return { ok: false, error: "Name must be 2-200 characters" };
  const email =
    typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 320)
    return { ok: false, error: "Enter a valid email address" };
  const password = typeof input.password === "string" ? input.password : "";
  if (password.length < 8 || password.length > 200)
    return { ok: false, error: "Password must be 8-200 characters" };
  return { ok: true, value: { name, email, password } };
}

/** Build a readable license key from random hex (`DN-XXXX-XXXX-XXXX-XXXX`). */
export function formatLicenseKey(randomHex: string): string {
  const clean = randomHex
    .replace(/[^a-fA-F0-9]/g, "")
    .toUpperCase()
    .padEnd(16, "0")
    .slice(0, 16);
  const groups = clean.match(/.{1,4}/g) ?? [clean];
  return `DN-${groups.join("-")}`;
}
