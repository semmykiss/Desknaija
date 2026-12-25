/**
 * Tier 2 live chat routing (live server, opt-in).
 *
 * Run with a dev server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/chat-routing-http.test.ts
 *
 * Covers routing-rule CRUD + RBAC, validation, round-robin auto-assignment on
 * new widget conversations, the decision ledger, soft-disable, tenant
 * isolation and the `chatRouting` kill switch.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

const WIDGET_SLUG = "desknaija-demo";
const DEMO_EMAIL = "admin@desknaija.demo";
const DEMO_PASSWORD = "password123";

async function invite(owner: Client, input: { name: string; email: string; roleKey: string }) {
  const res = await owner.post("/api/agents/invite", {
    name: input.name,
    email: input.email,
    roleKey: input.roleKey,
    scopeType: "tenant",
    scopeId: null,
  });
  if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
  const token = String(res.body.link).split("/invite/")[1];
  const client = new Client(input.name);
  const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
  if (accept.status !== 201) throw new Error(`Accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
  const session = await client.login(input.email, PASSWORD);
  return { client, userId: session.user.id as string };
}

async function widgetChat(sessionId: string, message: string, pageUrl?: string) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-desknija-tenant": WIDGET_SLUG };
  const visitorRes = await fetch(`${BASE}/api/chat/widget/visitor`, {
    method: "POST",
    headers,
    body: JSON.stringify({ sessionId, name: "Routing Visitor", email: "visitor@example.test" }),
  });
  expect(visitorRes.status).toBe(201);
  const convRes = await fetch(`${BASE}/api/chat/widget/conversations`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      sessionId,
      subject: message.slice(0, 60),
      initialMessage: message,
      metadata: pageUrl ? { context: { currentUrl: pageUrl } } : {},
    }),
  });
  expect(convRes.status).toBe(201);
  const data = await convRes.json();
  return data.conversation as { id: string; assigneeId: string | null };
}

run("Tier 2 chat routing (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    // Widget chats use the demo tenant (its slug is known and public), so the
    // routing rules under test are created on that same tenant.
    S.owner = new Client("routing-owner");
    await S.owner.login(DEMO_EMAIL, DEMO_PASSWORD);

    // Clean slate: disable any rules left by earlier runs so only the rules
    // created below can match (the demo tenant is shared across suites).
    const existing = await S.owner.get("/api/manage/chat/routing");
    for (const row of existing.body.rows ?? []) {
      if (row.status === "active") {
        await S.owner.patch(`/api/manage/chat/routing/${row.id}`, { status: "disabled" });
      }
    }

    S.agent = await invite(S.owner, { name: "Routing Agent", email: email("agent"), roleKey: "agent" });
    S.agent2 = await invite(S.owner, { name: "Routing Agent Two", email: email("agent2"), roleKey: "agent" });
    S.viewer = await invite(S.owner, { name: "Routing Viewer", email: email("viewer"), roleKey: "auditor" });

    // A second tenant for isolation checks.
    S.ownerB = new Client("routing-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", {
      company: `Routing B ${suffix}`,
      name: "Routing Owner B",
      email: email("b-owner"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("b-owner"), PASSWORD);
  });

  it("enforces routing rule RBAC", async () => {
    expect((await S.viewer.client.get("/api/manage/chat/routing")).status).toBe(200);
    expect((await S.viewer.client.post("/api/manage/chat/routing", { name: "Nope", keywords: ["x"] })).status).toBe(403);
    // Agents hold chat.view and may inspect rules; only chat.manage may edit them.
    expect((await S.agent.client.get("/api/manage/chat/routing")).status).toBe(200);
    expect((await S.agent.client.post("/api/manage/chat/routing", { name: "Nope", keywords: ["x"] })).status).toBe(403);

    const created = await S.owner.post("/api/manage/chat/routing", {
      name: "Refund routing",
      description: "Billing questions",
      keywords: ["refund", "invoice"],
      matchMode: "any_match",
      strategy: "round_robin",
      priority: 10,
    });
    expect(created.status).toBe(201);
    expect(created.body.row).toMatchObject({ name: "Refund routing", status: "active", strategy: "round_robin" });
    S.ruleId = created.body.row.id as string;

    expect((await S.viewer.client.patch(`/api/manage/chat/routing/${S.ruleId}`, { status: "disabled" })).status).toBe(403);
    expect((await S.viewer.client.del(`/api/manage/chat/routing/${S.ruleId}`)).status).toBe(403);
    expect((await S.owner.get(`/api/manage/chat/routing`)).body.rows.some((r: any) => r.id === S.ruleId)).toBe(true);
  });

  it("validates rule definitions and supports soft-disable", async () => {
    expect((await S.owner.post("/api/manage/chat/routing", { name: "Empty", keywords: [] })).status).toBe(400);
    expect((await S.owner.post("/api/manage/chat/routing", { name: "x", keywords: ["a"] })).status).toBe(400);
    expect((await S.owner.post("/api/manage/chat/routing", { name: "Valid", keywords: ["a"], strategy: "random" })).status).toBe(400);
    expect((await S.owner.post("/api/manage/chat/routing", { name: "Valid", keywords: ["a"], departmentId: "not-a-uuid" })).status).toBe(400);

    const updated = await S.owner.patch(`/api/manage/chat/routing/${S.ruleId}`, { description: "updated", priority: 5 });
    expect(updated.status).toBe(200);
    expect(updated.body.row.description).toBe("updated");

    // Soft-disable keeps the rule but takes it out of the active pool.
    const disabled = await S.owner.del(`/api/manage/chat/routing/${S.ruleId}`);
    expect(disabled.status).toBe(200);
    expect(disabled.body.row.status).toBe("disabled");
    const reenabled = await S.owner.patch(`/api/manage/chat/routing/${S.ruleId}`, { status: "active" });
    expect(reenabled.status).toBe(200);
    expect(reenabled.body.row.status).toBe("active");
  });

  it("auto-assigns new chats via round-robin and records decisions", async () => {
    // Both agents stay "online" (default availability) so the pool has two candidates.
    const sessionA = `route-a-${suffix}`;
    const sessionB = `route-b-${suffix}`;
    const sessionNoMatch = `route-none-${suffix}`;

    const chatA = await widgetChat(sessionA, "I need a refund for my last invoice");
    expect(chatA.assigneeId).toBeTruthy();
    const chatB = await widgetChat(sessionB, "Please refund me");
    expect(chatB.assigneeId).toBeTruthy();

    // Round-robin advances the cursor, so two consecutive assignments go to
    // two different agents (both invited agents are online).
    expect(chatB.assigneeId).not.toBe(chatA.assigneeId);

    // A non-matching message stays unassigned.
    const chatNone = await widgetChat(sessionNoMatch, "Just saying hello there");
    expect(chatNone.assigneeId).toBeNull();

    const decisions = await S.viewer.client.get("/api/manage/chat/routing/decisions?limit=50");
    expect(decisions.status).toBe(200);
    const rows = decisions.body.rows as any[];
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.some((r) => r.ruleName === "Refund routing" && r.assigneeName)).toBe(true);
    expect(rows.some((r) => r.reason === "No rule matched the visitor")).toBe(true);
  });

  it("matches URL patterns and honours all_match mode", async () => {
    const urlRule = await S.owner.post("/api/manage/chat/routing", {
      name: `Pricing URL ${suffix}`,
      keywords: ["demo"],
      urlPattern: "*pricing*",
      matchMode: "all_match",
      priority: 1,
    });
    expect(urlRule.status).toBe(201);

    // Both keyword and URL present -> matches.
    const matched = await widgetChat(`route-url-yes-${suffix}`, "I want a demo", "https://example.test/pricing");
    expect(matched.assigneeId).toBeTruthy();

    // URL alone -> no match under all_match (and the refund rule doesn't match either).
    const notMatched = await widgetChat(`route-url-no-${suffix}`, "hello there", "https://example.test/pricing");
    expect(notMatched.assigneeId).toBeNull();

    const after = await S.owner.patch(`/api/manage/chat/routing/${urlRule.body.row.id}`, { status: "disabled" });
    expect(after.status).toBe(200);
  });

  it("carries the routing department hint into chat → ticket conversion", async () => {
    const departments = await S.owner.get("/api/org/departments");
    expect(departments.status).toBe(200);
    const dept = (departments.body.departments ?? departments.body.rows ?? [])[0] as any;
    if (!dept) return; // no department configured; nothing to assert
    const deptId = typeof dept.department === "object" ? dept.department.id : dept.id;

    const hintRule = await S.owner.post("/api/manage/chat/routing", {
      name: `Hint rule ${suffix}`,
      keywords: [`hintword${suffix}`],
      departmentId: deptId,
      strategy: "round_robin",
      priority: 2,
    });
    expect(hintRule.status).toBe(201);

    const chat = await widgetChat(`route-hint-${suffix}`, `Please help with hintword${suffix}`);
    expect(chat.assigneeId).toBeTruthy();

    const converted = await S.owner.post(`/api/chat/conversations/${chat.id}/convert`, {});
    expect(converted.status).toBe(201);
    expect(converted.body.ticket.departmentId).toBe(deptId);
    expect(converted.body.ticket.tags).toContain(`routed:Hint rule ${suffix}`);

    await S.owner.patch(`/api/manage/chat/routing/${hintRule.body.row.id}`, { status: "disabled" });
  });

  it("isolates tenants and honours the kill switch", async () => {
    expect((await S.ownerB.get("/api/manage/chat/routing")).body.rows).toHaveLength(0);
    expect((await S.ownerB.patch(`/api/manage/chat/routing/${S.ruleId}`, { status: "disabled" })).status).toBe(404);
    expect((await S.ownerB.del(`/api/manage/chat/routing/${S.ruleId}`)).status).toBe(404);
    expect((await S.ownerB.get("/api/manage/chat/routing/decisions")).body.rows).toHaveLength(0);

    const off = await S.owner.patch("/api/settings", { features: { chatRouting: false } });
    expect(off.status).toBe(200);
    expect((await S.owner.post("/api/manage/chat/routing", { name: "Blocked", keywords: ["x"] })).status).toBe(403);

    const blocked = await widgetChat(`route-off-${suffix}`, "I need a refund");
    expect(blocked.assigneeId).toBeNull();

    const on = await S.owner.patch("/api/settings", { features: { chatRouting: true } });
    expect(on.status).toBe(200);
    const allowed = await widgetChat(`route-on-${suffix}`, "I need a refund");
    expect(allowed.assigneeId).toBeTruthy();
  });
});