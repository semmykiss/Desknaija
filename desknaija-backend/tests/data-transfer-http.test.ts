/**
 * Phase 2h import/export - live-server HTTP matrix (opt-in).
 *
 * Requires a running dev server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/data-transfer-http.test.ts
 *
 * Covers templates, CSV/JSON exports, customer/ticket/KB imports, row error
 * reporting, job history, RBAC (agent forbidden), tenant isolation and the
 * importExport feature-flag kill switch.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("import/export (live server)", () => {
  const S: Record<string, any> = {};

  async function getText(client: Client, path: string) {
    const cookie = [...client.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(client.base + path, { headers: { cookie } });
    return { status: res.status, text: await res.text(), headers: res.headers };
  }

  async function upload(client: Client, entity: string, filename: string, csv: string) {
    const fd = new FormData();
    fd.append("entity", entity);
    fd.append("file", new Blob([csv], { type: "text/csv" }), filename);
    return client.raw("/api/manage/data/import", { method: "POST", formData: fd });
  }

  async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string }) {
    const res = await owner.post("/api/agents/invite", {
      name: input.name,
      email: input.email,
      roleKey: input.roleKey,
      scopeType: input.scopeType,
      scopeId: null,
    });
    if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
    const token = String(res.body.link).split("/").pop();
    const client = new Client(input.name);
    const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
    if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
    await client.login(input.email, PASSWORD);
    return client;
  }

  beforeAll(async () => {
    S.owner = new Client("dx-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Data Transfer ${suffix}`,
      name: "Data Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);

    S.agent = await invite(S.owner, { name: "Data Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });

    S.ownerB = new Client("dx-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", {
      company: `Data Transfer B ${suffix}`,
      name: "Data Owner B",
      email: email("b-owner"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("b-owner"), PASSWORD);
  });

  it("downloads templates for every entity", async () => {
    for (const entity of ["customers", "tickets", "kb_articles"]) {
      const res = await S.owner.get(`/api/manage/data/template?entity=${entity}`);
      expect(res.status).toBe(200);
      expect(res.body.raw).toBeTruthy();
    }
    expect((await S.owner.get("/api/manage/data/template?entity=nope")).status).toBe(400);
  });

  it("imports customers with upsert, validation errors and history", async () => {
    const csv = [
      "name,email,phone,company,job_title,city",
      `Ada ${suffix},ada.${suffix}@example.test,+2348000000001,Analytical Engines,Lead,London`,
      `Grace ${suffix},grace.${suffix}@example.test,+2348000000002,Compilers Ltd,Engineer,Lagos`,
      "Bad Row,not-an-email,,,,",
    ].join("\n");
    const first = await upload(S.owner, "customers", "customers.csv", csv);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ entity: "customers", total: 3, created: 2, updated: 0, skipped: 1, status: "partial" });
    expect(first.body.errors[0].row).toBe(4);

    const updateCsv = [
      "name,email,company",
      `Ada Updated ${suffix},ada.${suffix}@example.test,Updated Engines`,
    ].join("\n");
    const second = await upload(S.owner, "customers", "customers-update.csv", updateCsv);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ created: 0, updated: 1, skipped: 0, status: "completed" });

    const overview = await S.owner.get("/api/manage/data");
    expect(overview.status).toBe(200);
    expect(overview.body.counts.customers).toBeGreaterThanOrEqual(2);
    expect(overview.body.jobs[0]).toMatchObject({ kind: "import", entity: "customers", filename: "customers-update.csv" });
  });

  it("imports tickets and KB articles", async () => {
    const tickets = [
      "subject,description,priority,status,channel,tags,customer_email",
      `Printer offline ${suffix},Cannot print,urgent,open,email,"vip, hardware",ada.${suffix}@example.test`,
      `Bad ticket ${suffix},Desc,whenever,open,email,,`,
    ].join("\n");
    const t = await upload(S.owner, "tickets", "tickets.csv", tickets);
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ entity: "tickets", created: 1, updated: 0, skipped: 1, status: "partial" });

    const kb = [
      "title,body,published",
      `Reset password ${suffix},Click forgot password,yes`,
    ].join("\n");
    const k = await upload(S.owner, "kb_articles", "kb.csv", kb);
    expect(k.status).toBe(200);
    expect(k.body).toMatchObject({ entity: "kb_articles", created: 1, updated: 0, skipped: 0, status: "completed" });
  });

  it("exports CSV and JSON scoped to the tenant", async () => {
    const csv = await getText(S.owner, "/api/manage/data/export?entity=customers&format=csv");
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.text).toContain(`ada.${suffix}@example.test`);
    expect(Number(csv.headers.get("x-export-rows"))).toBeGreaterThanOrEqual(2);

    const json = await S.owner.get("/api/manage/data/export?entity=customers&format=json");
    expect(json.status).toBe(200);
    expect(Array.isArray(json.body)).toBe(true);
    expect(json.body.some((r: any) => r.email === `ada.${suffix}@example.test`)).toBe(true);

    const tickets = await getText(S.owner, "/api/manage/data/export?entity=tickets&format=csv");
    expect(tickets.status).toBe(200);
    expect(tickets.text).toContain(`Printer offline ${suffix}`);

    // Tenant B cannot see tenant A's rows.
    const b = await getText(S.ownerB, "/api/manage/data/export?entity=customers&format=csv");
    expect(b.status).toBe(200);
    expect(b.text).not.toContain(`ada.${suffix}@example.test`);
  });

  it("enforces permissions and validation", async () => {
    expect((await S.agent.get("/api/manage/data/export?entity=customers&format=csv")).status).toBe(403);
    expect((await upload(S.agent, "customers", "x.csv", "name\nAgent Row")).status).toBe(403);
    expect((await S.owner.get("/api/manage/data/export?entity=nope")).status).toBe(400);
    expect((await S.owner.get("/api/manage/data/export?entity=customers&format=xml")).status).toBe(400);
    expect((await S.owner.post("/api/manage/data/import", { entity: "customers" })).status).toBe(400);
  });

  it("honours the importExport feature flag as a kill switch", async () => {
    const off = await S.owner.patch("/api/settings", { features: { importExport: false } });
    expect(off.status).toBe(200);
    expect((await S.owner.get("/api/manage/data/export?entity=customers&format=csv")).status).toBe(404);
    expect((await upload(S.owner, "customers", "off.csv", "name\nBlocked")).status).toBe(404);
    const on = await S.owner.patch("/api/settings", { features: { importExport: true } });
    expect(on.status).toBe(200);
    expect((await S.owner.get("/api/manage/data/export?entity=customers&format=csv")).status).toBe(200);
  });
});
