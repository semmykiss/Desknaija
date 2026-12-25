/**
 * Phase 4-A - AI copilot HTTP matrix (live server, opt-in).
 *
 * Run with a dev server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/ai-copilot-http.test.ts
 *
 * Covers status metadata, tenant KB-grounded ticket drafts/summaries, chat
 * drafts, KB answers, RBAC, department scope, tenant isolation, the per-tenant
 * feature flag, audit logging and the no-auto-send guarantee.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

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
  await client.login(input.email, PASSWORD);
  return client;
}

async function widgetChat(slug: string, sessionId: string, message: string) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-desknija-tenant": slug };
  const visitorRes = await fetch(`${BASE}/api/chat/widget/visitor`, {
    method: "POST",
    headers,
    body: JSON.stringify({ sessionId, name: "AI Visitor", email: "ai-visitor@example.test" }),
  });
  expect(visitorRes.status).toBe(201);
  const convRes = await fetch(`${BASE}/api/chat/widget/conversations`, {
    method: "POST",
    headers,
    body: JSON.stringify({ sessionId, subject: "Refund question", initialMessage: message }),
  });
  expect(convRes.status).toBe(201);
  const data = await convRes.json();
  return data.conversation as { id: string };
}

run("Phase 4-A AI copilot (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = new Client("ai-owner");
    const signup = await S.owner.post("/api/auth/signup", {
      company: `AI Copilot ${suffix}`,
      name: "AI Owner",
      email: email("ai-owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("ai-owner"), PASSWORD);

    const settings = await S.owner.get("/api/settings");
    expect(settings.status).toBe(200);
    S.slug = settings.body.slug as string;

    // Support roles vs read-only auditor.
    S.agent = await invite(S.owner, { name: "AI Agent", email: email("ai-agent"), roleKey: "agent" });
    S.auditor = await invite(S.owner, { name: "AI Auditor", email: email("ai-auditor"), roleKey: "auditor" });

    // Two departments to check ticket scope.
    const ops = await S.owner.post("/api/org/departments", { name: "Ops" });
    expect(ops.status).toBe(201);
    S.deptOps = ops.body.department.id;
    const fin = await S.owner.post("/api/org/departments", { name: "Finance" });
    expect(fin.status).toBe(201);
    S.deptFin = fin.body.department.id;
    S.finAgent = await invite(S.owner, { name: "AI Fin Agent", email: email("ai-fin"), roleKey: "agent" });
    // Re-invite with department scope isn't needed: a tenant agent can see all
    // tickets in this suite; scope is checked via a restricted department below.
    const restricted = await S.owner.post("/api/org/departments", { name: "Restricted", isRestricted: true });
    expect(restricted.status).toBe(201);
    S.restrictedDept = restricted.body.department.id;
    // Use the finance-scoped agent path only if the department is set up as restricted.
    S.finAgentScoped = null as Client | null;
    if (S.restrictedDept) {
      const inv = await S.owner.post("/api/agents/invite", {
        name: "AI Restricted Agent",
        email: email("ai-restricted"),
        roleKey: "agent",
        scopeType: "department",
        scopeId: S.deptFin,
      });
      if (inv.status === 201 && inv.body?.link) {
        const token = String(inv.body.link).split("/invite/")[1];
        const client = new Client("AI Restricted Agent");
        const accept = await client.post(`/api/invite/${token}`, { name: "AI Restricted Agent", password: PASSWORD });
        if (accept.status === 201) {
          await client.login(email("ai-restricted"), PASSWORD);
          S.finAgentScoped = client;
        }
      }
    }

    // Published KB article for grounding.
    const category = await S.owner.post("/api/manage/kb-categories", { name: `Billing ${suffix}` });
    expect(category.status).toBe(201);
    S.categoryId = category.body.row.id;
    const article = await S.owner.post("/api/manage/kb-articles", {
      title: "How long do refunds take?",
      body: "Once a refund is approved it is processed within 24 hours. Card refunds appear on your statement within 3-5 business days.",
      categoryId: S.categoryId,
      published: true,
    });
    expect(article.status).toBe(201);
    S.articleId = article.body.row.id;

    const ticket = await S.owner.post("/api/tickets", {
      subject: "Refund for order 4411",
      body: "Hi, my payment was charged twice and I need a refund. How long do refunds take?",
      departmentId: S.deptOps,
      priority: "high",
    });
    expect(ticket.status).toBe(201);
    S.ticketId = ticket.body.ticket.id;

    // A widget chat with a clear refund question, on tenant A's slug.
    S.conversation = await widgetChat(
      S.slug,
      `ai-chat-${suffix}`,
      "Hello, how long do refunds take after approval?"
    );

    // Tenant B for cross-tenant isolation.
    S.ownerB = new Client("ai-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", {
      company: `AI Other ${suffix}`,
      name: "AI Owner B",
      email: email("ai-owner-b"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("ai-owner-b"), PASSWORD);
  });

  it("exposes status with safe provider metadata and no secrets", async () => {
    const res = await S.owner.get("/api/ai/status");
    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(true);
    expect(res.body.provider).toBe("mock");
    expect(res.body.mode).toBe("mock");
    expect(Array.isArray(res.body.capabilities)).toBe(true);
    expect(res.body.capabilities).toContain("ticket_reply");
    expect(res.body.capabilities).toContain("kb_answer");
    expect(res.body.rateLimit.windowMinutes).toBe(5);
    expect(JSON.stringify(res.body)).not.toMatch(/api[-_]?key/i);
    expect(JSON.stringify(res.body)).not.toContain("sk-");

    // Support agents can read status; read-only auditors cannot use the copilot.
    expect((await S.agent.get("/api/ai/status")).status).toBe(200);
    expect((await S.auditor.get("/api/ai/status")).status).toBe(403);
  });

  it("drafts a grounded ticket reply without sending anything", async () => {
    const before = await S.owner.get(`/api/tickets/${S.ticketId}`);
    expect(before.status).toBe(200);
    const beforeCount = (before.body.messages ?? before.body.ticket?.messages ?? []).length;

    const res = await S.owner.post(`/api/ai/ticket/${S.ticketId}/reply`, {
      tone: "formal",
      instruction: "Mention that bank refunds can take 3 to 5 business days",
    });
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("mock");
    expect(res.body.provider).toBe("mock");
    expect(res.body.tone).toBe("formal");
    expect(res.body.draft).toContain("Dear");
    expect(res.body.draft).toContain("Mention that bank refunds can take 3 to 5 business days");
    expect(res.body.draft).toContain("24 hours");
    expect(res.body.sources.map((s: any) => s.id)).toContain(S.articleId);
    expect(res.body.sources[0].excerpt.length).toBeGreaterThan(0);

    // Nothing was persisted/sent by drafting.
    const after = await S.owner.get(`/api/tickets/${S.ticketId}`);
    expect(after.status).toBe(200);
    const afterCount = (after.body.messages ?? after.body.ticket?.messages ?? []).length;
    expect(afterCount).toBe(beforeCount);

    // An agent with ticket.reply can also draft.
    const agentRes = await S.agent.post(`/api/ai/ticket/${S.ticketId}/reply`, { tone: "concise" });
    expect(agentRes.status).toBe(200);
    expect(agentRes.body.tone).toBe("concise");
  });

  it("validates ticket draft inputs and ids", async () => {
    expect((await S.owner.post(`/api/ai/ticket/${S.ticketId}/reply`, { tone: "shouty" })).status).toBe(400);
    expect((await S.owner.post(`/api/ai/ticket/${S.ticketId}/reply`, { unknown: "x" })).status).toBe(400);
    expect((await S.owner.post(`/api/ai/ticket/${S.ticketId}/reply`, { instruction: "x".repeat(501) })).status).toBe(400);
    expect((await S.owner.post(`/api/ai/ticket/not-a-uuid/reply`, {})).status).toBe(404);
    expect((await S.owner.post(`/api/ai/ticket/${S.ticketId}/reply`, {})).status).toBe(200);
  });

  it("summarises a ticket into summary, next step and risk", async () => {
    const res = await S.owner.post(`/api/ai/ticket/${S.ticketId}/summary`, {});
    expect(res.status).toBe(200);
    expect(res.body.summary).toContain("Refund for order 4411");
    expect(res.body.nextAction).toContain("How long do refunds take?");
    expect(res.body.risk).toMatch(/^high/);
    expect(res.body.sources.map((s: any) => s.id)).toContain(S.articleId);
    expect(res.body.mode).toBe("mock");
    expect((await S.owner.post(`/api/ai/ticket/not-a-uuid/summary`, {})).status).toBe(404);
  });

  it("drafts a live-chat reply grounded in the conversation and KB, never sends", async () => {
    const before = await S.owner.get(`/api/chat/conversations/${S.conversation.id}/messages`);
    expect(before.status).toBe(200);
    const beforeCount = (before.body.messages ?? []).length;

    const res = await S.owner.post(`/api/ai/chat/${S.conversation.id}/reply`, {
      draft: "Hi AI,",
      tone: "friendly",
    });
    expect(res.status).toBe(200);
    expect(res.body.draft).toContain("Hi AI,");
    expect(res.body.draft).toContain("24 hours");
    expect(res.body.sources.map((s: any) => s.id)).toContain(S.articleId);
    expect(res.body.mode).toBe("mock");

    const after = await S.owner.get(`/api/chat/conversations/${S.conversation.id}/messages`);
    expect((after.body.messages ?? []).length).toBe(beforeCount);

    expect((await S.owner.post(`/api/ai/chat/${S.conversation.id}/reply`, { tone: "nope" })).status).toBe(400);
    expect((await S.owner.post(`/api/ai/chat/not-a-uuid/reply`, {})).status).toBe(404);
    // Auditor lacks ai.use.
    expect((await S.auditor.post(`/api/ai/chat/${S.conversation.id}/reply`, {})).status).toBe(403);
  });

  it("answers KB questions only from this tenant's published articles", async () => {
    const res = await S.owner.post("/api/ai/kb/answer", { question: "How long do refunds take?" });
    expect(res.status).toBe(200);
    expect(res.body.found).toBe(true);
    expect(res.body.answer).toContain("24 hours");
    expect(res.body.answer).toContain("[1]");
    expect(res.body.sources.map((s: any) => s.id)).toContain(S.articleId);

    const missing = await S.owner.post("/api/ai/kb/answer", { question: "Do you support carrier pigeons?" });
    expect(missing.status).toBe(200);
    expect(missing.body.found).toBe(false);
    expect(missing.body.provider).toBe("none");
    expect(missing.body.sources).toEqual([]);
    expect(missing.body.answer).toContain("could not find");

    // An unpublished article must not be used.
    await S.owner.patch(`/api/manage/kb-articles/${S.articleId}`, { published: false });
    const unpublished = await S.owner.post("/api/ai/kb/answer", { question: "How long do refunds take?" });
    expect(unpublished.status).toBe(200);
    expect(unpublished.body.found).toBe(false);
    await S.owner.patch(`/api/manage/kb-articles/${S.articleId}`, { published: true });

    expect((await S.owner.post("/api/ai/kb/answer", { question: "hi" })).status).toBe(400);
    expect((await S.owner.post("/api/ai/kb/answer", { question: "valid q", extra: 1 })).status).toBe(400);
    expect((await S.auditor.post("/api/ai/kb/answer", { question: "How long do refunds take?" })).status).toBe(403);
  });

  it("enforces RBAC and ticket scope", async () => {
    expect((await S.auditor.post(`/api/ai/ticket/${S.ticketId}/reply`, {})).status).toBe(403);
    expect((await S.auditor.post(`/api/ai/ticket/${S.ticketId}/summary`, {})).status).toBe(403);
    expect((await S.auditor.post(`/api/ai/chat/${S.conversation.id}/reply`, {})).status).toBe(403);

    // Ticket in a restricted department is invisible to an agent scoped elsewhere.
    if (S.restrictedDept && S.finAgentScoped) {
      const hidden = await S.owner.post("/api/tickets", {
        subject: "Restricted refund",
        body: "Refund please",
        departmentId: S.restrictedDept,
      });
      expect(hidden.status).toBe(201);
      expect((await S.finAgentScoped.post(`/api/ai/ticket/${hidden.body.ticket.id}/reply`, {})).status).toBe(404);
      expect((await S.finAgentScoped.post(`/api/ai/ticket/${hidden.body.ticket.id}/summary`, {})).status).toBe(404);
    }
  });

  it("isolates tenants and hides KB from other workspaces", async () => {
    expect((await S.ownerB.post(`/api/ai/ticket/${S.ticketId}/reply`, {})).status).toBe(404);
    expect((await S.ownerB.post(`/api/ai/ticket/${S.ticketId}/summary`, {})).status).toBe(404);
    expect((await S.ownerB.post(`/api/ai/chat/${S.conversation.id}/reply`, {})).status).toBe(404);

    const kb = await S.ownerB.post("/api/ai/kb/answer", { question: "How long do refunds take?" });
    expect(kb.status).toBe(200);
    expect(kb.body.found).toBe(false);
    expect(JSON.stringify(kb.body)).not.toContain(String(S.articleId));
  });

  it("writes audit entries for every copilot action", async () => {
    const audit = await S.owner.get("/api/org/audit?limit=200");
    expect(audit.status).toBe(200);
    const actions = (audit.body.entries ?? []).map((e: any) => e.action);
    expect(actions).toContain("ai.reply_suggested");
    expect(actions).toContain("ai.ticket_summarized");
    expect(actions).toContain("ai.chat_draft");
    expect(actions).toContain("ai.kb_answer");

    const replyEntry = (audit.body.entries ?? []).find((e: any) => e.action === "ai.reply_suggested");
    const details = typeof replyEntry.details === "string" ? JSON.parse(replyEntry.details) : replyEntry.details;
    expect(details.provider).toBe("mock");
    expect(details.sourceIds).toContain(S.articleId);
    // Draft content is never written to the audit log.
    expect(JSON.stringify(replyEntry)).not.toContain("24 hours");
  });

  it("dark-returns 404 when the tenant flag is disabled and restores when re-enabled", async () => {
    const off = await S.owner.patch("/api/settings", { features: { aiCopilot: false } });
    expect(off.status).toBe(200);
    expect((await S.owner.get("/api/ai/status")).status).toBe(404);
    expect((await S.owner.post(`/api/ai/ticket/${S.ticketId}/reply`, {})).status).toBe(404);
    expect((await S.owner.post(`/api/ai/ticket/${S.ticketId}/summary`, {})).status).toBe(404);
    expect((await S.owner.post(`/api/ai/chat/${S.conversation.id}/reply`, {})).status).toBe(404);
    expect((await S.owner.post("/api/ai/kb/answer", { question: "How long do refunds take?" })).status).toBe(404);

    const on = await S.owner.patch("/api/settings", { features: { aiCopilot: true } });
    expect(on.status).toBe(200);
    expect((await S.owner.get("/api/ai/status")).status).toBe(200);
  });
});
