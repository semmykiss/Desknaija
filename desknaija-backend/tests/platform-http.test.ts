/**
 * Phase 2l — platform owner console (live server, opt-in).
 *
 * Run with a dev server + seeded database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/platform-http.test.ts
 *
 * Covers owner-only isolation from tenant sessions, workspace provisioning
 * with subdomains, plan/license transitions (plan sync, seat caps, suspend,
 * cancel, expiry), host-tenant sign-in enforcement, owner management and the
 * dual audit trail. Requires `FEATURE_PLATFORM_CONSOLE=1` in the server env.
 */
import http from "node:http";
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

const DEMO_EMAIL = "owner@desknaija.demo";
const DEMO_PASSWORD = "password123";

function cookieHeaderOf(jar: Map<string, string>) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function storeCookies(jar: Map<string, string>, res: Response) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(";");
    const i = pair.indexOf("=");
    if (i > -1) jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
}

async function loginWithHeaders(emailAddr: string, password: string, headers: Record<string, string> = {}) {
  const jar = new Map<string, string>();
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`, { headers });
  storeCookies(jar, csrfRes);
  const csrf = await csrfRes.json();
  const form = new URLSearchParams({ csrfToken: csrf.csrfToken, email: emailAddr, password });
  const cb = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    headers: {
      ...headers,
      "content-type": "application/x-www-form-urlencoded",
      cookie: cookieHeaderOf(jar),
    },
    body: form,
    redirect: "manual",
  });
  storeCookies(jar, cb);
  const sessRes = await fetch(`${BASE}/api/auth/session`, {
    headers: { cookie: cookieHeaderOf(jar), ...headers },
  });
  const sess = await sessRes.json();
  return { ok: Boolean(sess?.user?.email), session: sess, jar, cookie: cookieHeaderOf(jar) };
}

/** Raw HTTP request so we can control the `Host` header exactly (fetch/undici may normalise it). */
function rawHttp(
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ status: number; body: string; setCookies: string[] }> {
  const u = new URL(BASE);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: u.hostname, port: u.port || 80, path, method: opts.method ?? "GET", headers: opts.headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            setCookies: Array.isArray(res.headers["set-cookie"]) ? res.headers["set-cookie"] : [],
          })
        );
      }
    );
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/** Sign in using only the Host header (no x-forwarded-host), the direct-host path. */
async function loginViaHostHeader(emailAddr: string, password: string, host: string) {
  const jar = new Map<string, string>();
  const keep = (cookies: string[]) => {
    for (const c of cookies) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      if (i > -1) jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
  };
  const csrfRes = await rawHttp("/api/auth/csrf", { headers: { host } });
  keep(csrfRes.setCookies);
  const csrf = JSON.parse(csrfRes.body || "{}");
  const body = new URLSearchParams({ csrfToken: csrf.csrfToken, email: emailAddr, password }).toString();
  const cb = await rawHttp("/api/auth/callback/credentials", {
    method: "POST",
    headers: {
      host,
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
      cookie: cookieHeaderOf(jar),
    },
    body,
  });
  keep(cb.setCookies);
  const sess = await rawHttp("/api/auth/session", { headers: { host, cookie: cookieHeaderOf(jar) } });
  let user: unknown = null;
  try {
    user = JSON.parse(sess.body || "{}")?.user ?? null;
  } catch {
    user = null;
  }
  return { ok: Boolean(user), status: cb.status };
}

async function fetchPage(path: string, cookie: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie, ...headers }, redirect: "manual" });
  const text = await res.text();
  return { status: res.status, location: res.headers.get("location"), text };
}

run("Phase 2l platform owner console (live server)", () => {
  const S: Record<string, any> = {};
  const rootDomain = process.env.PLATFORM_ROOT_DOMAIN || "desknaija.localhost";
  const slugA = `acme${suffix}`;
  const slugB = `beta${suffix}`;
  const ownerAEmail = email("acme-owner");
  const ownerBEmail = email("beta-owner");

  beforeAll(async () => {
    // Ensure the seeded demo owner exists and is active (in case an earlier
    // interrupted run left it deactivated).
    const bootstrap = new Client("bootstrap");
    const login = await bootstrap.post("/api/platform/auth/login", { email: DEMO_EMAIL, password: DEMO_PASSWORD });
    expect(login.status).toBe(200);
    const owners = await bootstrap.get("/api/platform/owners");
    const demoOwner = owners.body.owners.find((o: any) => o.email === DEMO_EMAIL);
    if (demoOwner && !demoOwner.isActive) {
      await bootstrap.patch(`/api/platform/owners/${demoOwner.id}`, { isActive: true });
    }

    S.owner = new Client("platform-owner");
    const res = await S.owner.post("/api/platform/auth/login", { email: DEMO_EMAIL, password: DEMO_PASSWORD });
    expect(res.status).toBe(200);
    S.ownerId = res.body.owner.id;

    S.tenantUser = new Client("demo-tenant-user");
    await S.tenantUser.login("admin@desknaija.demo", "password123");
  });

  it("keeps the console isolated from anonymous and tenant sessions", async () => {
    const anon = new Client("anon");

    expect((await anon.get("/api/platform/overview")).status).toBe(401);
    expect((await anon.get("/api/platform/tenants")).status).toBe(401);
    expect((await anon.get("/api/platform/owners")).status).toBe(401);
    expect((await anon.get("/api/platform/audit")).status).toBe(401);
    expect((await anon.post("/api/platform/tenants", { name: "Nope" })).status).toBe(401);
    expect((await anon.post("/api/platform/owners", { name: "Nope" })).status).toBe(401);

    // Workspace sessions do not unlock platform routes.
    expect((await S.tenantUser.get("/api/platform/overview")).status).toBe(401);
    expect((await S.tenantUser.get("/api/platform/tenants")).status).toBe(401);
    expect((await S.tenantUser.get("/api/platform/auth/me")).status).toBe(401);

    // Owner login rejects bad credentials.
    expect((await anon.post("/api/platform/auth/login", { email: DEMO_EMAIL, password: "wrong-password" })).status).toBe(401);
    expect((await anon.post("/api/platform/auth/login", { email: "nobody@example.test", password: DEMO_PASSWORD })).status).toBe(401);
    expect((await anon.post("/api/platform/auth/login", { email: DEMO_EMAIL })).status).toBe(400);

    // Console pages: anonymous and tenant users are bounced to owner login.
    const anonOwner = await fetchPage("/owner", "");
    expect(anonOwner.status).toBe(307);
    expect(anonOwner.location).toContain("/owner/login");
    const anonLogin = await fetchPage("/owner/login", "");
    expect(anonLogin.status).toBe(200);
    expect(anonLogin.text).toContain("Operator sign-in");

    const tenantCookie = cookieHeaderOf(S.tenantUser.cookies);
    const tenantOwnerPage = await fetchPage("/owner/tenants", tenantCookie);
    expect(tenantOwnerPage.status).toBe(307);
    expect(tenantOwnerPage.location).toContain("/owner/login");

    // Owners cannot enter tenant dashboards or tenant APIs.
    const me = await S.owner.get("/api/platform/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.owner.email).toBe(DEMO_EMAIL);
    const ownerCookie = cookieHeaderOf(S.owner.cookies);
    const dash = await fetchPage("/dashboard", ownerCookie);
    expect(dash.status).toBe(307);
    // NextAuth middleware bounces unauthenticated visitors (owner cookie is not a NextAuth session).
    expect(dash.location).toMatch(/\/api\/auth\/signin|\/login/);
    expect((await S.owner.get("/api/settings")).status).toBe(401);
    expect((await S.owner.get("/api/tickets")).status).toBe(401);

    // Owner credentials are not tenant credentials.
    const crossLogin = await loginWithHeaders(DEMO_EMAIL, DEMO_PASSWORD);
    expect(crossLogin.ok).toBe(false);

    // Owner pages render for signed-in owners.
    for (const [path, marker] of [
      ["/owner", "Command center"],
      ["/owner/tenants", "Provision workspace"],
      ["/owner/owners", "Platform owners"],
      ["/owner/activity", "Operator activity"],
    ] as const) {
      const page = await fetchPage(path, ownerCookie);
      expect(page.status, path).toBe(200);
      expect(page.text, path).toContain(marker);
    }
    // Visiting owner login while signed in redirects to the console.
    const ownerLoginPage = await fetchPage("/owner/login", ownerCookie);
    expect(ownerLoginPage.status).toBe(307);
    expect(ownerLoginPage.location).toBe("/owner");
  });

  it("provisions a workspace with subdomain, owner, RBAC, SLA and license", async () => {
    const res = await S.owner.post("/api/platform/tenants", {
      name: `Acme Support ${suffix}`,
      slug: slugA,
      plan: "pro",
      seats: 4,
      ownerName: "Acme Owner",
      ownerEmail: ownerAEmail,
      ownerPassword: PASSWORD,
    });
    expect(res.status).toBe(201);
    const tenant = res.body.tenant;
    S.tenantA = tenant;
    S.tenantAId = tenant.id;

    expect(tenant.slug).toBe(slugA);
    expect(tenant.domain).toBe(`${slugA}.${rootDomain}`);
    expect(tenant.subdomain).toBe(`${slugA}.${rootDomain}`);
    expect(tenant.plan).toBe("pro");
    expect(tenant.license).toMatchObject({
      plan: "pro",
      planName: "Pro",
      status: "active",
      effectiveStatus: "active",
      blocked: false,
      seats: 4,
      effectiveSeats: 4,
    });
    expect(tenant.license.licenseKey).toMatch(/^DN-/);
    expect(tenant.staffCount).toBe(1);
    expect(tenant.staff).toHaveLength(1);
    expect(tenant.staff[0]).toMatchObject({ email: ownerAEmail, role: "owner", isActive: true });

    // Slug and owner email collisions are refused.
    const dupSlug = await S.owner.post("/api/platform/tenants", {
      name: "Acme Copy",
      slug: slugA.toUpperCase(),
      plan: "starter",
      ownerName: "Other Owner",
      ownerEmail: email("other-owner"),
      ownerPassword: PASSWORD,
    });
    expect(dupSlug.status).toBe(409);
    const dupEmail = await S.owner.post("/api/platform/tenants", {
      name: "Acme Copy Two",
      slug: `copy${suffix}`,
      plan: "starter",
      ownerName: "Same Owner",
      ownerEmail: ownerAEmail,
      ownerPassword: PASSWORD,
    });
    expect(dupEmail.status).toBe(409);

    // Validation errors.
    expect(
      (
        await S.owner.post("/api/platform/tenants", {
          name: "Reserved",
          slug: "admin",
          plan: "pro",
          ownerName: "Reserved Owner",
          ownerEmail: email("reserved"),
          ownerPassword: PASSWORD,
        })
      ).status
    ).toBe(400);
    expect(
      (
        await S.owner.post("/api/platform/tenants", {
          name: "Bad Plan",
          slug: `badplan${suffix}`,
          plan: "platinum",
          ownerName: "Bad Plan",
          ownerEmail: email("badplan"),
          ownerPassword: PASSWORD,
        })
      ).status
    ).toBe(400);
    expect(
      (
        await S.owner.post("/api/platform/tenants", {
          name: "Bad Email",
          slug: `bademail${suffix}`,
          plan: "pro",
          ownerName: "Bad Email",
          ownerEmail: "not-an-email",
          ownerPassword: PASSWORD,
        })
      ).status
    ).toBe(400);

    // The provisioned owner can sign in and sees plan-synced modules + RBAC.
    const ownerClient = new Client("acme-owner");
    await ownerClient.login(ownerAEmail, PASSWORD);
    S.tenantAOwner = ownerClient;
    const settings = await ownerClient.get("/api/settings");
    expect(settings.status).toBe(200);
    expect(settings.body.plan).toBe("pro");
    expect(settings.body.settings.features.liveChat).toBe(true);
    expect(settings.body.settings.features.workflowBuilder).toBe(true);
    expect(settings.body.settings.features.scim).toBe(true);
    expect(settings.body.settings.features.callCenter).toBe(false);

    const roles = await ownerClient.get("/api/org/roles");
    expect(roles.status).toBe(200);
    expect(roles.body.roles.some((r: any) => r.key === "tenant_admin")).toBe(true);

    // Detail + list endpoints reflect the new workspace (and filters work).
    const detail = await S.owner.get(`/api/platform/tenants/${tenant.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.tenant.name).toBe(`Acme Support ${suffix}`);
    const found = await S.owner.get(`/api/platform/tenants?search=${slugA}`);
    expect(found.body.tenants).toHaveLength(1);
    expect(found.body.tenants[0].id).toBe(tenant.id);
    const byPlan = await S.owner.get("/api/platform/tenants?plan=pro");
    expect(byPlan.body.tenants.some((t: any) => t.id === tenant.id)).toBe(true);
    const badDetail = await S.owner.get("/api/platform/tenants/not-a-uuid");
    expect(badDetail.status).toBe(404);

    // Overview counts the workspace.
    const overview = await S.owner.get("/api/platform/overview");
    expect(overview.status).toBe(200);
    expect(overview.body.tenants.total).toBeGreaterThanOrEqual(2);
    expect(overview.body.plans.pro).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(overview.body.recentAudit)).toBe(true);
  });

  it("manages licenses: plan sync, seat caps, suspension, cancellation and expiry", async () => {
    const id = S.tenantAId;
    const ao = S.tenantAOwner as Client;

    // Plan downgrade syncs features and clears the seat override.
    const downgrade = await S.owner.patch(`/api/platform/tenants/${id}`, { plan: "starter" });
    expect(downgrade.status).toBe(200);
    expect(downgrade.body.tenant.plan).toBe("starter");
    expect(downgrade.body.tenant.license.plan).toBe("starter");
    expect(downgrade.body.tenant.license.seats).toBeNull();
    expect(downgrade.body.tenant.license.effectiveSeats).toBe(5);
    const afterDowngrade = await ao.get("/api/settings");
    expect(afterDowngrade.body.plan).toBe("starter");
    expect(afterDowngrade.body.settings.features.workflowBuilder).toBe(false);
    expect(afterDowngrade.body.settings.features.scim).toBe(false);
    expect(afterDowngrade.body.settings.features.liveChat).toBe(true);

    // Seat cap: 1 seat with 1 active staff blocks new invites.
    const oneSeat = await S.owner.patch(`/api/platform/tenants/${id}`, { seats: 1 });
    expect(oneSeat.status).toBe(200);
    expect(oneSeat.body.tenant.license.effectiveSeats).toBe(1);
    const blockedInvite = await ao.post("/api/agents/invite", {
      name: "Seat Blocked",
      email: email("seat-blocked"),
      roleKey: "agent",
      scopeType: "department",
    });
    expect(blockedInvite.status).toBe(403);
    expect(String(blockedInvite.body.error)).toMatch(/seat limit/i);

    // Raising the seat allowance lets the invite through.
    const moreSeats = await S.owner.patch(`/api/platform/tenants/${id}`, { seats: 5 });
    expect(moreSeats.status).toBe(200);
    const allowedInvite = await ao.post("/api/agents/invite", {
      name: "Seat Allowed",
      email: email("seat-allowed"),
      roleKey: "agent",
      scopeType: "department",
    });
    expect(allowedInvite.status).toBe(201);

    // Upgrade to enterprise syncs the full module set (seat override resets).
    const upgrade = await S.owner.patch(`/api/platform/tenants/${id}`, { plan: "enterprise" });
    expect(upgrade.status).toBe(200);
    expect(upgrade.body.tenant.license.plan).toBe("enterprise");
    expect(upgrade.body.tenant.license.seats).toBeNull();
    expect(upgrade.body.tenant.license.effectiveSeats).toBe(100);
    const afterUpgrade = await ao.get("/api/settings");
    expect(afterUpgrade.body.settings.features.callCenter).toBe(true);
    expect(afterUpgrade.body.settings.features.workflowBuilder).toBe(true);

    // Suspension blocks login, existing sessions, widget and portal.
    const suspend = await S.owner.patch(`/api/platform/tenants/${id}`, { status: "suspended" });
    expect(suspend.status).toBe(200);
    expect(suspend.body.tenant.license.blocked).toBe(true);
    expect(suspend.body.tenant.license.effectiveStatus).toBe("suspended");
    expect((await ao.get("/api/settings")).status).toBe(401);
    const suspendedLogin = await loginWithHeaders(ownerAEmail, PASSWORD);
    expect(suspendedLogin.ok).toBe(false);

    const widgetStatusSuspended = await fetch(`${BASE}/api/chat/widget/status`, {
      headers: { "x-desknija-tenant": slugA },
    });
    expect(widgetStatusSuspended.status).toBe(200);
    expect(await widgetStatusSuspended.json()).toMatchObject({ agentsOnline: 0, online: false, unavailable: true });

    const widgetCreateSuspended = await fetch(`${BASE}/api/chat/widget/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-desknija-tenant": slugA },
      body: JSON.stringify({ sessionId: `sess-${suffix}`, initialMessage: "Hello" }),
    });
    expect(widgetCreateSuspended.status).toBe(503);

    // Reactivation restores everything.
    const reactivate = await S.owner.patch(`/api/platform/tenants/${id}`, { status: "active" });
    expect(reactivate.status).toBe(200);
    expect(reactivate.body.tenant.license.blocked).toBe(false);
    const restoredLogin = await loginWithHeaders(ownerAEmail, PASSWORD);
    expect(restoredLogin.ok).toBe(true);
    S.tenantAOwner = new Client("acme-owner-restored");
    await S.tenantAOwner.login(ownerAEmail, PASSWORD);
    const widgetStatusActive = await fetch(`${BASE}/api/chat/widget/status`, {
      headers: { "x-desknija-tenant": slugA },
    });
    expect(await widgetStatusActive.json()).not.toHaveProperty("unavailable", true);
    expect((await S.tenantAOwner.get("/api/settings")).status).toBe(200);

    // Expiry is derived and blocks when in the past; clearing it restores.
    const expire = await S.owner.patch(`/api/platform/tenants/${id}`, {
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(expire.status).toBe(200);
    expect(expire.body.tenant.license.blocked).toBe(true);
    expect(expire.body.tenant.license.effectiveStatus).toBe("expired");
    expect((await loginWithHeaders(ownerAEmail, PASSWORD)).ok).toBe(false);

    const unexpire = await S.owner.patch(`/api/platform/tenants/${id}`, {
      expiresAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
    });
    expect(unexpire.status).toBe(200);
    expect(unexpire.body.tenant.license.blocked).toBe(false);
    expect((await loginWithHeaders(ownerAEmail, PASSWORD)).ok).toBe(true);

    // Cancellation blocks; reactivation restores with no expiry.
    const cancel = await S.owner.patch(`/api/platform/tenants/${id}`, { status: "cancelled" });
    expect(cancel.body.tenant.license.effectiveStatus).toBe("cancelled");
    expect(cancel.body.tenant.license.blocked).toBe(true);
    expect((await loginWithHeaders(ownerAEmail, PASSWORD)).ok).toBe(false);

    const finalRestore = await S.owner.patch(`/api/platform/tenants/${id}`, {
      status: "active",
      expiresAt: null,
      notes: "Restored by test",
    });
    expect(finalRestore.status).toBe(200);
    expect(finalRestore.body.tenant.license.blocked).toBe(false);
    expect(finalRestore.body.tenant.license.notes).toBe("Restored by test");
    S.tenantAOwner = new Client("acme-owner-final");
    await S.tenantAOwner.login(ownerAEmail, PASSWORD);

    // Blocked tenants disappear from active filters in the console list.
    await S.owner.patch(`/api/platform/tenants/${id}`, { status: "suspended" });
    const blockedList = await S.owner.get("/api/platform/tenants?status=blocked");
    expect(blockedList.body.tenants.some((t: any) => t.id === id)).toBe(true);
    const activeList = await S.owner.get("/api/platform/tenants?status=active");
    expect(activeList.body.tenants.some((t: any) => t.id === id)).toBe(false);
    await S.owner.patch(`/api/platform/tenants/${id}`, { status: "active" });

    // Validation of license updates.
    expect((await S.owner.patch(`/api/platform/tenants/${id}`, { plan: "platinum" })).status).toBe(400);
    expect((await S.owner.patch(`/api/platform/tenants/${id}`, { seats: 0 })).status).toBe(400);
    expect((await S.owner.patch(`/api/platform/tenants/${id}`, {})).status).toBe(400);
    expect((await S.owner.patch(`/api/platform/tenants/${id}`, { expiresAt: "not-a-date" })).status).toBe(400);
    expect((await S.owner.patch(`/api/platform/tenants/not-a-uuid`, { plan: "pro" })).status).toBe(404);
  });

  it("enforces subdomain hosts for workspace sign-in and dashboards", async () => {
    // Second workspace via the console.
    const createdB = await S.owner.post("/api/platform/tenants", {
      name: `Beta Support ${suffix}`,
      slug: slugB,
      plan: "starter",
      ownerName: "Beta Owner",
      ownerEmail: ownerBEmail,
      ownerPassword: PASSWORD,
    });
    expect(createdB.status).toBe(201);
    expect(createdB.body.tenant.domain).toBe(`${slugB}.${rootDomain}`);

    const hostA = `${slugA}.${rootDomain}`;
    const hostB = `${slugB}.${rootDomain}`;

    // A's owner cannot sign in through B's subdomain (or a port-suffixed host).
    const wrongHost = await loginWithHeaders(ownerAEmail, PASSWORD, { "x-forwarded-host": hostB });
    expect(wrongHost.ok).toBe(false);
    const wrongHostPort = await loginWithHeaders(ownerAEmail, PASSWORD, { "x-forwarded-host": `${hostB}:3001` });
    expect(wrongHostPort.ok).toBe(false);

    // Correct subdomain (with Host fallback) signs in.
    const rightHost = await loginWithHeaders(ownerAEmail, PASSWORD, { "x-forwarded-host": `${hostA}:3001` });
    expect(rightHost.ok).toBe(true);

    // Dashboard renders on the workspace's own subdomain...
    const ownDash = await fetchPage("/dashboard", rightHost.cookie, { "x-forwarded-host": hostA });
    expect(ownDash.status).toBe(200);

    // ...but a valid session is bounced when the host belongs to another workspace.
    const wrongDash = await fetchPage("/dashboard", rightHost.cookie, { "x-forwarded-host": hostB });
    expect(wrongDash.status).toBe(307);
    expect(wrongDash.location).toContain("TenantMismatch");

    // Localhost / raw IP hosts never resolve, so shared-host dev URLs keep working.
    const localhostDash = await fetchPage("/dashboard", rightHost.cookie, { "x-forwarded-host": "localhost:3001" });
    expect(localhostDash.status).toBe(200);

    // Host header alone (no proxy header) is also enforced.
    const hostHeaderWrong = await loginViaHostHeader(ownerAEmail, PASSWORD, hostB);
    expect(hostHeaderWrong.ok).toBe(false);
    const hostHeaderRight = await loginViaHostHeader(ownerAEmail, PASSWORD, hostA);
    expect(hostHeaderRight.ok).toBe(true);

    // The provisioned second workspace's owner signs in on its own subdomain.
    const bLogin = await loginWithHeaders(ownerBEmail, PASSWORD, { "x-forwarded-host": hostB });
    expect(bLogin.ok).toBe(true);
    // The seed demo workspace resolves via its stored subdomain domain.
    const demoHost = `desknaija-demo.${rootDomain}`;
    const demoLogin = await loginWithHeaders("admin@desknaija.demo", "password123", { "x-forwarded-host": demoHost });
    expect(demoLogin.ok).toBe(true);
  });

  it("manages platform owners with soft-disable and session invalidation", async () => {
    const newOwnerEmail = email("ops-owner");
    const created = await S.owner.post("/api/platform/owners", {
      name: "Ops Owner",
      email: newOwnerEmail,
      password: PASSWORD,
    });
    expect(created.status).toBe(201);
    const newOwner = created.body.owner;
    expect(newOwner).toMatchObject({ name: "Ops Owner", email: newOwnerEmail, isActive: true });

    // Duplicate email and invalid payloads.
    expect((await S.owner.post("/api/platform/owners", { name: "Dup", email: newOwnerEmail, password: PASSWORD })).status).toBe(409);
    expect((await S.owner.post("/api/platform/owners", { name: "X", email: "bad", password: PASSWORD })).status).toBe(400);
    expect((await S.owner.post("/api/platform/owners", { name: "Short", email: email("short"), password: "short" })).status).toBe(400);

    const owners = await S.owner.get("/api/platform/owners");
    expect(owners.status).toBe(200);
    expect(owners.body.owners.some((o: any) => o.email === DEMO_EMAIL)).toBe(true);
    expect(owners.body.owners.some((o: any) => o.id === newOwner.id)).toBe(true);

    // New owner can sign in to the console.
    const newClient = new Client("ops-owner");
    const login = await newClient.post("/api/platform/auth/login", { email: newOwnerEmail, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.owner.email).toBe(newOwnerEmail);
    expect((await newClient.get("/api/platform/overview")).status).toBe(200);

    // Self-deactivation is refused (both for the new owner and the seed owner).
    expect((await newClient.patch(`/api/platform/owners/${newOwner.id}`, { isActive: false })).status).toBe(400);
    expect((await S.owner.patch(`/api/platform/owners/${S.ownerId}`, { isActive: false })).status).toBe(400);
    expect((await S.owner.patch(`/api/platform/owners/${newOwner.id}`, { isActive: "yes" })).status).toBe(400);
    expect((await S.owner.patch(`/api/platform/owners/not-a-uuid`, { isActive: false })).status).toBe(404);

    // Deactivating soft-disables the account and invalidates its session.
    const deactivated = await S.owner.patch(`/api/platform/owners/${newOwner.id}`, { isActive: false });
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.owner.isActive).toBe(false);
    expect((await newClient.get("/api/platform/overview")).status).toBe(401);
    expect((await newClient.get("/api/platform/auth/me")).status).toBe(401);
    expect((await new Client("ops-again").post("/api/platform/auth/login", { email: newOwnerEmail, password: PASSWORD })).status).toBe(401);
    // A deactivated owner's old cookie cannot render console pages either.
    const oldPage = await fetchPage("/owner", cookieHeaderOf(newClient.cookies));
    expect(oldPage.status).toBe(307);
    expect(oldPage.location).toContain("/owner/login");

    // Reactivating restores sign-in.
    const reactivated = await S.owner.patch(`/api/platform/owners/${newOwner.id}`, { isActive: true });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.owner.isActive).toBe(true);
    expect((await new Client("ops-return").post("/api/platform/auth/login", { email: newOwnerEmail, password: PASSWORD })).status).toBe(200);

    // Logout clears the console cookie.
    const logout = await newClient.post("/api/platform/auth/logout", {});
    expect(logout.status).toBe(200);
    expect((await newClient.get("/api/platform/auth/me")).status).toBe(401);
  });

  it("records platform actions and workspace-visible license audit entries", async () => {
    const audit = await S.owner.get("/api/platform/audit?limit=200");
    expect(audit.status).toBe(200);
    const actions = audit.body.audit.map((a: any) => a.action);
    for (const expected of [
      "platform.login",
      "platform.tenant.created",
      "platform.tenant.license_updated",
      "platform.owner.created",
      "platform.owner.deactivated",
      "platform.owner.activated",
    ]) {
      expect(actions, expected).toContain(expected);
    }
    const created = audit.body.audit.find((a: any) => a.action === "platform.tenant.created" && a.details?.slug === slugA);
    expect(created).toBeTruthy();
    expect(created.actorName).toContain(DEMO_EMAIL);
    expect(created.details.plan).toBe("pro");

    // Workspace admins see platform license changes in their own audit log.
    const tenantAudit = await S.tenantAOwner.get("/api/org/audit?limit=200");
    expect(tenantAudit.status).toBe(200);
    const tenantActions = tenantAudit.body.entries.map((e: any) => e.action);
    expect(tenantActions).toContain("tenant.created");
    expect(tenantActions).toContain("platform.license.updated");
    const entry = tenantAudit.body.entries.find((e: any) => e.action === "platform.license.updated");
    expect(String(entry.actorName)).toContain("Platform");
  });
});
