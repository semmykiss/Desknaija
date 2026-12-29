/**
 * Phase 2i - provider-agnostic inbound email channel unit tests (no DB, no network).
 *
 * Covers payload normalisation (generic / Postmark / Mailgun / Resend event),
 * address + header parsing, deterministic idempotency fallback, signature
 * extraction, and the full ingest pipeline (threading by Message-ID,
 * In-Reply-To + References, skip rules, duplicate retries) with injected deps.
 */
import { describe, expect, it } from "vitest";
import {
  INBOUND_SECRET_HEADER,
  extractInboundSecret,
  inboundSecretMatches,
  normalizeHeaders,
  normalizeInboundEmailPayload,
  parseEmailAddress,
  parseInboundBody,
} from "@/lib/channels/email-inbound";
import { normalizeGraphMessage, threadCandidateIds, threadParentId } from "@/lib/channels/graph";
import { ingestMessages, type IngestDeps } from "@/lib/channels/email-ingest";

// ---------------------------------------------------------------------------
// Address + header helpers
// ---------------------------------------------------------------------------

describe("inbound email helpers", () => {
  it("parses display-name addresses and address objects, lowercasing the email", () => {
    expect(parseEmailAddress("Ada Obi <Ada@Customer.NG>")).toEqual({ email: "ada@customer.ng", name: "Ada Obi" });
    expect(parseEmailAddress("\"Ada, Obi\" <ada@customer.ng>")).toEqual({ email: "ada@customer.ng", name: "Ada, Obi" });
    expect(parseEmailAddress("  SIMPLE@Example.NG ")).toEqual({ email: "simple@example.ng", name: null });
    expect(parseEmailAddress({ address: "Ada@Customer.NG", name: "Ada" })).toEqual({ email: "ada@customer.ng", name: "Ada" });
    expect(parseEmailAddress({ emailAddress: { address: "ada@customer.ng", name: "Ada" } })).toEqual({
      email: "ada@customer.ng",
      name: "Ada",
    });
    expect(parseEmailAddress("not-an-email")).toBeNull();
    expect(parseEmailAddress("")).toBeNull();
    expect(parseEmailAddress({ address: "nope" })).toBeNull();
    expect(parseEmailAddress(null)).toBeNull();
  });

  it("normalises headers from objects, [name, value] pairs and {name, value} entries", () => {
    expect(normalizeHeaders({ "Message-ID": "<a@x>", Subject: "Hi" })).toEqual([
      { name: "Message-ID", value: "<a@x>" },
      { name: "Subject", value: "Hi" },
    ]);
    expect(normalizeHeaders([["Message-ID", "<a@x>"], ["In-Reply-To", "<b@x>"]])).toEqual([
      { name: "Message-ID", value: "<a@x>" },
      { name: "In-Reply-To", value: "<b@x>" },
    ]);
    expect(normalizeHeaders([{ Name: "Message-ID", Value: "<a@x>" }, { name: "X-Test", value: ["1", "2"] }])).toEqual([
      { name: "Message-ID", value: "<a@x>" },
      { name: "X-Test", value: "1 2" },
    ]);
    expect(normalizeHeaders(undefined)).toEqual([]);
    expect(normalizeHeaders("junk")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Payload normalisation
// ---------------------------------------------------------------------------

describe("normalizeInboundEmailPayload", () => {
  const opts = { connectionId: "conn-1" };

  it("normalises the generic JSON shape into the shared GraphMessage shape", () => {
    const result = normalizeInboundEmailPayload(
      {
        from: { address: "Ada@Customer.NG", name: "Ada" },
        subject: "Refund please",
        text: "I was charged twice",
        messageId: "<m1@customer.ng>",
        emailId: "evt-123",
        date: "2026-12-18T09:00:00Z",
      },
      opts
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message).toMatchObject({
      id: "evt-123",
      internetMessageId: "m1@customer.ng",
      subject: "Refund please",
      from: { emailAddress: { address: "ada@customer.ng", name: "Ada" } },
      receivedDateTime: "2026-12-18T09:00:00.000Z",
      body: { contentType: "text", content: "I was charged twice" },
    });

    const normalized = normalizeGraphMessage(result.message, ["support@example.ng"]);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.message).toMatchObject({
        externalId: "evt-123",
        internetMessageId: "m1@customer.ng",
        subject: "Refund please",
        fromAddress: "ada@customer.ng",
        fromName: "Ada",
        body: "I was charged twice",
      });
    }
  });

  it("surfaces To/Cc from payload fields and headers for the ticket CC list", () => {
    const result = normalizeInboundEmailPayload(
      {
        from: "ada@customer.ng",
        to: ["support@desknaija.ng"],
        cc: "boss@acme.ng, ops@acme.ng",
        subject: "Group thread",
        text: "Hello all",
        messageId: "<group@customer.ng>",
      },
      opts
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const normalized = normalizeGraphMessage(result.message, ["support@desknaija.ng"]);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.message.toAddresses).toEqual(["support@desknaija.ng"]);
      expect(normalized.message.ccAddresses).toEqual(["boss@acme.ng", "ops@acme.ng"]);
    }

    const headered = normalizeInboundEmailPayload(
      {
        from: "ada@customer.ng",
        subject: "Headers win",
        text: "Hi",
        headers: { To: "support@desknaija.ng", Cc: "boss@acme.ng" },
      },
      opts
    );
    expect(headered.ok).toBe(true);
    if (headered.ok) {
      const viaHeaders = normalizeGraphMessage(headered.message, ["support@desknaija.ng"]);
      expect(viaHeaders.ok).toBe(true);
      if (viaHeaders.ok) {
        expect(viaHeaders.message.toAddresses).toEqual(["support@desknaija.ng"]);
        expect(viaHeaders.message.ccAddresses).toEqual(["boss@acme.ng"]);
      }
    }
  });

  it("falls back to the Message-ID when no provider id is present", () => {
    const result = normalizeInboundEmailPayload(
      { from: "ada@customer.ng", subject: "Hi", text: "Hello", messageId: "<only-msgid@customer.ng>" },
      opts
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.id).toBe("msgid:only-msgid@customer.ng");
    expect(result.message.internetMessageId).toBe("only-msgid@customer.ng");
  });

  it("converts HTML-only bodies to text and accepts HTML inside the generic shape", () => {
    const result = normalizeInboundEmailPayload(
      {
        from: "ada@customer.ng",
        subject: "HTML mail",
        html: "<html><body><style>p{color:red}</style><p>Hello &amp; welcome</p><p>Line two<br>third</p><script>alert(1)</script></body></html>",
        messageId: "<html@customer.ng>",
      },
      opts
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.body).toEqual({ contentType: "html", content: expect.stringContaining("<p>Hello") });
    const normalized = normalizeGraphMessage(result.message);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) expect(normalized.message.body).toBe("Hello & welcome\nLine two\nthird");
  });

  it("prefers plain text over HTML when both are present", () => {
    const result = normalizeInboundEmailPayload(
      { from: "ada@customer.ng", subject: "Both", text: "plain wins", html: "<p>html loses</p>" },
      opts
    );
    expect(result.ok && result.message.body).toEqual({ contentType: "text", content: "plain wins" });
  });

  it("normalises a Postmark-style inbound payload with headers and threading", () => {
    const result = normalizeInboundEmailPayload(
      {
        FromFull: { Email: "Ada@Customer.NG", Name: "Ada" },
        Subject: "Re: Refund",
        TextBody: "Still waiting",
        HtmlBody: "<p>Still waiting</p>",
        MessageID: "postmark-uuid-1",
        Date: "Tue, 18 Dec 2026 09:00:00 +0100",
        Headers: [
          { Name: "Message-ID", Value: "<postmark-msg@customer.ng>" },
          { Name: "In-Reply-To", Value: "<reply-parent@desknaija.local>" },
          { Name: "References", Value: "<root@customer.ng> <reply-parent@desknaija.local>" },
        ],
      },
      opts
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.id).toBe("postmark-uuid-1");
    expect(result.message.internetMessageId).toBe("postmark-msg@customer.ng");
    expect(result.message.receivedDateTime).toBe("2026-12-18T08:00:00.000Z");
    const normalized = normalizeGraphMessage(result.message);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.message.body).toBe("Still waiting");
      expect(normalized.message.inReplyTo).toBe("reply-parent@desknaija.local");
      expect(normalized.message.references).toEqual(["root@customer.ng", "reply-parent@desknaija.local"]);
      expect(threadParentId(normalized.message)).toBe("reply-parent@desknaija.local");
    }
  });

  it("normalises a Mailgun-style payload with [name, value] message-headers", () => {
    const result = normalizeInboundEmailPayload(
      {
        from: "Ada <ada@customer.ng>",
        subject: "Need help",
        "body-plain": "Plain body",
        "body-html": "<b>HTML body</b>",
        "message-headers": [
          ["Message-Id", "<mailgun-msg@customer.ng>"],
          ["In-Reply-To", "<parent@desknaija.local>"],
          ["References", "<root@customer.ng> <parent@desknaija.local>"],
          ["Auto-Submitted", "auto-replied"],
        ],
        timestamp: 1797584400,
      },
      opts
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.internetMessageId).toBe("mailgun-msg@customer.ng");
    expect(result.message.id).toBe("msgid:mailgun-msg@customer.ng");
    const normalized = normalizeGraphMessage(result.message);
    expect(normalized).toMatchObject({ ok: false, reason: "auto_reply" });
  });

  it("normalises a Resend email.received event envelope", () => {
    const result = normalizeInboundEmailPayload(
      {
        type: "email.received",
        created_at: "2026-12-18T10:00:00.000Z",
        data: {
          email_id: "resend-email-1",
          message_id: "resend-message-id",
          from: "Ada <ada@customer.ng>",
          subject: "Resend inbound",
          text: "Hello from Resend",
          headers: {
            "message-id": "<resend-msg@customer.ng>",
            "in-reply-to": "<parent@desknaija.local>",
            references: "<root@customer.ng> <parent@desknaija.local>",
          },
        },
      },
      opts
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.id).toBe("resend-email-1");
    expect(result.message.internetMessageId).toBe("resend-msg@customer.ng");
    expect(result.message.subject).toBe("Resend inbound");
    const normalized = normalizeGraphMessage(result.message);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.message.inReplyTo).toBe("parent@desknaija.local");
      expect(normalized.message.references).toEqual(["root@customer.ng", "parent@desknaija.local"]);
    }
  });

  it("derives a deterministic fallback id for duplicates and changes it with content", () => {
    const base = {
      from: "ada@customer.ng",
      subject: "No ids",
      text: "Hello",
      date: "2026-12-18T09:00:00Z",
    };
    const a = normalizeInboundEmailPayload(base, opts);
    const b = normalizeInboundEmailPayload({ ...base }, opts);
    const c = normalizeInboundEmailPayload({ ...base, text: "Different" }, opts);
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (!a.ok || !b.ok || !c.ok) return;
    expect(a.message.id).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(a.message.internetMessageId).toBeNull();
    expect(a.message.id).toBe(b.message.id);
    expect(c.message.id).not.toBe(a.message.id);
  });

  it("rejects non-objects and payloads without a valid sender", () => {
    expect(normalizeInboundEmailPayload(null, opts)).toEqual({ ok: false, reason: "invalid_payload" });
    expect(normalizeInboundEmailPayload([], opts)).toEqual({ ok: false, reason: "invalid_payload" });
    expect(normalizeInboundEmailPayload("text", opts)).toEqual({ ok: false, reason: "invalid_payload" });
    expect(normalizeInboundEmailPayload({ subject: "x", text: "y" }, opts)).toEqual({ ok: false, reason: "no_sender" });
    expect(normalizeInboundEmailPayload({ from: "not-an-email", subject: "x" }, opts)).toEqual({
      ok: false,
      reason: "no_sender",
    });
  });

  it("defaults missing subject and body without throwing", () => {
    const result = normalizeInboundEmailPayload({ from: "ada@customer.ng", messageId: "<m@x.ng>" }, opts);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.subject).toBe("(no subject)");
    expect(result.message.receivedDateTime).toBeNull();
    const normalized = normalizeGraphMessage(result.message);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) expect(normalized.message.body).toBe("(empty message)");
  });
});

