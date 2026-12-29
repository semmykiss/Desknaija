/**
 * Phase 2a — Microsoft Graph email channel unit tests (no DB, no network).
 */
import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  encryptionConfigured,
  isEncryptedSecret,
  safeEqual,
  secretHint,
  SecretError,
} from "@/lib/crypto/secrets";
import {
  clearGraphTokenCache,
  createGraphSubscription,
  getGraphAccessToken,
  graphDeltaPath,
  htmlToText,
  listGraphDelta,
  normalizeGraphMessage,
  normalizeMessageId,
  parseAddressList,
  resolveGraphConfig,
  sendGraphMail,
  threadParentId,
  type FetchLike,
  type GraphConfig,
  type GraphMessage,
} from "@/lib/channels/graph";
import { ingestMessages, type IngestDeps } from "@/lib/channels/email-ingest";

const KEYED = { APP_ENCRYPTION_KEY: "unit-test-master-key-material" };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const CONFIG: GraphConfig = {
  tenantId: "tenant-1",
  clientId: "client-1",
  clientSecret: "super-secret",
  mailbox: "support@example.ng",
};

// ---------------------------------------------------------------------------
// Secret encryption
// ---------------------------------------------------------------------------

describe("secret encryption at rest", () => {
  it("round-trips a secret and never exposes plaintext in the ciphertext", () => {
    const plain = "graph-client-secret-value-123";
    const sealed = encryptSecret(plain, KEYED);
    expect(sealed.startsWith("enc:v1:")).toBe(true);
    expect(sealed).not.toContain(plain);
    expect(isEncryptedSecret(sealed)).toBe(true);
    expect(decryptSecret(sealed, KEYED)).toBe(plain);
  });

  it("uses a fresh salt/IV so the same secret seals differently", () => {
    const a = encryptSecret("same-secret", KEYED);
    const b = encryptSecret("same-secret", KEYED);
    expect(a).not.toBe(b);
    expect(decryptSecret(a, KEYED)).toBe("same-secret");
    expect(decryptSecret(b, KEYED)).toBe("same-secret");
  });

  it("fails closed on missing key, wrong key and tampered ciphertext", () => {
    expect(encryptionConfigured({})).toBe(false);
    expect(() => encryptSecret("x", {})).toThrow(SecretError);
    const sealed = encryptSecret("secret-value", KEYED);
    expect(() => decryptSecret(sealed, { APP_ENCRYPTION_KEY: "another-key" })).toThrow(SecretError);
    // Flip a character in the ciphertext payload.
    const parts = sealed.split(":");
    const ct = parts[parts.length - 1];
    const flipped = ct.slice(0, 4) + (ct[4] === "A" ? "B" : "A") + ct.slice(5);
    expect(() => decryptSecret([...parts.slice(0, -1), flipped].join(":"), KEYED)).toThrow(SecretError);
    expect(() => decryptSecret("not-encrypted", KEYED)).toThrow(SecretError);
  });

  it("masks to the last four characters and compares secrets in constant time", () => {
    expect(secretHint("abcdef123456")).toBe("••••3456");
    expect(secretHint("abc")).toBe("••••");
    expect(secretHint(null)).toBeNull();
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "abc")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// HTML + message normalization
// ---------------------------------------------------------------------------

describe("Graph message normalization", () => {
  it("converts HTML mail to readable text (entities, line breaks, style/script dropped)", () => {
    const html =
      "<html><head><style>p{color:red}</style></head><body><p>Hello &amp; welcome</p><p>Line&nbsp;two<br>third</p><script>alert(1)</script></body></html>";
    const text = htmlToText(html);
    expect(text).toBe("Hello & welcome\nLine two\nthird");
    expect(htmlToText("<p>See &lt;docs&gt; &quot;now&quot; &#39;ok&#39;</p>")).toBe("See <docs> \"now\" 'ok'");
  });

  it("normalizes Message-IDs without angle brackets and threads on In-Reply-To first", () => {
    expect(normalizeMessageId(" <abc@mail> ")).toBe("abc@mail");
    expect(normalizeMessageId("<<double>>")).toBe("double");
    expect(normalizeMessageId("   ")).toBeNull();

    const result = normalizeGraphMessage({
      id: "g-1",
      internetMessageId: "<msg-1@customer.ng>",
      conversationId: "conv-1",
      subject: "Re: Refund",
      from: { emailAddress: { address: "Ada@Customer.NG", name: "Ada" } },
      body: { contentType: "html", content: "<p>Please help</p>" },
      receivedDateTime: "2026-12-18T09:00:00Z",
      internetMessageHeaders: [
        { name: "In-Reply-To", value: "<parent@desknaija.local>" },
        { name: "References", value: "<root@desknaija.local> <parent@desknaija.local>" },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const m = result.message;
    expect(m.fromAddress).toBe("ada@customer.ng");
    expect(m.fromName).toBe("Ada");
    expect(m.body).toBe("Please help");
    expect(m.internetMessageId).toBe("msg-1@customer.ng");
    expect(m.inReplyTo).toBe("parent@desknaija.local");
    expect(m.references).toEqual(["root@desknaija.local", "parent@desknaija.local"]);
    expect(threadParentId(m)).toBe("parent@desknaija.local");
    expect(m.receivedAt?.toISOString()).toBe("2026-12-18T09:00:00.000Z");
    expect(m.toAddresses).toEqual([]);
    expect(m.ccAddresses).toEqual([]);
  });

  it("captures To/Cc from structured recipients and falls back to headers", () => {
    const structured = normalizeGraphMessage({
      id: "g-rc",
      from: { emailAddress: { address: "ada@customer.ng" } },
      body: { contentType: "text", content: "Body" },
      toRecipients: [
        { emailAddress: { address: "support@desknaija.ng" } },
        { emailAddress: { address: "Ada@Customer.NG" } },
      ],
      ccRecipients: [{ emailAddress: { address: "BOSS@Acme.NG" } }],
    });
    expect(structured.ok).toBe(true);
    if (structured.ok) {
      expect(structured.message.toAddresses).toEqual(["support@desknaija.ng", "ada@customer.ng"]);
      expect(structured.message.ccAddresses).toEqual(["boss@acme.ng"]);
    }

    const headerFallback = normalizeGraphMessage({
      id: "g-hdr",
      from: { emailAddress: { address: "ada@customer.ng" } },
      body: { contentType: "text", content: "Body" },
      internetMessageHeaders: [
        { name: "To", value: "support@desknaija.ng <support@desknaija.ng>, ada@customer.ng" },
        { name: "Cc", value: "boss@acme.ng; ops@acme.ng" },
      ],
    });
    expect(headerFallback.ok).toBe(true);
    if (headerFallback.ok) {
      expect(headerFallback.message.toAddresses).toEqual(["support@desknaija.ng"]);
      expect(headerFallback.message.ccAddresses).toEqual(["boss@acme.ng", "ops@acme.ng"]);
    }
  });

  it("parseAddressList pulls emails out of mixed address lists", () => {
    expect(parseAddressList("Ada <ada@x.ng>, support@y.ng;BOSS@acme.ng")).toEqual([
      "ada@x.ng",
      "support@y.ng",
      "boss@acme.ng",
    ]);
    expect(parseAddressList(null)).toEqual([]);
    expect(parseAddressList("no emails here")).toEqual([]);
  });

  it("falls back to the last References id when In-Reply-To is missing", () => {
    const result = normalizeGraphMessage({
      id: "g-2",
      from: { emailAddress: { address: "ada@customer.ng" } },
      body: { contentType: "text", content: "Body" },
      internetMessageHeaders: [{ name: "references", value: "<a@x> <b@x>" }],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.message.inReplyTo).toBeNull();
      expect(threadParentId(result.message)).toBe("b@x");
    }
  });

  it("skips drafts, missing senders, own mailbox echo, auto-replies and daemons", () => {
    const base: GraphMessage = {
      id: "g",
      from: { emailAddress: { address: "ada@customer.ng" } },
      body: { contentType: "text", content: "hi" },
    };
    expect(normalizeGraphMessage({ ...base, id: "", isDraft: false })).toEqual({ ok: false, reason: "no_id" });
    expect(normalizeGraphMessage({ ...base, isDraft: true })).toEqual({ ok: false, reason: "draft" });
    expect(normalizeGraphMessage({ ...base, from: undefined })).toEqual({ ok: false, reason: "no_sender" });
    expect(normalizeGraphMessage({ ...base, from: { emailAddress: { address: "SUPPORT@example.ng" } } }, ["support@example.ng"])).toEqual({
      ok: false,
      reason: "own_message",
    });
    expect(
      normalizeGraphMessage({ ...base, internetMessageHeaders: [{ name: "Auto-Submitted", value: "auto-replied" }] })
    ).toEqual({ ok: false, reason: "auto_reply" });
    expect(normalizeGraphMessage({ ...base, internetMessageHeaders: [{ name: "X-Auto-Response-Suppress", value: "All" }] })).toEqual({
      ok: false,
      reason: "auto_reply",
    });
    expect(normalizeGraphMessage({ ...base, from: { emailAddress: { address: "postmaster@customer.ng" } } })).toEqual({
      ok: false,
      reason: "auto_reply",
    });
  });

  it("uses bodyPreview when the body is empty", () => {
    const result = normalizeGraphMessage({
      id: "g-3",
      from: { emailAddress: { address: "ada@customer.ng" } },
      body: { contentType: "text", content: "" },
      bodyPreview: "Preview text",
    });
    expect(result.ok && result.message.body).toBe("Preview text");
  });
});

// ---------------------------------------------------------------------------
// Configuration resolution
// ---------------------------------------------------------------------------

describe("Graph configuration resolution", () => {
  const env = {
    GRAPH_TENANT_ID: "env-tenant",
    GRAPH_CLIENT_ID: "env-client",
    GRAPH_CLIENT_SECRET: "env-secret",
    GRAPH_MAILBOX: "env@example.ng",
  };

  it("prefers per-connection values and falls back to deployment env", () => {
    expect(
      resolveGraphConfig(
        { address: "conn@example.ng", config: { tenantId: "conn-tenant", clientId: "conn-client" }, secret: "conn-secret" },
        env
      )
    ).toEqual({ tenantId: "conn-tenant", clientId: "conn-client", clientSecret: "conn-secret", mailbox: "conn@example.ng" });

    const mixed = resolveGraphConfig({ address: "conn@example.ng", config: { tenantId: "" } }, env);
    expect(mixed).toMatchObject({ tenantId: "env-tenant", clientId: "env-client", clientSecret: "env-secret", mailbox: "conn@example.ng" });
  });

  it("returns null when any required credential is missing", () => {
    expect(resolveGraphConfig({ address: "conn@example.ng", config: {} }, {})).toBeNull();
    expect(resolveGraphConfig({ address: "", config: {} }, env)).toEqual({
      tenantId: "env-tenant",
      clientId: "env-client",
      clientSecret: "env-secret",
      mailbox: "env@example.ng",
    });
    expect(resolveGraphConfig({ address: "", config: { tenantId: "t", clientId: "c" }, secret: "s" }, {})).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Graph HTTP client (fake fetch)
// ---------------------------------------------------------------------------

function fakeGraphFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): FetchLike {
  return async (url, init) => handler(url, init ?? {});
}

describe("Graph client with an injected fetch", () => {
  it("caches the client-credentials token and refreshes on 401", async () => {
    clearGraphTokenCache();
    let tokenCalls = 0;
    let sendCalls = 0;
    const fetchImpl = fakeGraphFetch(async (url, init) => {
      if (url.includes("/oauth2/v2.0/token")) {
        tokenCalls += 1;
        const form = new URLSearchParams(String(init.body));
        expect(form.get("grant_type")).toBe("client_credentials");
        expect(form.get("scope")).toBe("https://graph.microsoft.com/.default");
        expect(form.get("client_secret")).toBe("super-secret");
        return jsonResponse({ access_token: `token-${tokenCalls}`, expires_in: 3600 });
      }
      sendCalls += 1;
      const auth = new Headers(init.headers).get("authorization");
      if (auth === "Bearer token-1") return new Response("expired", { status: 401 });
      expect(auth).toBe(`Bearer token-${tokenCalls}`);
      if (init.method === "POST" && url.endsWith("/messages")) {
        return jsonResponse({ id: "draft-1", internetMessageId: "<real-1@outlook.com>" });
      }
      return new Response(null, { status: 202 });
    });

    const first = await getGraphAccessToken(CONFIG, fetchImpl);
    const second = await getGraphAccessToken(CONFIG, fetchImpl);
    expect([first, second]).toEqual(["token-1", "token-1"]);
    expect(tokenCalls).toBe(1);

    const result = await sendGraphMail(CONFIG, { to: "ada@customer.ng", subject: "Hello", body: "Line" }, fetchImpl);
    expect(result.messageId).toBe("real-1@outlook.com");
    expect(sendCalls).toBe(3); // 401, draft create retry, draft send
    expect(tokenCalls).toBe(2); // 401 triggered exactly one refresh
  });

  it("sends through a draft without forbidden Message-ID headers and keeps threading", async () => {
    clearGraphTokenCache();
    const requests: Array<{ url: string; method: string; body: any }> = [];
    const fetchImpl = fakeGraphFetch(async (url, init) => {
      if (url.includes("/oauth2/v2.0/token")) return jsonResponse({ access_token: "tok", expires_in: 3600 });
      const body = init.body ? JSON.parse(String(init.body)) : null;
      requests.push({ url, method: init.method ?? "GET", body });
      if (url.includes("/messages?")) {
        return jsonResponse({ value: [{ id: "parent-1" }] });
      }
      if (url.endsWith("/parent-1/createReply")) {
        return jsonResponse({ id: "draft-1", internetMessageId: "<draft-1@outlook.com>" });
      }
      if (url.endsWith("/messages/draft-1")) {
        return jsonResponse({ id: "draft-1" });
      }
      return new Response(null, { status: 202 });
    });

    const { messageId } = await sendGraphMail(
      CONFIG,
      {
        to: "ada@customer.ng",
        cc: ["boss@acme.ng", "ops@acme.ng"],
        subject: "Re: #42 - Refund",
        body: "We are on it",
        inReplyTo: "<inbound@customer.ng>",
        references: ["<root@desknaija.local>", "<inbound@customer.ng>"],
        messageId: "out-1@desknaija.local",
      },
      fetchImpl
    );

    expect(messageId).toBe("draft-1@outlook.com");
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch?.url).toBe("https://graph.microsoft.com/v1.0/users/support%40example.ng/messages/draft-1");
    expect(patch?.body.subject).toBe("Re: #42 - Refund");
    expect(patch?.body.toRecipients[0].emailAddress.address).toBe("ada@customer.ng");
    expect(patch?.body.ccRecipients.map((r: any) => r.emailAddress.address)).toEqual([
      "boss@acme.ng",
      "ops@acme.ng",
    ]);
    expect(patch?.body.body.contentType).toBe("HTML");
    expect(patch?.body.body.content).toContain("We are on it");
    expect(patch?.body.internetMessageHeaders).toBeUndefined();
    const send = requests.find((r) => r.method === "POST" && r.url.endsWith("/messages/draft-1/send"));
    expect(send?.url).toBe("https://graph.microsoft.com/v1.0/users/support%40example.ng/messages/draft-1/send");
    expect(requests.some((r) => r.url.endsWith("/sendMail"))).toBe(false);
  });

  it("follows @odata.nextLink across pages and returns the deltaLink", async () => {
    clearGraphTokenCache();
    const requested: string[] = [];
    const fetchImpl = fakeGraphFetch(async (url) => {
      if (url.includes("/oauth2/v2.0/token")) return jsonResponse({ access_token: "tok", expires_in: 3600 });
      requested.push(url);
      if (requested.length === 1) {
        expect(url).toBe(`https://graph.microsoft.com/v1.0${graphDeltaPath(CONFIG.mailbox)}`);
        return jsonResponse({
          value: [{ id: "m1" }, { id: "m2" }],
          "@odata.nextLink": "https://graph.microsoft.com/v1.0/users/support%40example.ng/mailFolders('inbox')/messages/delta?$skiptoken=page2",
        });
      }
      return jsonResponse({
        value: [{ id: "m3" }],
        "@odata.deltaLink": "https://graph.microsoft.com/v1.0/users/support%40example.ng/mailFolders('inbox')/messages/delta?$deltatoken=final",
      });
    });

    const result = await listGraphDelta(CONFIG, null, fetchImpl);
    expect(result.pages).toBe(2);
    expect(result.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(result.deltaLink).toContain("$deltatoken=final");
    expect(requested).toHaveLength(2);
  });

  it("creates a change subscription with a clientState and clamps expiry", async () => {
    clearGraphTokenCache();
    let body: any = null;
    const fetchImpl = fakeGraphFetch(async (url, init) => {
      if (url.includes("/oauth2/v2.0/token")) return jsonResponse({ access_token: "tok", expires_in: 3600 });
      body = JSON.parse(String(init.body));
      return jsonResponse({ id: "sub-1", expirationDateTime: body.expirationDateTime });
    });
    const sub = await createGraphSubscription(
      CONFIG,
      { notificationUrl: "https://desk.example.ng/api/channels/graph/notifications", clientState: "state-1", minutes: 99999 },
      fetchImpl
    );
    expect(sub.id).toBe("sub-1");
    expect(body.resource).toBe("/users/support%40example.ng/mailFolders('inbox')/messages");
    expect(body.notificationUrl).toBe("https://desk.example.ng/api/channels/graph/notifications");
    expect(body.lifecycleNotificationUrl).toBe(body.notificationUrl);
    expect(body.clientState).toBe("state-1");
    // Clamped to Graph's 4230-minute maximum for mail subscriptions.
    const minutes = (new Date(body.expirationDateTime).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeLessThanOrEqual(4231);
    expect(minutes).toBeGreaterThan(4200);
  });

  it("throws a descriptive error when Graph rejects a request", async () => {
    clearGraphTokenCache();
    const fetchImpl = fakeGraphFetch(async (url) => {
      if (url.includes("/oauth2/v2.0/token")) return jsonResponse({ access_token: "tok", expires_in: 3600 });
      return new Response(JSON.stringify({ error: { code: "ErrorAccessDenied" } }), { status: 403 });
    });
    await expect(
      sendGraphMail(CONFIG, { to: "ada@customer.ng", subject: "x", body: "y" }, fetchImpl)
    ).rejects.toThrow(/Graph sendMail failed \(403\)/);
  });
});

// ---------------------------------------------------------------------------
// Inbound orchestration (injected deps)
// ---------------------------------------------------------------------------

function makeDeps() {
  const claimed = new Set<string>();
  const messageToTicket = new Map<string, string>();
  const externalToInternet = new Map<string, string | null>();
  const log: string[] = [];
  let created = 0;

  const deps: IngestDeps = {
    async findTicketForMessage({ parentMessageId, candidateMessageIds }) {
      const ids = [...new Set([parentMessageId, ...(candidateMessageIds ?? [])].filter((v): v is string => Boolean(v)))];
      for (const id of ids) {
        const ticketId = messageToTicket.get(id);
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
      if (internetId && ticketId) messageToTicket.set(internetId, ticketId);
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
  return { deps, log, claimed };
}

describe("ingestMessages", () => {
  const connection = { id: "conn-1", tenantId: "tenant-1", address: "support@example.ng", config: {} };

  it("creates a ticket for a new email and threads a reply onto it", async () => {
    const { deps, log } = makeDeps();
    const summary = await ingestMessages(
      connection,
      [
        {
          id: "g-1",
          internetMessageId: "<m1@customer.ng>",
          conversationId: "conv-1",
          subject: "Refund please",
          from: { emailAddress: { address: "ada@customer.ng", name: "Ada" } },
          body: { contentType: "text", content: "I was charged twice" },
        },
        {
          id: "g-2",
          internetMessageId: "<m2@customer.ng>",
          conversationId: "conv-1",
          subject: "Re: Refund please",
          from: { emailAddress: { address: "ada@customer.ng", name: "Ada" } },
          body: { contentType: "text", content: "Any update?" },
          internetMessageHeaders: [{ name: "In-Reply-To", value: "<m1@customer.ng>" }],
        },
      ],
      deps
    );

    expect(summary).toMatchObject({ fetched: 2, processed: 2, created: 1, replies: 1, skipped: 0, failed: 0 });
    expect(log).toEqual([
      "create:Refund please",
      "complete:g-1:ticket-1:processed",
      "reply:ticket-1:Any update?",
      "complete:g-2:ticket-1:processed",
    ]);
  });

  it("is idempotent: replaying the same messages skips them as duplicates", async () => {
    const { deps } = makeDeps();
    const messages: GraphMessage[] = [
      {
        id: "g-1",
        internetMessageId: "<m1@customer.ng>",
        from: { emailAddress: { address: "ada@customer.ng" } },
        body: { contentType: "text", content: "Hello" },
      },
    ];
    const first = await ingestMessages(connection, messages, deps);
    const second = await ingestMessages(connection, messages, deps);
    expect(first.created).toBe(1);
    expect(second).toMatchObject({ processed: 0, skipped: 1 });
    expect(second.reasons.duplicate).toBe(1);
  });

  it("skips own-mailbox echoes, drafts and auto-replies", async () => {
    const { deps, log } = makeDeps();
    const summary = await ingestMessages(
      connection,
      [
        { id: "own", from: { emailAddress: { address: "support@example.ng" } }, body: { contentType: "text", content: "echo" } },
        { id: "draft", isDraft: true, from: { emailAddress: { address: "ada@customer.ng" } }, body: { contentType: "text", content: "draft" } },
        {
          id: "auto",
          from: { emailAddress: { address: "ada@customer.ng" } },
          body: { contentType: "text", content: "OOO" },
          internetMessageHeaders: [{ name: "Auto-Submitted", value: "auto-replied" }],
        },
      ],
      deps
    );
    expect(summary).toMatchObject({ processed: 0, skipped: 3 });
    expect(summary.reasons).toMatchObject({ own_message: 1, draft: 1, auto_reply: 1 });
    expect(log).toEqual([]);
  });

  it("records a failure and keeps processing the remaining messages", async () => {
    const { deps } = makeDeps();
    const originalCreate = deps.createTicket;
    deps.createTicket = async (args) => {
      if (args.subject === "Boom") throw new Error("ticket service exploded");
      return originalCreate(args);
    };
    const summary = await ingestMessages(
      connection,
      [
        { id: "g-1", from: { emailAddress: { address: "a@customer.ng" } }, body: { contentType: "text", content: "1" }, subject: "Boom" },
        { id: "g-2", from: { emailAddress: { address: "b@customer.ng" } }, body: { contentType: "text", content: "2" }, subject: "Fine" },
      ],
      deps
    );
    expect(summary).toMatchObject({ fetched: 2, processed: 1, created: 1, failed: 1 });
    expect(summary.reasons.error).toBe(1);
  });
});
