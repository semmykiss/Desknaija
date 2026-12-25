/**
 * Phase 2l — pure platform console engine + owner session token tests.
 * No DB or network.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROOT_DOMAIN,
  LICENSE_STATUSES,
  PLANS,
  PLAN_KEYS,
  RESERVED_SLUGS,
  TENANT_FEATURE_FLAGS,
  effectiveSeats,
  formatLicenseKey,
  formatNaira,
  hostnameFromHeader,
  isLicenseStatus,
  isLocalOrIpHost,
  isPlanKey,
  licenseStatus,
  normalizeRootDomain,
  parseTenantHost,
  planFeatureMap,
  planFeatures,
  planFor,
  rootDomainFromEnv,
  slugify,
  tenantDomainForSlug,
  tenantPublicUrl,
  trialExpiryFor,
  validateLicenseInput,
  validateOwnerAccount,
  validateProvisionTenant,
  validateSlug,
} from "@/lib/platform-engine";
import {
  OWNER_SESSION_COOKIE,
  OWNER_SESSION_TTL_SECONDS,
  ownerSessionMaxAge,
  ownerSessionSecret,
  signOwnerSession,
  verifyOwnerSession,
} from "@/lib/platform-session";

const NOW = new Date("2026-06-01T12:00:00.000Z");

describe("plan catalogue & entitlements", () => {
  it("exposes every tenant module flag and keeps the console flag out of plans", () => {
    expect(TENANT_FEATURE_FLAGS).not.toContain("platformConsole");
    expect(TENANT_FEATURE_FLAGS).toContain("rbacV2");
    expect(TENANT_FEATURE_FLAGS).toContain("callCenter");
    expect(TENANT_FEATURE_FLAGS).toContain("workflowBuilder");
    expect(PLAN_KEYS).toEqual(["free", "starter", "pro", "enterprise"]);
    for (const key of PLAN_KEYS) {
      expect(PLANS[key].key).toBe(key);
      for (const f of PLANS[key].features) expect(TENANT_FEATURE_FLAGS).toContain(f);
    }
  });

  it("orders paid plans by increasing price and seats", () => {
    const paid = (["starter", "pro", "enterprise"] as const).map((k) => PLANS[k]);
    for (let i = 1; i < paid.length; i++) {
      expect(paid[i].priceNgnMonthly).toBeGreaterThan(paid[i - 1].priceNgnMonthly);
      expect(paid[i].seats).toBeGreaterThan(paid[i - 1].seats);
    }
    expect(PLANS.free.priceNgnMonthly).toBe(0);
    expect(PLANS.free.trialDays).toBeGreaterThan(0);
  });

  it("grants plan-specific modules", () => {
    const free = new Set(planFeatures("free"));
    for (const f of TENANT_FEATURE_FLAGS) expect(free.has(f)).toBe(true);

    const starter = new Set(planFeatures("starter"));
    expect(starter.has("liveChat")).toBe(true);
    expect(starter.has("workflowBuilder")).toBe(false);
    expect(starter.has("scim")).toBe(false);
    expect(starter.has("callCenter")).toBe(false);

    const pro = new Set(planFeatures("pro"));
    expect(pro.has("workflowBuilder")).toBe(true);
    expect(pro.has("scim")).toBe(true);
    expect(pro.has("whatsapp")).toBe(true);
    expect(pro.has("callCenter")).toBe(false);

    const enterprise = new Set(planFeatures("enterprise"));
    for (const f of TENANT_FEATURE_FLAGS) expect(enterprise.has(f)).toBe(true);
  });

  it("falls back to the free plan for unknown keys", () => {
    expect(planFor(null).key).toBe("free");
    expect(planFor("gold").key).toBe("free");
    expect(planFor("pro").key).toBe("pro");
    expect(isPlanKey("starter")).toBe(true);
    expect(isPlanKey("STARTER")).toBe(false);
    expect(isPlanKey(undefined)).toBe(false);
  });

  it("builds a complete boolean feature map for tenant settings", () => {
    const map = planFeatureMap("starter");
    for (const f of TENANT_FEATURE_FLAGS) {
      expect(Object.prototype.hasOwnProperty.call(map, f)).toBe(true);
    }
    expect(map.liveChat).toBe(true);
    expect(map.workflowBuilder).toBe(false);
    expect(map.platformConsole).toBeUndefined();
  });

  it("formats Naira with thousands separators", () => {
    expect(formatNaira(0)).toBe("\u20a60");
    expect(formatNaira(15000)).toBe("\u20a615,000");
    expect(formatNaira(150000)).toBe("\u20a6150,000");
    expect(formatNaira(1234567.6)).toBe("\u20a61,234,568");
  });
});

describe("slug & subdomain helpers", () => {
  it("slugifies workspace names", () => {
    expect(slugify("Acme Support")).toBe("acme-support");
    expect(slugify("  Naija & Co.  ")).toBe("naija-co");
    expect(slugify("???")).toBe("");
  });

  it("validates subdomains and rejects reserved names", () => {
    expect(validateSlug("acme")).toEqual({ ok: true, slug: "acme" });
    expect(validateSlug("  Acme-247 ")).toEqual({ ok: true, slug: "acme-247" });
    expect(validateSlug("ab")).toMatchObject({ ok: false });
    expect(validateSlug("a".repeat(41))).toMatchObject({ ok: false });
    expect(validateSlug("-acme")).toMatchObject({ ok: false });
    expect(validateSlug("acme-")).toMatchObject({ ok: false });
    expect(validateSlug("ac_me")).toMatchObject({ ok: false });
    expect(validateSlug("acme.support")).toMatchObject({ ok: false });
    expect(validateSlug(42)).toMatchObject({ ok: false });
    for (const reserved of ["admin", "owner", "www", "api", "app", "support", "billing", "desknaija"]) {
      expect(RESERVED_SLUGS.has(reserved)).toBe(true);
      expect(validateSlug(reserved)).toMatchObject({ ok: false });
    }
  });

  it("parses host headers robustly", () => {
    expect(hostnameFromHeader("Acme.DeskNaija.App:3000")).toBe("acme.desknaija.app");
    expect(hostnameFromHeader("acme.desknaija.app, proxy.local")).toBe("acme.desknaija.app");
    expect(hostnameFromHeader("https://acme.desknaija.app/dashboard")).toBe("acme.desknaija.app");
    expect(hostnameFromHeader("acme.desknaija.app.")).toBe("acme.desknaija.app");
    expect(hostnameFromHeader("[::1]:3000")).toBe("[::1]");
    expect(hostnameFromHeader("  ")).toBeNull();
    expect(hostnameFromHeader(null)).toBeNull();
  });

  it("normalizes root domains and ignores localhost/IPs", () => {
    expect(normalizeRootDomain("DeskNaija.App")).toBe("desknaija.app");
    expect(normalizeRootDomain("*.desknaija.app")).toBe("desknaija.app");
    expect(normalizeRootDomain("localhost")).toBe("");
    expect(normalizeRootDomain("127.0.0.1")).toBe("");
    expect(normalizeRootDomain("[::1]")).toBe("");
    expect(normalizeRootDomain("bad_domain")).toBe("");
    expect(normalizeRootDomain("a..b")).toBe("");
    expect(rootDomainFromEnv({})).toBe(DEFAULT_ROOT_DOMAIN);
    expect(rootDomainFromEnv({ PLATFORM_ROOT_DOMAIN: "DeskNaija.NG" })).toBe("desknaija.ng");
    expect(rootDomainFromEnv({ PLATFORM_ROOT_DOMAIN: "localhost" })).toBe(DEFAULT_ROOT_DOMAIN);
    expect(isLocalOrIpHost("localhost")).toBe(true);
    expect(isLocalOrIpHost("10.0.0.4")).toBe(true);
    expect(isLocalOrIpHost("acme.desknaija.ng")).toBe(false);
  });

  it("extracts the workspace subdomain only for <slug>.<root> hosts", () => {
    expect(parseTenantHost("acme.desknaija.ng", "desknaija.ng")).toBe("acme");
    expect(parseTenantHost("acme.desknaija.ng:3001", "desknaija.ng")).toBe("acme");
    expect(parseTenantHost("desknaija.ng", "desknaija.ng")).toBeNull();
    expect(parseTenantHost("deep.acme.desknaija.ng", "desknaija.ng")).toBeNull();
    expect(parseTenantHost("acme.otherdomain.ng", "desknaija.ng")).toBeNull();
    expect(parseTenantHost("localhost", "desknaija.ng")).toBeNull();
    expect(parseTenantHost("acme.localhost", "localhost")).toBeNull();
    expect(parseTenantHost("127.0.0.1", "desknaija.ng")).toBeNull();
    expect(parseTenantHost("ab.desknaija.ng", "desknaija.ng")).toBeNull();
    expect(parseTenantHost(null, "desknaija.ng")).toBeNull();
  });

  it("builds tenant domains and public URLs", () => {
    expect(tenantDomainForSlug("acme", "desknaija.ng")).toBe("acme.desknaija.ng");
    expect(tenantDomainForSlug("Acme", "DeskNaija.NG")).toBe("acme.desknaija.ng");
    expect(tenantDomainForSlug("admin", "desknaija.ng")).toBe("admin.desknaija.ng");
    expect(tenantDomainForSlug("acme", "localhost")).toBeNull();
    expect(tenantDomainForSlug("bad_slug", "desknaija.ng")).toBeNull();
    expect(tenantPublicUrl("acme", "desknaija.ng")).toBe("https://acme.desknaija.ng");
    expect(tenantPublicUrl("acme", "desknaija.localhost", "http")).toBe("http://acme.desknaija.localhost");
    expect(tenantPublicUrl("acme", "localhost")).toBeNull();
  });
});

describe("license status rules", () => {
  it("derives effective states and blocks", () => {
    expect(licenseStatus({ status: "active", expiresAt: null }, NOW)).toMatchObject({
      status: "active",
      blocked: false,
      expired: false,
    });
    expect(licenseStatus({ status: "trialing", expiresAt: "2026-06-02T00:00:00Z" }, NOW)).toMatchObject({
      status: "trialing",
      blocked: false,
    });
    expect(licenseStatus({ status: "suspended", expiresAt: null }, NOW)).toMatchObject({
      status: "suspended",
      blocked: true,
      label: "Suspended",
    });
    expect(licenseStatus({ status: "cancelled", expiresAt: null }, NOW)).toMatchObject({
      status: "cancelled",
      blocked: true,
    });
    // Suspension/cancellation win over expiry.
    expect(licenseStatus({ status: "suspended", expiresAt: "2020-01-01T00:00:00Z" }, NOW).status).toBe("suspended");
  });

  it("treats expiry at or before now as blocked, and tolerates bad dates", () => {
    expect(licenseStatus({ status: "active", expiresAt: NOW.toISOString() }, NOW)).toMatchObject({
      status: "expired",
      blocked: true,
      expired: true,
    });
    expect(licenseStatus({ status: "trialing", expiresAt: "2026-05-31T23:59:59Z" }, NOW).status).toBe("expired");
    expect(licenseStatus({ status: "active", expiresAt: "not-a-date" }, NOW)).toMatchObject({
      status: "active",
      blocked: false,
    });
    expect(licenseStatus({ status: "weird", expiresAt: null }, NOW).status).toBe("active");
    expect(LICENSE_STATUSES).toEqual(["active", "trialing", "suspended", "cancelled"]);
    expect(isLicenseStatus("suspended")).toBe(true);
    expect(isLicenseStatus("expired")).toBe(false);
  });

  it("computes effective seats with plan default fallback", () => {
    expect(effectiveSeats({ seats: null, plan: "pro" })).toBe(PLANS.pro.seats);
    expect(effectiveSeats({ seats: undefined, plan: "starter" })).toBe(PLANS.starter.seats);
    expect(effectiveSeats({ seats: 0, plan: "pro" })).toBe(PLANS.pro.seats);
    expect(effectiveSeats({ seats: 4, plan: "pro" })).toBe(4);
    expect(effectiveSeats({ seats: null, plan: "unknown" })).toBe(PLANS.free.seats);
  });

  it("computes trial expiry only for trial plans", () => {
    const expiry = trialExpiryFor("free", NOW);
    expect(expiry?.toISOString()).toBe("2026-06-15T12:00:00.000Z");
    expect(trialExpiryFor("pro", NOW)).toBeNull();
    expect(trialExpiryFor("enterprise", NOW)).toBeNull();
  });
});

describe("validateLicenseInput", () => {
  it("accepts valid partial updates", () => {
    const r = validateLicenseInput({ plan: "pro", status: "active", seats: 12, expiresAt: "2027-01-01T00:00:00Z", notes: " Annual " });
    expect(r).toEqual({
      ok: true,
      value: { plan: "pro", status: "active", seats: 12, expiresAt: "2027-01-01T00:00:00.000Z", notes: "Annual" },
    });
    expect(validateLicenseInput({ seats: "" })).toEqual({ ok: true, value: { seats: null } });
    expect(validateLicenseInput({ seats: null })).toEqual({ ok: true, value: { seats: null } });
    expect(validateLicenseInput({ expiresAt: null })).toEqual({ ok: true, value: { expiresAt: null } });
    expect(validateLicenseInput({ notes: "   " })).toEqual({ ok: true, value: { notes: null } });
    expect(validateLicenseInput({ status: "suspended" })).toEqual({ ok: true, value: { status: "suspended" } });
  });

  it("rejects invalid values", () => {
    expect(validateLicenseInput(null)).toMatchObject({ ok: false });
    expect(validateLicenseInput([])).toMatchObject({ ok: false });
    expect(validateLicenseInput({})).toMatchObject({ ok: false });
    expect(validateLicenseInput({ plan: "gold" })).toMatchObject({ ok: false });
    expect(validateLicenseInput({ status: "expired" })).toMatchObject({ ok: false });
    expect(validateLicenseInput({ seats: 0 })).toMatchObject({ ok: false });
    expect(validateLicenseInput({ seats: -3 })).toMatchObject({ ok: false });
    expect(validateLicenseInput({ seats: 1.5 })).toMatchObject({ ok: false });
    expect(validateLicenseInput({ seats: 100001 })).toMatchObject({ ok: false });
    expect(validateLicenseInput({ expiresAt: "nope" })).toMatchObject({ ok: false });
    expect(validateLicenseInput({ notes: "x".repeat(501) })).toMatchObject({ ok: false });
    expect(validateLicenseInput({ notes: 123 })).toMatchObject({ ok: false });
  });
});

describe("validateProvisionTenant & validateOwnerAccount", () => {
  const base = {
    name: " Acme Support ",
    slug: "Acme",
    plan: "pro",
    seats: 10,
    ownerName: " Ada Okafor ",
    ownerEmail: "Owner@Acme.NG ",
    ownerPassword: "supersecret1",
  };

  it("normalizes a valid provisioning payload", () => {
    expect(validateProvisionTenant(base)).toEqual({
      ok: true,
      value: {
        name: "Acme Support",
        slug: "acme",
        plan: "pro",
        seats: 10,
        expiresAt: undefined,
        ownerName: "Ada Okafor",
        ownerEmail: "owner@acme.ng",
        ownerPassword: "supersecret1",
      },
    });
    const defaults = validateProvisionTenant({ ...base, plan: undefined, seats: undefined });
    expect(defaults).toMatchObject({ ok: true, value: { plan: "free", seats: undefined, expiresAt: undefined } });
    const expiry = validateProvisionTenant({ ...base, seats: null, expiresAt: "2027-03-04T05:06:00Z" });
    expect(expiry).toMatchObject({ ok: true, value: { seats: null, expiresAt: "2027-03-04T05:06:00.000Z" } });
  });

  it("rejects bad provisioning payloads", () => {
    expect(validateProvisionTenant(null)).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, name: "A" })).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, slug: "admin" })).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, plan: "gold" })).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, seats: 0 })).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, seats: "lots" })).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, expiresAt: "soon" })).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, ownerName: " " })).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, ownerEmail: "not-an-email" })).toMatchObject({ ok: false });
    expect(validateProvisionTenant({ ...base, ownerPassword: "short" })).toMatchObject({ ok: false });
  });

  it("validates new owner accounts", () => {
    expect(validateOwnerAccount({ name: " Tunde ", email: "Tunde@DeskNaija.com", password: "password123" })).toEqual({
      ok: true,
      value: { name: "Tunde", email: "tunde@desknaija.com", password: "password123" },
    });
    expect(validateOwnerAccount({ name: "T", email: "tunde@desknaija.com", password: "password123" })).toMatchObject({ ok: false });
    expect(validateOwnerAccount({ name: "Tunde", email: "bad", password: "password123" })).toMatchObject({ ok: false });
    expect(validateOwnerAccount({ name: "Tunde", email: "tunde@desknaija.com", password: "short" })).toMatchObject({ ok: false });
    expect(validateOwnerAccount("nope")).toMatchObject({ ok: false });
  });

  it("formats readable license keys", () => {
    expect(formatLicenseKey("abcdef0123456789")).toBe("DN-ABCD-EF01-2345-6789");
    expect(formatLicenseKey("xyz")).toBe("DN-0000-0000-0000-0000");
  });
});

describe("owner session tokens", () => {
  const secret = "test-secret-value";
  const owner = { id: "11111111-1111-1111-1111-111111111111", email: "owner@desknaija.test" };
  const nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);

  it("signs and verifies a session", () => {
    const token = signOwnerSession(owner, secret, nowMs);
    const session = verifyOwnerSession(token, secret, nowMs + 1000);
    expect(session).toEqual({
      ownerId: owner.id,
      email: owner.email,
      exp: Math.floor(nowMs / 1000) + OWNER_SESSION_TTL_SECONDS,
    });
    expect(ownerSessionMaxAge(token, nowMs + 60_000)).toBe(OWNER_SESSION_TTL_SECONDS - 60);
    expect(OWNER_SESSION_COOKIE).toBe("desknaija_owner");
  });

  it("rejects tampered, expired, malformed and wrongly-signed tokens", () => {
    const token = signOwnerSession(owner, secret, nowMs);
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...owner, ownerId: "other" }), "utf8").toString("base64url");
    expect(verifyOwnerSession(`${forged}.${sig}`, secret, nowMs)).toBeNull();
    expect(verifyOwnerSession(`${payload}.${sig.slice(0, -2)}xx`, secret, nowMs)).toBeNull();
    expect(verifyOwnerSession(token, "other-secret", nowMs)).toBeNull();
    expect(verifyOwnerSession(token, secret, nowMs + OWNER_SESSION_TTL_SECONDS * 1000)).toBeNull();
    expect(verifyOwnerSession(null, secret, nowMs)).toBeNull();
    expect(verifyOwnerSession("", secret, nowMs)).toBeNull();
    expect(verifyOwnerSession("nodot", secret, nowMs)).toBeNull();
    expect(verifyOwnerSession(".sig", secret, nowMs)).toBeNull();
    expect(verifyOwnerSession("payload.", secret, nowMs)).toBeNull();
    const badJson = Buffer.from("not json", "utf8").toString("base64url");
    expect(verifyOwnerSession(`${badJson}.sig`, secret, nowMs)).toBeNull();
    expect(ownerSessionMaxAge("malformed", nowMs)).toBe(OWNER_SESSION_TTL_SECONDS);
  });

  it("derives the signing secret from env with safe fallbacks", () => {
    expect(ownerSessionSecret({ PLATFORM_SESSION_SECRET: "a", NEXTAUTH_SECRET: "b" })).toBe("a");
    expect(ownerSessionSecret({ NEXTAUTH_SECRET: "b" })).toBe("b");
    expect(ownerSessionSecret({})).toBeTruthy();
  });
});
