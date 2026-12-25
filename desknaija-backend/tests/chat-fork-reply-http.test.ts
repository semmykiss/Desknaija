/**
 * Live chat agent fork + quoted reply (live server, opt-in).
 *
 * Run against the local server + database after migrating:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/chat-fork-reply-http.test.ts
 *
 * Covers quoted replies (preview, validation, internal-note protection,
 * widget visibility), forking at a message or whole chat, transcript/quote
 * remapping, permission checks, tenant isolation and audit trails.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const WIDGET_SLUG = "desknaija-demo";
const DEMO_EMAIL = "admin@desknaija.demo";
const DEMO_PASSWORD = "password123";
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
  const session = await client.login(input.email, PASSWORD);
  return { client, userId: session.user.id as string, name: input.name };
}

async function widgetPost(path: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-desknija-tenant": WIDGET_SLUG },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

async function widgetGet(path: string) {
  const res = await fetch(`${BASE}${path}`, { headers: { "x-desknija-tenant": WIDGET_SLUG } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

run("Live chat agent fork and quoted reply (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = new Client("fork-owner");
    await S.owner.login(DEMO_EMAIL, DEMO_PASSWORD);
    S.agent = await invite(S.owner, { name: "Fork Agent", email: email("fork-agent"), roleKey: "agent" });
    S.auditor = await invite(S.owner, { name: "Fork Auditor", email: email("fork-auditor"), roleKey: "auditor" });

    S.ownerB = new Client("fork-owner-b");
    const signupB = await S.ownerB.post("/api/auth/signup", {
      company: `Fork B ${suffix}`,
      name: "Fork Owner B",
      email: email("fork-b-owner"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.ownerB.login(email("fork-b-owner"), PASSWORD);

    S.session = `fork-${suffix}`;
    const visitor = await widgetPost("/api/chat/widget/visitor", {
      sessionId: S.session,
      name: "Fork Visitor",
      email: email("fork-visitor"),
    });
    expect(visitor.status).toBe(201);

    const created = await widgetPost("/api/chat/widget/conversations", {
      sessionId: S.session,
      subject: "Late delivery",
      initialMessage: "Hello, my order is late.",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    S.convId = created.body.conversation.id as string;

    const transfer = await S.owner.post(`/api/chat/conversations/${S.convId}/transfer`, {
      assigneeId: S.agent.userId,
    });
    expect(transfer.status, JSON.stringify(transfer.body)).toBe(200);

    const sourceMessages = await S.owner.get(`/api/chat/conversations/${S.convId}/messages?limit=200`);
    expect(sourceMessages.status).toBe(200);
    S.firstCustomerMsg = sourceMessages.body.messages.find((m: any) => m.authorType === "customer");
    expect(S.firstCustomerMsg).toBeTruthy();
  });

  it("quotes a message in an agent reply and surfaces it to the widget", async () => {
    const reply = await S.agent.client.post(`/api/chat/conversations/${S.convId}/messages`, {
      authorName: "ignored body name",
      body: "Let me check that for you.",
      replyToMessageId: S.firstCustomerMsg.id,
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body.message.authorName).toBe("Fork Agent");
    expect(reply.body.message.replyToMessageId).toBe(S.firstCustomerMsg.id);
    expect(reply.body.message.replyTo).toMatchObject({
      id: S.firstCustomerMsg.id,
      authorName: "Fork Visitor",
      authorType: "customer",
      body: S.firstCustomerMsg.body,
    });
    S.quotedReply = reply.body.message;

    const listed = await S.owner.get(`/api/chat/conversations/${S.convId}/messages?limit=200`);
    expect(listed.body.messages.find((m: any) => m.id === S.quotedReply.id).replyTo.body).toBe(S.firstCustomerMsg.body);

    const widget = await widgetGet(
      `/api/chat/widget/conversations/${S.convId}/messages?sessionId=${encodeURIComponent(S.session)}`
    );
    expect(widget.status).toBe(200);
    expect(widget.body.messages.find((m: any) => m.id === S.quotedReply.id).replyTo.id).toBe(S.firstCustomerMsg.id);
  });

  it("rejects internal-note quotes in customer-visible replies and cross-chat targets", async () => {
    const note = await S.agent.client.post(`/api/chat/conversations/${S.convId}/messages`, {
      authorName: "Fork Agent",
      body: "Internal: verify payment first.",
      isInternal: true,
    });
    expect(note.status).toBe(201);
    S.internalNote = note.body.message;

    const leak = await S.agent.client.post(`/api/chat/conversations/${S.convId}/messages`, {
      authorName: "Fork Agent",
      body: "Can you confirm payment?",
      replyToMessageId: S.internalNote.id,
    });
    expect(leak.status).toBe(400);
    expect(JSON.stringify(leak.body)).toMatch(/internal/i);

    const privateReply = await S.agent.client.post(`/api/chat/conversations/${S.convId}/messages`, {
      authorName: "Fork Agent",
      body: "Internal follow-up on the note.",
      isInternal: true,
      replyToMessageId: S.internalNote.id,
    });
    expect(privateReply.status).toBe(201);
    expect(privateReply.body.message.replyTo.id).toBe(S.internalNote.id);

    // Widget must not see the internal note or the internal reply/quote.
    const widget = await widgetGet(
      `/api/chat/widget/conversations/${S.convId}/messages?sessionId=${encodeURIComponent(S.session)}`
    );
    expect(widget.body.messages.some((m: any) => m.isInternal)).toBe(false);
    expect(widget.body.messages.some((m: any) => m.id === privateReply.body.message.id)).toBe(false);

    // A message from a different conversation is not a valid reply target.
    const otherVisitor = await widgetPost("/api/chat/widget/visitor", {
      sessionId: `fork-other-${suffix}`,
      name: "Other Visitor",
    });
    expect(otherVisitor.status).toBe(201);
    const other = await widgetPost("/api/chat/widget/conversations", {
      sessionId: `fork-other-${suffix}`,
      initialMessage: "Different issue",
    });
    expect(other.status).toBe(201);
    const otherMsgs = await S.owner.get(`/api/chat/conversations/${other.body.conversation.id}/messages`);
    const foreign = await S.agent.client.post(`/api/chat/conversations/${S.convId}/messages`, {
      authorName: "Fork Agent",
      body: "Wrong chat quote",
      replyToMessageId: otherMsgs.body.messages[0].id,
    });
    expect(foreign.status).toBe(400);
    expect(JSON.stringify(foreign.body)).toMatch(/not found/i);

    const malformed = await S.agent.client.post(`/api/chat/conversations/${S.convId}/messages`, {
      authorName: "Fork Agent",
      body: "Bad id",
      replyToMessageId: "not-a-uuid",
    });
    expect(malformed.status).toBe(400);
  });

  it("forks at a selected message with transcript and quoted-reply remapping", async () => {
    const customerFollowUp = await widgetPost(`/api/chat/widget/conversations/${S.convId}/messages`, {
      sessionId: S.session,
      body: "Here is my order number.",
    });
    expect(customerFollowUp.status).toBe(201);

    const forked = await S.agent.client.post(`/api/chat/conversations/${S.convId}/fork`, {
      messageId: S.quotedReply.id,
    });
    expect(forked.status, JSON.stringify(forked.body)).toBe(201);
    const fork = forked.body.conversation;
    expect(fork.id).not.toBe(S.convId);
    expect(fork).toMatchObject({
      forkedFromConversationId: S.convId,
      forkedFromMessageId: S.quotedReply.id,
      assigneeId: S.agent.userId,
      status: "open",
      priority: "medium",
    });
    S.forkId = fork.id;

    const messages = await S.agent.client.get(`/api/chat/conversations/${fork.id}/messages?limit=200`);
    expect(messages.status).toBe(200);
    // Only the first customer message + the quoted reply exist up to the cutoff;
    // later customer follow-up and internal note are not copied.
    expect(messages.body.messages.map((m: any) => m.body)).toEqual([
      S.firstCustomerMsg.body,
      S.quotedReply.body,
    ]);
    const [firstCopy, secondCopy] = messages.body.messages;
    expect(firstCopy.id).not.toBe(S.firstCustomerMsg.id);
    expect(secondCopy.replyToMessageId).toBe(firstCopy.id);
    expect(secondCopy.replyTo).toMatchObject({
      id: firstCopy.id,
      authorName: "Fork Visitor",
      body: S.firstCustomerMsg.body,
    });

    // The forked chat is a working conversation for the assigned agent.
    const continuation = await S.agent.client.post(`/api/chat/conversations/${fork.id}/messages`, {
      authorName: "Fork Agent",
      body: "Continuing here in a fresh chat.",
    });
    expect(continuation.status).toBe(201);

    // Audit captures the fork with links but no secrets.
    const audit = await S.owner.get("/api/org/audit?limit=50");
    expect(audit.status).toBe(200);
    const event = audit.body.entries.find(
      (e: any) => e.action === "chat.forked" && e.entityId === fork.id
    );
    expect(event).toBeTruthy();
    expect(event.details).toMatchObject({
      sourceConversationId: S.convId,
      sourceMessageId: S.quotedReply.id,
      copiedMessages: 2,
    });
  });

  it("forks the whole conversation when no message is selected", async () => {
    const sourceMessages = await S.owner.get(`/api/chat/conversations/${S.convId}/messages?limit=200`);
    const forked = await S.owner.post(`/api/chat/conversations/${S.convId}/fork`, {});
    expect(forked.status, JSON.stringify(forked.body)).toBe(201);
    expect(forked.body.conversation.forkedFromConversationId).toBe(S.convId);
    expect(forked.body.conversation.forkedFromMessageId ?? null).toBeNull();

    const copy = await S.owner.get(`/api/chat/conversations/${forked.body.conversation.id}/messages?limit=200`);
    expect(copy.body.messages.length).toBe(sourceMessages.body.messages.length);
    expect(copy.body.messages.map((m: any) => m.body)).toEqual(sourceMessages.body.messages.map((m: any) => m.body));
    expect(copy.body.messages.some((m: any) => m.isInternal)).toBe(true);
  });

  it("enforces permissions, target validation and tenant isolation", async () => {
    // Unauthenticated and permission-less callers cannot reply or fork.
    const unauthReply = await fetch(`${BASE}/api/chat/conversations/${S.convId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ authorName: "Nobody", body: "Nope" }),
    });
    expect(unauthReply.status).toBe(401);
    const unauthFork = await fetch(`${BASE}/api/chat/conversations/${S.convId}/fork`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(unauthFork.status).toBe(401);

    expect(
      (
        await S.auditor.client.post(`/api/chat/conversations/${S.convId}/messages`, {
          authorName: "Fork Auditor",
          body: "Read only",
        })
      ).status
    ).toBe(403);
    expect((await S.auditor.client.post(`/api/chat/conversations/${S.convId}/fork`, {})).status).toBe(403);

    // Invalid fork targets/body.
    expect(
      (await S.owner.post(`/api/chat/conversations/${S.convId}/fork`, { messageId: "00000000-0000-0000-0000-000000000000" }))
        .status
    ).toBe(404);
    expect((await S.owner.post(`/api/chat/conversations/${S.convId}/fork`, { messageId: "not-a-uuid" })).status).toBe(400);

    // Another tenant cannot read, reply to, or fork this conversation.
    expect((await S.ownerB.get(`/api/chat/conversations/${S.convId}/messages`)).status).toBe(404);
    expect(
      (
        await S.ownerB.post(`/api/chat/conversations/${S.convId}/messages`, {
          authorName: "Other Tenant",
          body: "Cross-tenant",
        })
      ).status
    ).toBe(404);
    expect((await S.ownerB.post(`/api/chat/conversations/${S.convId}/fork`, {})).status).toBe(404);
  });
});
