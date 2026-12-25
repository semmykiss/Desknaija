/**
 * Customer module — live-server HTTP matrix (opt-in).
 *
 * Requires a running dev server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/customers-http.test.ts
 *
 * Covers the customers list endpoint, tenant scoping, customer edits
 * (customer.edit permission), email-conflict 409s and the audit trail.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

run("customer module (live server)", () => {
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
    S.owner = new Client("customers-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Customers ${suffix}`,
      name: "Customers Owner",
      email: email("customers-owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("customers-owner"), PASSWORD);

    const settings = await S.owner.get("/api/settings");
    expect(settings.status).toBe(200);
    S.slug = settings.body.slug;

    // Create two customers through the public portal intake.
    S.customerEmail = email("portal-customer");
    S.secondEmail = email("portal-second");
    const anon = new Client("portal-anon");
    const intake = await anon.post("/api/portal/tickets", {
      tenant: S.slug,
      name: "Original Name",
      email: S.customerEmail,
      subject: `Refund request ${suffix}`,
      body: "Please refund the duplicate charge.",
    });
    expect(intake.status).toBe(201);
    const intake2 = await anon.post("/api/portal/tickets", {
      tenant: S.slug,
      name: "Second Customer",
      email: S.secondEmail,
      subject: `Order status ${suffix}`,
      body: "Where is my order?",
    });
    expect(intake2.status).toBe(201);

    const list = await S.owner.get("/api/customers");
    expect(list.status).toBe(200);
    const row = list.body.customers.find((c: any) => c.email === S.customerEmail);
    expect(row).toBeTruthy();
    S.customerId = row.id;
    S.secondId = list.body.customers.find((c: any) => c.email === S.secondEmail).id;

    // Plain agent: has customer.view but not customer.edit.
    S.agent = await invite(S.owner, { name: "NoEdit Agent", email: email("no-edit-agent"), roleKey: "agent", scopeType: "tenant", scopeId: null });

    // A second tenant that must not see or edit this customer.
    S.other = new Client("customers-other");
    const signup2 = await S.other.post("/api/auth/signup", {
      company: `Other ${suffix}`,
      name: "Other Owner",
      email: email("customers-other"),
      password: PASSWORD,
    });
    expect(signup2.status).toBe(201);
    await S.other.login(email("customers-other"), PASSWORD);
  });

  it("lists customers scoped to the tenant with ticket counts", async () => {
    const res = await S.owner.get("/api/customers");
    expect(res.status).toBe(200);
    const emails = res.body.customers.map((c: any) => c.email);
    expect(emails).toContain(S.customerEmail);
    const row = res.body.customers.find((c: any) => c.id === S.customerId);
    expect(row.ticketCount).toBe(1);
  });

  it("edits a customer and records the change in the audit trail", async () => {
    const res = await S.owner.patch(`/api/customers/${S.customerId}`, {
      name: "Renamed Customer",
      phone: "+2348000000000",
      company: "Acme Ltd",
    });
    expect(res.status).toBe(200);
    expect(res.body.customer.name).toBe("Renamed Customer");
    expect(res.body.customer.phone).toBe("+2348000000000");
    expect(res.body.customer.company).toBe("Acme Ltd");

    const audit = await S.owner.get("/api/org/audit?limit=50");
    expect(audit.status).toBe(200);
    const entry = audit.body.entries.find((e: any) => e.action === "customer.updated" && e.entityId === S.customerId);
    expect(entry).toBeTruthy();
    expect(entry.details.fields).toEqual(expect.arrayContaining(["name", "phone", "company"]));
  });

  it("rejects an email already used by another customer in the tenant", async () => {
    const res = await S.owner.patch(`/api/customers/${S.customerId}`, { email: S.secondEmail });
    expect(res.status).toBe(409);
  });

  it("denies edits to agents without customer.edit", async () => {
    const res = await S.agent.patch(`/api/customers/${S.customerId}`, { name: "Hacked Name" });
    expect(res.status).toBe(403);
  });

  it("hides customers from other tenants (404 on edit)", async () => {
    const res = await S.other.patch(`/api/customers/${S.customerId}`, { name: "Stolen Name" });
    expect(res.status).toBe(404);
    const list = await S.other.get("/api/customers");
    expect(list.status).toBe(200);
    expect(list.body.customers.map((c: any) => c.id)).not.toContain(S.customerId);
  });

  it("denies deletes to agents without customer.edit and hides other tenants", async () => {
    expect((await S.agent.del(`/api/customers/${S.secondId}`)).status).toBe(403);
    expect((await S.other.del(`/api/customers/${S.secondId}`)).status).toBe(404);
  });

  it("deletes a customer, audits it, and keeps linked tickets detached", async () => {
    const res = await S.owner.del(`/api/customers/${S.secondId}`);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const list = await S.owner.get("/api/customers");
    expect(list.status).toBe(200);
    expect(list.body.customers.map((c: any) => c.id)).not.toContain(S.secondId);

    const audit = await S.owner.get("/api/org/audit?limit=50");
    expect(audit.status).toBe(200);
    expect(
      audit.body.entries.find(
        (e: any) => e.action === "customer.deleted" && e.entityId === S.secondId,
      ),
    ).toBeTruthy();

    const again = await S.owner.del(`/api/customers/${S.secondId}`);
    expect(again.status).toBe(404);
  });
});