// ---------------------------------------------------------------------------
// Secret handling
// ---------------------------------------------------------------------------

describe("inbound secret handling", () => {
  it("reads the secret from the header or the query string, preferring the header", () => {
    const header = new Request("http://localhost/api/inbound/email/abc", {
      method: "POST",
      headers: { [INBOUND_SECRET_HEADER]: "  header-secret  " },
    });
    expect(extractInboundSecret(header)).toBe("header-secret");

    const query = new Request("http://localhost/api/inbound/email/abc?secret=query-secret", { method: "POST" });
    expect(extractInboundSecret(query)).toBe("query-secret");

    const both = new Request("http://localhost/api/inbound/email/abc?secret=query-secret", {
      method: "POST",
      headers: { [INBOUND_SECRET_HEADER]: "header-secret" },
    });
    expect(extractInboundSecret(both)).toBe("header-secret");

    const none = new Request("http://localhost/api/inbound/email/abc", { method: "POST" });
    expect(extractInboundSecret(none)).toBeNull();
  });

  it("compares secrets exactly and fails closed on empty values", () => {
    expect(inboundSecretMatches("inb_abc", "inb_abc")).toBe(true);
    expect(inboundSecretMatches("inb_abc", "inb_abd")).toBe(false);
    expect(inboundSecretMatches("inb_abc", "inb_abcd")).toBe(false);
    expect(inboundSecretMatches(null, "inb_abc")).toBe(false);
    expect(inboundSecretMatches("", "")).toBe(false);
    expect(inboundSecretMatches("inb_abc", null)).toBe(false);
  });

  it("parses JSON bodies and returns null for malformed input", () => {
    expect(parseInboundBody('{"from":"a@b.ng"}')).toEqual({ from: "a@b.ng" });
    expect(parseInboundBody("{not json")).toBeNull();
    expect(parseInboundBody("")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Shared ingestion pipeline with normalised inbound payloads
// ---------------------------------------------------------------------------

function makeDeps() {
  const claimed = new Set<string>();
  const internetToTicket = new Map<string, string>();
  const externalToInternet = new Map<string, string | null>();
  const log: string[] = [];
  let created = 0;

  const deps: IngestDeps = {
    async findTicketForMessage({ parentMessageId, candidateMessageIds }) {
      const ids = [...new Set([parentMessageId, ...(candidateMessageIds ?? [])].filter((v): v is string => Boolean(v)))];
      for (const id of ids) {
        const ticketId = internetToTicket.get(id);
        if (ticketId) return ticketId;
      }
      return null;
    },
    async claimMessage({ message }) {
      if (claimed.has(message.externalId)) return false;
      claimed.add(message.externalId);
      externalToInternet.set(message.externalId, message.internetMessageId);
      return true;
    },
    async completeMessage({ externalId, ticketId, status }) {
      log.push(`complete:${externalId}:${ticketId ?? "none"}:${status}`);
      const internetId = externalToInternet.get(externalId);
      if (internetId && ticketId) internetToTicket.set(internetId, ticketId);
    },
    async findOrCreateCustomer({ email, name }) {
      return { id: `cust-${email}`, name: name || email.split("@")[0], email };
    },
    async createTicket({ subject }) {
      created += 1;
      const id = `ticket-${created}`;
      log.push(`create:${subject}`);
      return { id, number: created };
    },
    async addCustomerReply({ ticketId, body }) {
      log.push(`reply:${ticketId}:${body}`);
    },
  };
  return { deps, log };
}

describe("ingestMessages with inbound email payloads", () => {
  const connection = { id: "conn-1", tenantId: "tenant-1", address: "support@example.ng", config: {} };
  const opts = { connectionId: "conn-1" };

  function message(payload: unknown): ReturnType<typeof normalizeInboundEmailPayload> & { ok: true } {
    const result = normalizeInboundEmailPayload(payload, opts);
    if (!result.ok) throw new Error(`normalize failed: ${result.reason}`);
    return result;
  }

  it("creates a ticket, threads replies via In-Reply-To, and threads a reply via References only", async () => {
    const { deps, log } = makeDeps();
    const messages = [
      // original
      message({
        from: "Ada <ada@customer.ng>",
        subject: "Refund please",
        text: "I was charged twice",
        messageId: "<m1@customer.ng>",
        emailId: "evt-1",
      }).message,
      // direct reply to the original
      message({
        from: "Ada <ada@customer.ng>",
        subject: "Re: Refund please",
        text: "Any update?",
        messageId: "<m2@customer.ng>",
        emailId: "evt-2",
        headers: [{ name: "In-Reply-To", value: "<m1@customer.ng>" }],
      }).message,
      // reply whose In-Reply-To points at an outbound message we never stored;
      // References still cites the original so it must thread.
      message({
        from: "Ada <ada@customer.ng>",
        subject: "Re: Refund please",
        text: "Still waiting",
        messageId: "<m3@customer.ng>",
        emailId: "evt-3",
        headers: [
          { name: "In-Reply-To", value: "<outbound-unknown@desknaija.local>" },
          { name: "References", value: "<m1@customer.ng> <outbound-unknown@desknaija.local>" },
        ],
      }).message,
    ];

    const summary = await ingestMessages(connection, messages, deps);
    expect(summary).toMatchObject({ fetched: 3, processed: 3, created: 1, replies: 2, skipped: 0, failed: 0 });
    expect(log.filter((l) => l.startsWith("create:"))).toEqual(["create:Refund please"]);
    expect(log.filter((l) => l.startsWith("reply:"))).toEqual([
      "reply:ticket-1:Any update?",
      "reply:ticket-1:Still waiting",
    ]);
  });

  it("treats provider retries of the same payload as duplicates (no second ticket)", async () => {
    const { deps, log } = makeDeps();
    const result = message({
      from: "ada@customer.ng",
      subject: "Duplicate test",
      text: "once only",
      messageId: "<dup@customer.ng>",
      emailId: "evt-dup",
    });
    const first = await ingestMessages(connection, [result.message], deps);
    const second = await ingestMessages(connection, [result.message], deps);
    expect(first).toMatchObject({ created: 1, skipped: 0 });
    expect(second).toMatchObject({ created: 0, processed: 0, skipped: 1 });
    expect(second.reasons.duplicate).toBe(1);
    expect(log.filter((l) => l.startsWith("create:"))).toHaveLength(1);
  });

  it("dedupes payloads without provider ids or Message-IDs via the deterministic hash", async () => {
    const { deps } = makeDeps();
    const payload = { from: "ada@customer.ng", subject: "No ids", text: "Hello", date: "2026-12-18T09:00:00Z" };
    const first = await ingestMessages(connection, [message(payload).message], deps);
    const second = await ingestMessages(connection, [message(payload).message], deps);
    expect(first.created).toBe(1);
    expect(second.reasons.duplicate).toBe(1);
  });

  it("skips own-mailbox echoes and auto-replies forwarded as inbound payloads", async () => {
    const { deps, log } = makeDeps();
    const messages = [
      message({ from: "Support <support@example.ng>", subject: "Echo", text: "our own mail", messageId: "<echo@x.ng>" }).message,
      message({
        from: "ada@customer.ng",
        subject: "Out of office",
        text: "I am away",
        messageId: "<ooo@customer.ng>",
        headers: [{ name: "Auto-Submitted", value: "auto-replied" }],
      }).message,
    ];
    const summary = await ingestMessages(connection, messages, deps);
    expect(summary).toMatchObject({ processed: 0, skipped: 2 });
    expect(summary.reasons).toMatchObject({ own_message: 1, auto_reply: 1 });
    expect(log).toEqual([]);
  });

  it("exposes candidate ids in priority order for References fallback", () => {
    const result = message({
      from: "ada@customer.ng",
      subject: "Refs",
      text: "x",
      headers: [
        { name: "In-Reply-To", value: "<direct@customer.ng>" },
        { name: "References", value: "<root@customer.ng> <mid@customer.ng>" },
      ],
    });
    const normalized = normalizeGraphMessage(result.message);
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(threadParentId(normalized.message)).toBe("direct@customer.ng");
    expect(threadCandidateIds(normalized.message)).toEqual(["direct@customer.ng", "mid@customer.ng", "root@customer.ng"]);
  });
});
