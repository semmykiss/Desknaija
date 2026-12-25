/**
 * Phase 1g — service catalogue + KB categories (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 npx vitest run tests/service-catalog-http.test.ts`.
 *
 * Note: the public portal resolves a tenant per request (explicit tenant first,
 * then demo/first-workspace fallback), so requests without a tenant reference
 * still exercise the default workspace's services and validation.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 1g service catalogue (live server)", () => {
  const S: Record<string, any> = {};

  async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string; scopeId?: string | null }) {
    const res = await owner.post("/api/agents/invite", { name: input.name, email: input.email, roleKey: input.roleKey, scopeType: input.scopeType, scopeId: input.scopeId ?? null });
    if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
    const token = String(res.body.link).split("/invite/")[1];
    const client = new Client(input.name);
    const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
    if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
    await client.login(input.email, PASSWORD);
    return client;
  }

  beforeAll(async () => {
    S.owner = new Client("catalog-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Catalog ${suffix}`,
      name: "Catalog Owner",
      email: email("catalog-owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("catalog-owner"), PASSWORD);

    const ops = await S.owner.post("/api/org/departments", { name: "Ops" });
    expect(ops.status).toBe(201);
    S.deptOps = ops.body.department.id;

    S.agent = await invite(S.owner, { name: "Agent", email: email("agent"), roleKey: "agent", scopeType: "department", scopeId: S.deptOps });
    S.mgr = await invite(S.owner, { name: "Mgr", email: email("mgr"), roleKey: "department_manager", scopeType: "department", scopeId: S.deptOps });
  });

  it("manages the service catalogue with scope enforcement", async () => {
    const wide = await S.owner.post("/api/manage/services", { name: "Refunds & billing", description: "Money back" });
    expect(wide.status).toBe(201);
    expect(wide.body.row.slug).toBe("refunds-billing");
    S.wideServiceId = wide.body.row.id;

    const scoped = await S.owner.post("/api/manage/services", { name: "Ops escalation", departmentId: S.deptOps });
    expect(scoped.status).toBe(201);
    S.opsServiceId = scoped.body.row.id;

    // Agents have kb.view but not kb.manage.
    const list = await S.agent.get("/api/manage/services");
    expect(list.status).toBe(200);
    const create = await S.agent.post("/api/manage/services", { name: "Nope" });
    expect(create.status).toBe(403);

    // Department managers manage inside their department only.
    const own = await S.mgr.post("/api/manage/services", { name: "Mgr service", departmentId: S.deptOps });
    expect(own.status).toBe(201);
    const tenantWide = await S.mgr.post("/api/manage/services", { name: "Mgr wide" });
    expect(tenantWide.status).toBe(403);
  });

  it("files tickets against services and validates the service", async () => {
    const t = await S.owner.post("/api/tickets", { subject: "Refund please", body: "x", departmentId: S.deptOps, serviceId: S.wideServiceId });
    expect(t.status).toBe(201);
    expect(t.body.ticket.serviceId).toBe(S.wideServiceId);

    const bad = await S.owner.post("/api/tickets", { subject: "Bad service", body: "x", departmentId: S.deptOps, serviceId: "00000000-0000-4000-8000-000000000000" });
    expect(bad.status).toBe(400);

    // Deactivating hides it from new tickets but keeps history intact.
    const off = await S.owner.patch(`/api/manage/services/${S.wideServiceId}`, { isActive: false });
    expect(off.status).toBe(200);
    const afterOff = await S.owner.post("/api/tickets", { subject: "After off", body: "x", departmentId: S.deptOps, serviceId: S.wideServiceId });
    expect(afterOff.status).toBe(400);
    const detail = await S.owner.get(`/api/tickets/${t.body.ticket.id}`);
    expect(detail.body.ticket.serviceId).toBe(S.wideServiceId);
  });

  it("manages KB categories and links articles", async () => {
    const cat = await S.owner.post("/api/manage/kb-categories", { name: "Getting Started" });
    expect(cat.status).toBe(201);
    expect(cat.body.row.slug).toBe("getting-started");
    S.categoryId = cat.body.row.id;

    const article = await S.owner.post("/api/manage/kb-articles", {
      title: "How to reset your password",
      body: "Steps…",
      categoryId: S.categoryId,
      category: "Getting Started",
      published: true,
    });
    expect(article.status).toBe(201);
    expect(article.body.row.categoryId).toBe(S.categoryId);

    // Agents cannot manage categories.
    const denied = await S.agent.post("/api/manage/kb-categories", { name: "Nope" });
    expect(denied.status).toBe(403);

    // Deleting a category unlinks articles (set null), does not delete them.
    const del = await S.owner.del(`/api/manage/kb-categories/${S.categoryId}`);
    expect(del.status).toBe(200);
    const after = await S.owner.get(`/api/manage/kb-articles`);
    const row = after.body.rows.find((r: any) => r.id === article.body.row.id);
    expect(row).toBeTruthy();
    expect(row.categoryId).toBeNull();
  });

  it("renders the public portal services page and validates portal serviceIds", async () => {
    const base = (process.env.RBAC_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
    const page = await fetch(`${base}/portal/services`);
    expect(page.status).toBe(200);

    // Without an explicit tenant the portal falls back to the default
    // workspace: an unknown service for that tenant is refused.
    const portal = new Client("portal-anon");
    const bad = await portal.post("/api/portal/tickets", {
      name: "Portal User", email: email("portal"), subject: "Hello", body: "World",
      serviceId: "00000000-0000-4000-8000-000000000000",
    });
    expect(bad.status).toBe(400);

    // Without a serviceId the portal flow still works.
    const ok = await portal.post("/api/portal/tickets", {
      name: "Portal User", email: email("portal"), subject: "General question", body: "How do I…",
    });
    expect(ok.status).toBe(201);
  });
});
