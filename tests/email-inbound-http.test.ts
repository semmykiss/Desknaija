/**
 * Phase 2i - inbound email channel (live server).
 *
 * Opt-in: requires a running dev server and local database. Run with
 * `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/email-inbound-http.test.ts`.
 *
 * No external email provider is involved: webhook deliveries are POSTed
 * directly to the running app, and the admin test-email action exercises the
 * same normalise -> ingest pipeline.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = (process.env.RBAC_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

type WebhookOpts = {
  secret?: string | null;
  via?: "header" | "query";
  rawBody?: string;
};

async function webhook(connectionId: string, payload: unknown, opts: WebhookOpts = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const query = opts.via === "query" && opts.secret ? `?secret=${encodeURIComponent(opts.secret)}` : "";
  if (opts.secret && opts.via !== "query") headers["x-inbound-secret"] = opts.secret;
  const res = await fetch(`${BASE}/api/inbound/email/${connectionId}${query}`, {
    method: "POST",
    headers,
    body: opts.rawBody ?? JSON.stringify(payload),
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  return { status: res.status, body };
}

run("Phase 2i inbound email channel (live server)", () => {
  const S: Record<string, any> = {};

  async function invite(owner: Client, input: { name: string; email: string; roleKey: string; scopeType: string; scopeId?: string | null }) {
    const res = await owner.post("/api/agents/invite", {
      name: input.name,
      email: input.email,
      roleKey: input.roleKey,
      scopeType: input.scopeType,
      scopeId: input.scopeId ?? null,
    });
    if (res.status !== 201 || !res.body?.link) throw new Error(`Invite failed (${res.status}): ${JSON.stringify(res.body)}`);
    const token = String(res.body.link).split("/invite/")[1];
    const client = new Client(input.name);
    const accept = await client.post(`/api/invite/${token}`, { name: input.name, password: PASSWORD });
    if (accept.status !== 201) throw new Error(`Invite accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
    await client.login(input.email, PASSWORD);
    return client;
  }

  beforeAll(async () => {
    S.owner = new Client("inbound-owner", BASE);
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Inbound ${suffix}`,
      name: "Inbound Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);
    S.agent = await invite(S.owner, { name: "Agent", email: email("agent"), roleKey: "agent", scopeType: "tenant" });

    S.other = new Client("inbound-other", BASE);
    const signupB = await S.other.post("/api/auth/signup", {
      company: `Other Inbound ${suffix}`,
      name: "Other Owner",
      email: email("other"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.other.login(email("other"), PASSWORD);
  });

  it("creates an inbound email connection with a one-time webhook secret", async () => {
    const list = await S.owner.get("/api/manage/channels");
    expect(list.status).toBe(200);
    expect(list.body.rows).toEqual([]);

    // Agents have no channel permissions at all.
    expect((await S.agent.get("/api/manage/channels")).status).toBe(403);
    expect(
      (await S.agent.post("/api/manage/channels", { type: "email_inbound", name: "Nope", address: email("nope") })).status
    ).toBe(403);

    // Validation.
    expect(
      (await S.owner.post("/api/manage/channels", { type: "email_inbound", name: "Bad", address: "not-an-email" })).status
    ).toBe(400);
    expect(
      (
        await S.owner.post("/api/manage/channels", {
          type: "email_inbound",
          name: "Short secret",
          address: email("short"),
          secret: "tiny",
        })
      ).status
    ).toBe(400);

    S.address = `inbox.${suffix}@example.test`;
    const created = await S.owner.post("/api/manage/channels", {
      type: "email_inbound",
      name: "Inbound support",
      address: `Inbox.${suffix}@Example.TEST`,
    });
    expect(created.status).toBe(201);
    const row = created.body.row;
    S.channelId = row.id;
    S.secret = row.webhookSecret;
    expect(row.type).toBe("email_inbound");
    expect(row.name).toBe("Inbound support");
    expect(row.address).toBe(S.address);
    expect(row.status).toBe("active");
    expect(row.hasSecret).toBe(true);
    expect(row.credentialSource).toBe("connection");
    expect(row.webhookUrl).toMatch(new RegExp(`/api/inbound/email/${row.id}$`));
    expect(row.webhookSecret).toMatch(/^inb_[A-Za-z0-9_-]{20,}$/);
    expect(row).not.toHaveProperty("secret");
    expect(row.subscriptionId).toBeNull();

    // The plaintext secret is returned once by create and never again.
    const listed = await S.owner.get("/api/manage/channels");
    expect(listed.status).toBe(200);
    expect(listed.body.rows.map((r: any) => r.id)).toContain(S.channelId);
    expect(JSON.stringify(listed.body)).not.toContain(S.secret);
    const detail = await S.owner.get(`/api/manage/channels/${S.channelId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.row.webhookSecret).toBeUndefined();
    expect(JSON.stringify(detail.body)).not.toContain(S.secret);
    const audit = await S.owner.get("/api/org/audit");
    expect(audit.status).toBe(200);
    const events = (audit.body.entries ?? []) as any[];
    const createdEvent = events.find((e) => e.action === "channel.created" && e.entityId === S.channelId);
    expect(createdEvent).toBeTruthy();
    expect(JSON.stringify(createdEvent)).not.toContain(S.secret);
    expect(JSON.stringify(audit.body)).not.toContain(S.secret);

    // A second connection for the same address/type is rejected.
    const dup = await S.owner.post("/api/manage/channels", {
      type: "email_inbound",
      name: "Duplicate",
      address: S.address,
    });
    expect(dup.status).toBe(409);

    // Inbound email is push-only: sync and Graph subscriptions are refused.
    const sync = await S.owner.post(`/api/manage/channels/${S.channelId}/sync`);
    expect(sync.status).toBe(400);
    expect(sync.body.error).toMatch(/webhook|test email/i);
    const subscribe = await S.owner.post(`/api/manage/channels/${S.channelId}/subscription`);
    expect(subscribe.status).toBe(400);
  });

  it("authenticates webhooks and creates a threaded ticket", async () => {
    const m1 = `<inbound-${suffix}-1@customer.test>`;
    const postmarkPayload = {
      FromFull: { Email: `ada.${suffix}@customer.test`, Name: "Ada Obi" },
      Subject: "Refund request",
      TextBody: "I was charged twice",
      HtmlBody: "<p>I was charged twice</p>",
      MessageID: `pm-${suffix}-1`,
      Date: new Date().toISOString(),
      Headers: [{ Name: "Message-ID", Value: m1 }],
    };
    S.customerEmail = `ada.${suffix}@customer.test`;

    // Authentication failures and fail-closed routing.
    expect((await webhook(S.channelId, postmarkPayload)).status).toBe(401);
    expect((await webhook(S.channelId, postmarkPayload, { secret: "wrong-secret" })).status).toBe(401);
    expect((await webhook(S.channelId, postmarkPayload, { secret: "" })).status).toBe(401);
    expect((await webhook("not-a-uuid", postmarkPayload, { secret: S.secret })).status).toBe(404);
    expect(
      (await webhook("00000000-0000-4000-8000-000000000000", postmarkPayload, { secret: S.secret })).status
    ).toBe(404);

    // Unauthenticated malformed payloads still fail auth first.
    expect((await webhook(S.channelId, null, { rawBody: "{not json" })).status).toBe(401);
    // Authenticated malformed/invalid payloads are rejected as 400.
    expect((await webhook(S.channelId, null, { secret: S.secret, rawBody: "{not json" })).status).toBe(400);
    expect((await webhook(S.channelId, { subject: "No sender", text: "x" }, { secret: S.secret })).status).toBe(400);

    // Valid inbound mail creates a ticket, a customer and ledger rows.
    const created = await webhook(S.channelId, postmarkPayload, { secret: S.secret });
    expect(created.status).toBe(200);
    expect(created.body.ok).toBe(true);
    expect(created.body.outcome).toBe("created");
    expect(created.body.ticket).toMatchObject({ subject: "Refund request" });
    S.ticketId = created.body.ticket.id;
    S.ticketNumber = created.body.ticket.number;
    expect(S.ticketId).toBeTruthy();
    expect(created.body.externalId).toBe(`pm-${suffix}-1`);

    // Retrying the same delivery is a duplicate: same ticket, no extra message.
    const duplicate = await webhook(S.channelId, postmarkPayload, { secret: S.secret });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.outcome).toBe("duplicate");
    expect(duplicate.body.ticket?.id).toBe(S.ticketId);

    // Reply threads on In-Reply-To.
    const reply2 = await webhook(
      S.channelId,
      {
        from: `Ada Obi <${S.customerEmail}>`,
        subject: "Re: Refund request",
        text: "Any update on my refund?",
        messageId: `<inbound-${suffix}-2@customer.test>`,
        emailId: `evt-${suffix}-2`,
        date: new Date().toISOString(),
        headers: [{ name: "In-Reply-To", value: m1 }],
      },
      { secret: S.secret }
    );
    expect(reply2.status).toBe(200);
    expect(reply2.body.outcome).toBe("reply");
    expect(reply2.body.ticket?.id).toBe(S.ticketId);

    // Reply threads on References when In-Reply-To points at an outbound mail
    // that was never stored in this connection's ledger.
    const reply3 = await webhook(
      S.channelId,
      {
        from: `Ada Obi <${S.customerEmail}>`,
        subject: "Re: Refund request",
        text: "Still waiting, please advise.",
        messageId: `<inbound-${suffix}-3@customer.test>`,
        emailId: `evt-${suffix}-3`,
        headers: [
          { name: "In-Reply-To", value: `<outbound-${suffix}@desknaija.local>` },
          { name: "References", value: `${m1} <outbound-${suffix}@desknaija.local>` },
        ],
      },
      { secret: S.secret, via: "query" }
    );
    expect(reply3.status).toBe(200);
    expect(reply3.body.outcome).toBe("reply");
    expect(reply3.body.ticket?.id).toBe(S.ticketId);

    // One ticket with the original customer message + two threaded replies.
    const detail = await S.owner.get(`/api/tickets/${S.ticketId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.ticket.subject).toBe("Refund request");
    expect(detail.body.customer.email).toBe(S.customerEmail);
    const bodies = (detail.body.messages as any[]).map((m) => m.body);
    expect(bodies).toHaveLength(3);
    expect(bodies.some((b) => b.includes("I was charged twice"))).toBe(true);
    expect(bodies.some((b) => b.includes("Any update on my refund?"))).toBe(true);
    expect(bodies.some((b) => b.includes("Still waiting, please advise."))).toBe(true);
    expect((detail.body.messages as any[]).every((m) => m.authorName === "Ada Obi")).toBe(true);

    // A posted ledger is reflected in the ticket list.
    const tickets = await S.owner.get("/api/tickets?limit=20");
    expect(tickets.status).toBe(200);
    expect((tickets.body.tickets as any[]).some((t) => t.ticket?.id === S.ticketId)).toBe(true);
  });

  it("sends a test email through the pipeline and rotates the webhook secret", async () => {
    // Agents and other tenants cannot use admin actions.
    expect((await S.agent.post(`/api/manage/channels/${S.channelId}/test-email`)).status).toBe(403);
    expect((await S.agent.post(`/api/manage/channels/${S.channelId}/rotate-secret`)).status).toBe(403);
    expect((await S.other.get(`/api/manage/channels/${S.channelId}`)).status).toBe(404);
    expect((await S.other.patch(`/api/manage/channels/${S.channelId}`, { name: "Hacked" })).status).toBe(404);
    expect((await S.other.post(`/api/manage/channels/${S.channelId}/test-email`)).status).toBe(404);
    expect((await S.other.post(`/api/manage/channels/${S.channelId}/rotate-secret`)).status).toBe(404);
    expect((await S.other.del(`/api/manage/channels/${S.channelId}`)).status).toBe(404);

    const tested = await S.owner.post(`/api/manage/channels/${S.channelId}/test-email`);
    expect(tested.status).toBe(200);
    expect(tested.body.result.outcome).toBe("created");
    expect(tested.body.result.ticket).toMatchObject({ subject: "Test email — Inbound support" });
    const testTicketId = tested.body.result.ticket.id;
    const testDetail = await S.owner.get(`/api/tickets/${testTicketId}`);
    expect(testDetail.status).toBe(200);
    expect(testDetail.body.customer.email).toBe("test.customer@desknaija.test");
    expect(testDetail.body.messages.some((m: any) => m.body.includes("test message sent from Settings"))).toBe(true);

    const auditAfterTest = await S.owner.get("/api/org/audit");
    const testEvent = (auditAfterTest.body.entries as any[]).find(
      (e) => e.action === "channel.test_email" && e.entityId === S.channelId
    );
    expect(testEvent).toBeTruthy();
    expect(testEvent.details?.ticketId).toBe(testTicketId);

    // Rotate: new secret returned once, old secret stops working.
    const oldSecret = S.secret;
    const rotated = await S.owner.post(`/api/manage/channels/${S.channelId}/rotate-secret`);
    expect(rotated.status).toBe(200);
    const newSecret = rotated.body.row.webhookSecret;
    expect(newSecret).toMatch(/^inb_[A-Za-z0-9_-]{20,}$/);
    expect(newSecret).not.toBe(oldSecret);
    expect(rotated.body.row.webhookUrl).toMatch(new RegExp(`/api/inbound/email/${S.channelId}$`));
    expect(rotated.body.row).not.toHaveProperty("secret");
    S.secret = newSecret;

    const oldAttempt = await webhook(
      S.channelId,
      { from: "ada@customer.test", subject: "Old secret", text: "nope", emailId: `old-${suffix}` },
      { secret: oldSecret }
    );
    expect(oldAttempt.status).toBe(401);
    const newAttempt = await webhook(
      S.channelId,
      {
        from: "ada@customer.test",
        subject: "After rotation",
        text: "Works with new secret",
        emailId: `rot-${suffix}`,
        messageId: `<rot-${suffix}@customer.test>`,
      },
      { secret: newSecret, via: "query" }
    );
    expect(newAttempt.status).toBe(200);
    expect(newAttempt.body.outcome).toBe("created");

    const listed = await S.owner.get("/api/manage/channels");
    expect(JSON.stringify(listed.body)).not.toContain(newSecret);
    const audit = await S.owner.get("/api/org/audit");
    const events = (audit.body.entries ?? []) as any[];
    expect(events.some((e) => e.action === "channel.secret_rotated" && e.entityId === S.channelId)).toBe(true);
    expect(JSON.stringify(audit.body)).not.toContain(newSecret);
  });

  it("skips own-address echoes and auto-replies", async () => {
    const own = await webhook(
      S.channelId,
      {
        from: `Support <${S.address}>`,
        subject: "Echo",
        text: "Our own outbound copy",
        emailId: `own-${suffix}`,
        messageId: `<own-${suffix}@example.test>`,
      },
      { secret: S.secret }
    );
    expect(own.status).toBe(200);
    expect(own.body.outcome).toBe("skipped");
    expect(own.body.reason).toBe("own_message");
    expect(own.body.ticket).toBeNull();

    const auto = await webhook(
      S.channelId,
      {
        from: S.customerEmail,
        subject: "Out of office",
        text: "I am away",
        emailId: `auto-${suffix}`,
        messageId: `<auto-${suffix}@customer.test>`,
        headers: [{ name: "Auto-Submitted", value: "auto-replied" }],
      },
      { secret: S.secret }
    );
    expect(auto.status).toBe(200);
    expect(auto.body.outcome).toBe("skipped");
    expect(auto.body.reason).toBe("auto_reply");
    expect(auto.body.ticket).toBeNull();
  });

  it("honours tenant isolation and the emailInbound feature flag", async () => {
    const listB = await S.other.get("/api/manage/channels");
    expect(listB.status).toBe(200);
    expect(listB.body.rows).toEqual([]);

    // Turning the flag off blocks new deliveries, admin tests, rotation and
    // new connections, while existing data stays readable.
    const off = await S.owner.patch("/api/settings", { features: { emailInbound: false } });
    expect(off.status).toBe(200);
    const blocked = await webhook(
      S.channelId,
      { from: "ada@customer.test", subject: "Flag off", text: "x", emailId: `flag-${suffix}` },
      { secret: S.secret }
    );
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toMatch(/emailInbound flag is off/i);
    expect((await S.owner.post(`/api/manage/channels/${S.channelId}/test-email`)).status).toBe(403);
    expect((await S.owner.post(`/api/manage/channels/${S.channelId}/rotate-secret`)).status).toBe(403);
    const createBlocked = await S.owner.post("/api/manage/channels", {
      type: "email_inbound",
      name: "Blocked",
      address: `blocked.${suffix}@example.test`,
    });
    expect(createBlocked.status).toBe(403);
    const readable = await S.owner.get("/api/manage/channels");
    expect(readable.status).toBe(200);
    expect(readable.body.rows.some((r: any) => r.id === S.channelId)).toBe(true);

    const on = await S.owner.patch("/api/settings", { features: { emailInbound: true } });
    expect(on.status).toBe(200);
    const worksAgain = await webhook(
      S.channelId,
      {
        from: S.customerEmail,
        subject: "Re: Refund request",
        text: "Back after flag rollback",
        emailId: `reenabled-${suffix}`,
        messageId: `<reenabled-${suffix}@customer.test>`,
        headers: [{ name: "In-Reply-To", value: `<inbound-${suffix}-1@customer.test>` }],
      },
      { secret: S.secret }
    );
    expect(worksAgain.status).toBe(200);
    expect(worksAgain.body.outcome).toBe("reply");
    expect(worksAgain.body.ticket?.id).toBe(S.ticketId);
  });

  it("soft-disables the channel and blocks deliveries without deleting history", async () => {
    const disabled = await S.owner.del(`/api/manage/channels/${S.channelId}`);
    expect(disabled.status).toBe(200);
    expect(disabled.body.row.status).toBe("disabled");

    const blocked = await webhook(
      S.channelId,
      { from: "ada@customer.test", subject: "Disabled", text: "x", emailId: `dis-${suffix}` },
      { secret: S.secret }
    );
    expect(blocked.status).toBe(410);
    expect((await S.owner.post(`/api/manage/channels/${S.channelId}/test-email`)).status).toBe(400);
    expect((await S.owner.post(`/api/manage/channels/${S.channelId}/sync`)).status).toBe(400);

    // History is preserved and list still shows the soft-disabled channel.
    const detail = await S.owner.get(`/api/tickets/${S.ticketId}`);
    expect(detail.status).toBe(200);
    const listed = await S.owner.get("/api/manage/channels");
    expect(listed.body.rows.find((r: any) => r.id === S.channelId)?.status).toBe("disabled");

    const enabled = await S.owner.patch(`/api/manage/channels/${S.channelId}`, { status: "active" });
    expect(enabled.status).toBe(200);
    expect(enabled.body.row.status).toBe("active");
    const again = await webhook(
      S.channelId,
      {
        from: S.customerEmail,
        subject: "Re: Refund request",
        text: "Follow-up after re-enable",
        emailId: `again-${suffix}`,
        messageId: `<again-${suffix}@customer.test>`,
        headers: [{ name: "In-Reply-To", value: `<inbound-${suffix}-1@customer.test>` }],
      },
      { secret: S.secret }
    );
    expect(again.status).toBe(200);
    expect(again.body.outcome).toBe("reply");
    expect(again.body.ticket?.id).toBe(S.ticketId);
  });
});
