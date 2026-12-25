/**
 * Phase 1b — ticket types + custom fields HTTP matrix.
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 npx vitest run tests/ticket-fields-http.test.ts`.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("Phase 1b ticket taxonomy (live server)", () => {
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
    S.owner = new Client("taxonomy-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Taxonomy ${suffix}`,
      name: "Taxonomy Owner",
      email: email("taxonomy-owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("taxonomy-owner"), PASSWORD);

    // Departments
    const d1 = await S.owner.post("/api/org/departments", { name: "Ops" });
    expect(d1.status).toBe(201);
    S.deptOps = d1.body.department.id;
    const d2 = await S.owner.post("/api/org/departments", { name: "Finance" });
    expect(d2.status).toBe(201);
    S.deptFin = d2.body.department.id;

    // A department manager for Ops and a plain agent in Ops.
    S.mgrOps = await invite(S.owner, { name: "Mgr Ops", email: email("mgr-ops"), roleKey: "department_manager", scopeType: "department", scopeId: S.deptOps });
    S.agentOps = await invite(S.owner, { name: "Agent Ops", email: email("agent-ops"), roleKey: "agent", scopeType: "department", scopeId: S.deptOps });
  });

  it("seeds the built-in ticket types and lists them", async () => {
    const res = await S.owner.get("/api/manage/ticket-types");
    expect(res.status).toBe(200);
    const slugs = res.body.rows.map((r: any) => r.slug);
    expect(slugs).toEqual(expect.arrayContaining(["question", "incident", "problem", "feature"]));
  });

  it("lets the tenant admin create types and fields, but not agents", async () => {
    const t = await S.owner.post("/api/manage/ticket-types", { name: "Refund request", description: "Money back", color: "#10b981" });
    expect(t.status).toBe(201);
    expect(t.body.row.slug).toBe("refund-request");

    const f1 = await S.owner.post("/api/manage/custom-fields", { name: "Order number", fieldType: "text" });
    expect(f1.status).toBe(201);
    expect(f1.body.row.slug).toBe("order-number");

    // Scoped to Ops so it does not leak into the department-scoping tests below.
    const f2 = await S.owner.post("/api/manage/custom-fields", {
      name: "Plan", fieldType: "select", isRequired: true, departmentId: S.deptOps,
      options: [{ value: "starter", label: "Starter" }, { value: "growth", label: "Growth" }],
    });
    expect(f2.status).toBe(201);

    // Invalid field type is refused.
    const bad = await S.owner.post("/api/manage/custom-fields", { name: "Rating", fieldType: "stars" });
    expect(bad.status).toBe(400);

    // Agents lack category.manage.
    const denied = await S.agentOps.post("/api/manage/ticket-types", { name: "Nope" });
    expect(denied.status).toBe(403);
  });

  it("validates type + required/option values on ticket creation", async () => {
    // Unknown type (flag on → validated against the catalogue).
    const badType = await S.owner.post("/api/tickets", { subject: "Bad type", body: "x", departmentId: S.deptOps, type: "spaceship" });
    expect(badType.status).toBe(400);

    // Missing required field.
    const missing = await S.owner.post("/api/tickets", { subject: "Missing field", body: "x", departmentId: S.deptOps, customFields: { "order-number": "ORD-1" } });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toContain("Plan");

    // Invalid select value.
    const badValue = await S.owner.post("/api/tickets", { subject: "Bad value", body: "x", departmentId: S.deptOps, customFields: { plan: "enterprise" } });
    expect(badValue.status).toBe(400);

    // Happy path with a catalogue type + valid values.
    const ok = await S.owner.post("/api/tickets", {
      subject: "Refund please", body: "x", departmentId: S.deptOps, type: "refund-request",
      customFields: { "order-number": "ORD-42", plan: "growth" },
    });
    expect(ok.status).toBe(201);
    expect(ok.body.ticket.type).toBe("refund-request");

    const detail = await S.owner.get(`/api/tickets/${ok.body.ticket.id}`);
    expect(detail.body.ticket.customFields).toEqual({ "order-number": "ORD-42", plan: "growth" });
    S.ticketId = ok.body.ticket.id;
  });

  it("updates custom fields via PATCH and refuses invalid values", async () => {
    const ok = await S.owner.patch(`/api/tickets/${S.ticketId}`, { customFields: { "order-number": "ORD-43", plan: "starter" } });
    expect(ok.status).toBe(200);
    expect(ok.body.ticket.customFields["order-number"]).toBe("ORD-43");

    // Required field still satisfied; invalid option refused.
    const bad = await S.owner.patch(`/api/tickets/${S.ticketId}`, { customFields: { plan: "platinum" } });
    expect(bad.status).toBe(400);
  });

  it("scopes department types/fields to their department", async () => {
    // A type scoped to Finance is not valid for an Ops ticket.
    const finType = await S.owner.post("/api/manage/ticket-types", { name: "Invoice query", departmentId: S.deptFin });
    expect(finType.status).toBe(201);
    const wrongDept = await S.owner.post("/api/tickets", { subject: "Wrong dept type", body: "x", departmentId: S.deptOps, type: "invoice-query" });
    expect(wrongDept.status).toBe(400);
    const rightDept = await S.owner.post("/api/tickets", { subject: "Invoice", body: "x", departmentId: S.deptFin, type: "invoice-query" });
    expect(rightDept.status).toBe(201);

    // A field scoped to Finance is required only for Finance tickets.
    const finField = await S.owner.post("/api/manage/custom-fields", { name: "Invoice number", fieldType: "text", isRequired: true, departmentId: S.deptFin });
    expect(finField.status).toBe(201);
    // Ops ticket: the Ops-required "Plan" applies, the Finance-only field does not.
    const opsTicket = await S.owner.post("/api/tickets", { subject: "Ops again", body: "x", departmentId: S.deptOps, customFields: { plan: "growth" } });
    expect(opsTicket.status).toBe(201);
    // Finance ticket without the Finance-required field is refused…
    const finMissing = await S.owner.post("/api/tickets", { subject: "Fin missing", body: "x", departmentId: S.deptFin });
    expect(finMissing.status).toBe(400);
    expect(finMissing.body.error).toContain("Invoice number");
    // …and accepted with it (the Ops-only "Plan" is not demanded here).
    const finOk = await S.owner.post("/api/tickets", { subject: "Fin ok", body: "x", departmentId: S.deptFin, customFields: { "invoice-number": "INV-9" } });
    expect(finOk.status).toBe(201);
  });

  it("department managers manage fields only inside their department", async () => {
    const own = await S.mgrOps.post("/api/manage/custom-fields", { name: "Shift", fieldType: "text", departmentId: S.deptOps });
    expect(own.status).toBe(201);

    const tenantWide = await S.mgrOps.post("/api/manage/custom-fields", { name: "Global field", fieldType: "text" });
    expect(tenantWide.status).toBe(403);

    const otherDept = await S.mgrOps.post("/api/manage/custom-fields", { name: "Finance field", fieldType: "text", departmentId: S.deptFin });
    expect(otherDept.status).toBe(403);
  });

  it("exposes active types/fields via /api/ticket-fields and hides them from requesters", async () => {
    const res = await S.owner.get(`/api/ticket-fields?departmentId=${S.deptOps}`);
    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(true);
    const slugs = res.body.types.map((t: any) => t.slug);
    expect(slugs).toContain("refund-request");
    expect(slugs).not.toContain("invoice-query"); // Finance-scoped
    const fieldSlugs = res.body.fields.map((f: any) => f.slug);
    expect(fieldSlugs).toContain("plan");
    expect(fieldSlugs).toContain("shift");
    expect(fieldSlugs).not.toContain("invoice-number"); // Finance-scoped

    // Without a department, only tenant-wide rows come back.
    const all = await S.owner.get("/api/ticket-fields");
    expect(all.status).toBe(200);
    expect(all.body.types.map((t: any) => t.slug)).not.toContain("invoice-query");
    expect(all.body.fields.map((f: any) => f.slug)).not.toContain("invoice-number");
  });

  it("skips field validation entirely when the feature flag is off", async () => {
    const off = await S.owner.patch("/api/settings", { features: { customFields: false } });
    expect(off.status).toBe(200);

    // With the flag off, unknown types and values pass through unvalidated.
    const t = await S.owner.post("/api/tickets", { subject: "Flag off", body: "x", type: "spaceship", customFields: { anything: "goes" } });
    expect(t.status).toBe(201);
    const detail = await S.owner.get(`/api/tickets/${t.body.ticket.id}`);
    expect(detail.body.ticket.customFields).toEqual({});

    const meta = await S.owner.get(`/api/ticket-fields`);
    expect(meta.body.enabled).toBe(false);

    // Back on for subsequent runs.
    const on = await S.owner.patch("/api/settings", { features: { customFields: true } });
    expect(on.status).toBe(200);
  });
});

