/**
 * WhatsApp Cloud Phase 2 unit tests (no database, no network).
 *
 * Covers raw-body webhook signature verification, GET verify handshake,
 * payload normalisation, inbound ticket/reply orchestration with duplicate and
 * tenant isolation checks, the server-side 24-hour window, outbound queue
 * orchestration and internal worker auth.
 */
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  firstPhoneNumberId,
  inspectWhatsAppWebhook,
  parseWhatsAppWebhook,
  sha256Hex,
  verifyWhatsAppChallenge,
  verifyWhatsAppSignature,
} from "@/lib/channels/whatsapp-webhook";
import {
  ingestWhatsAppWebhookPayload,
  whatsappSubject,
  type WhatsAppIngestDeps,
  type WhatsAppInboundConnection,
} from "@/lib/channels/whatsapp-inbound";
import {
  assertWhatsAppWindowOpen,
  queueWhatsAppReplyForTicket,
  WHATSAPP_WINDOW_MS,
  whatsappWindowState,
} from "@/lib/channels/whatsapp-outbound";
import { requireWorkerAuth } from "@/lib/channels/worker-auth";

const APP_SECRET = "phase2-test-app-secret";
const VERIFY_TOKEN = "phase2-verify-token";

function sign(body: string, secret = APP_SECRET): string {
  return (
    "sha256=" +
    createHmac("sha256", secret).update(body, "utf8").digest("hex")
  );
}

function webhookPayload(opts: {
  phoneNumberId?: string | null;
  messages?: unknown[];
  statuses?: unknown[];
  contacts?: unknown[];
}) {
  const value: Record<string, unknown> = {
    messaging_product: "whatsapp",
    metadata: {
      display_phone_number: "2348000000000",
      phone_number_id:
        opts.phoneNumberId === undefined ? "phone-1" : opts.phoneNumberId,
    },
    contacts: opts.contacts ?? [],
    messages: opts.messages ?? [],
  };
  if (opts.statuses) value.statuses = opts.statuses;
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [{ field: "messages", value }],
      },
    ],
  });
}

function textMessage(overrides: Record<string, unknown> = {}) {
  return {
    from: "2348012345678",
    id: "wamid.in.1",
    timestamp: "1767225600",
    type: "text",
    text: { body: "Hello desk" },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// GET verification handshake
// ---------------------------------------------------------------------------

describe("verifyWhatsAppChallenge", () => {
  const env = { WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN };

  it("echoes hub.challenge as plain text when mode and token match", () => {
    const params = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": VERIFY_TOKEN,
      "hub.challenge": "challenge-123",
    });
    expect(verifyWhatsAppChallenge(params, env)).toEqual({
      status: 200,
      contentType: "text/plain",
      body: "challenge-123",
    });
  });

  it("rejects wrong tokens, wrong modes and missing challenge", () => {
    const wrongToken = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": "wrong",
      "hub.challenge": "c",
    });
    expect(verifyWhatsAppChallenge(wrongToken, env).status).toBe(403);

    const wrongMode = new URLSearchParams({
      "hub.mode": "unsubscribe",
      "hub.verify_token": VERIFY_TOKEN,
      "hub.challenge": "c",
    });
    expect(verifyWhatsAppChallenge(wrongMode, env).status).toBe(403);

    const noChallenge = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": VERIFY_TOKEN,
    });
    expect(verifyWhatsAppChallenge(noChallenge, env).status).toBe(403);
  });

  it("fails closed when the verify token is not configured", () => {
    const params = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": VERIFY_TOKEN,
      "hub.challenge": "c",
    });
    expect(verifyWhatsAppChallenge(params, {}).status).toBe(503);
  });
});

// ---------------------------------------------------------------------------
// X-Hub-Signature-256 raw body verification
// ---------------------------------------------------------------------------

describe("verifyWhatsAppSignature", () => {
  const rawBody = '{"object":"whatsapp_business_account","entry":[]}';

  it("accepts a valid HMAC-SHA256 over the exact raw body", () => {
    expect(verifyWhatsAppSignature(rawBody, sign(rawBody), APP_SECRET)).toBe(true);
    expect(
      verifyWhatsAppSignature(rawBody, sign(rawBody).toUpperCase().replace("SHA256=", "sha256="), APP_SECRET),
    ).toBe(true);
  });

  it("rejects a tampered body, even whitespace-only changes", () => {
    const signature = sign(rawBody);
    expect(
      verifyWhatsAppSignature(`${rawBody} `, signature, APP_SECRET),
    ).toBe(false);
    expect(
      verifyWhatsAppSignature(
        '{"object":"whatsapp_business_account", "entry":[]}',
        signature,
        APP_SECRET,
      ),
    ).toBe(false);
  });

  it("rejects wrong secrets, missing headers and malformed signatures", () => {
    expect(
      verifyWhatsAppSignature(rawBody, sign(rawBody, "other-secret"), APP_SECRET),
    ).toBe(false);
    expect(verifyWhatsAppSignature(rawBody, null, APP_SECRET)).toBe(false);
    expect(verifyWhatsAppSignature(rawBody, "", APP_SECRET)).toBe(false);
    expect(verifyWhatsAppSignature(rawBody, "sha1=abcd", APP_SECRET)).toBe(false);
    expect(verifyWhatsAppSignature(rawBody, "sha256=zzzz", APP_SECRET)).toBe(false);
    expect(
      verifyWhatsAppSignature(rawBody, `sha256=${"0".repeat(64)}`, APP_SECRET),
    ).toBe(false);
    expect(verifyWhatsAppSignature(rawBody, sign(rawBody), null)).toBe(false);
  });

  it("hashes raw payloads deterministically for inbox dedupe", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("abc")).not.toBe(sha256Hex("abcd"));
  });
});

// ---------------------------------------------------------------------------
// Payload parsing / normalisation
// ---------------------------------------------------------------------------

describe("parseWhatsAppWebhook", () => {
  it("normalises a text message and contact name", () => {
    const raw = webhookPayload({
      messages: [
        textMessage({
          from_user_id: "bsuid-123",
          context: { id: "wamid.parent" },
        }),
      ],
      contacts: [{ wa_id: "2348012345678", profile: { name: "Ada" } }],
    });
    const parsed = parseWhatsAppWebhook(raw);
    expect(parsed.object).toBe("whatsapp_business_account");
    expect(parsed.messageCount).toBe(1);
    expect(firstPhoneNumberId(parsed)).toBe("phone-1");
    const change = parsed.changes[0];
    expect(change.phoneNumberId).toBe("phone-1");
    const message = change.messages[0];
    expect(message).toMatchObject({
      id: "wamid.in.1",
      from: "2348012345678",
      bsuid: "bsuid-123",
      type: "text",
      body: "Hello desk",
      customerName: "Ada",
      replyToExternalId: "wamid.parent",
    });
    expect(message.timestamp?.getTime()).toBe(1767225600 * 1000);
  });

  it("turns interactive replies, locations and unsupported media into safe display bodies", () => {
    const parsed = parseWhatsAppWebhook(
      webhookPayload({
        messages: [
          {
            from: "2348011111111",
            id: "m-interactive",
            timestamp: "1767225600",
            type: "interactive",
            interactive: {
              type: "button_reply",
              button_reply: { id: "1", title: "1 Sales" },
            },
          },
          {
            from: "2348011111111",
            id: "m-location",
            timestamp: "1767225601",
            type: "location",
            location: { latitude: 6.5244, longitude: 3.3792 },
          },
          {
            from: "2348011111111",
            id: "m-image",
            timestamp: "1767225602",
            type: "image",
            image: { id: "media-1", mime_type: "image/jpeg" },
          },
          {
            from: "2348011111111",
            id: "m-video",
            timestamp: "1767225603",
            type: "video",
            video: { id: "media-2" },
          },
        ],
      }),
    );
    const bodies = parsed.changes[0].messages.map((m) => m.body);
    expect(bodies).toEqual([
      "1 Sales",
      "[Location: 6.5244, 3.3792]",
      "[Image: image/jpeg]",
      "[Video]",
    ]);
  });

  it("parses delivery statuses without treating them as messages", () => {
    const parsed = parseWhatsAppWebhook(
      webhookPayload({
        statuses: [
          {
            id: "wamid.out.1",
            status: "DELIVERED",
            timestamp: "1767225600",
            recipient_id: "2348012345678",
          },
          { id: "", status: "read" },
        ],
      }),
    );
    expect(parsed.messageCount).toBe(0);
    expect(parsed.statusCount).toBe(1);
    expect(parsed.changes[0].statuses[0]).toMatchObject({
      id: "wamid.out.1",
      status: "delivered",
      recipientId: "2348012345678",
    });
  });

  it("rejects malformed and empty bodies with a 400 ServiceError", () => {
    expect(() => parseWhatsAppWebhook("{not json")).toThrow(/valid JSON/);
    try {
      parseWhatsAppWebhook("[]");
    } catch (error) {
      expect((error as { status?: number }).status).toBe(400);
    }
    expect(() => inspectWhatsAppWebhook("   ")).toThrow(/empty/);
  });
});

// ---------------------------------------------------------------------------
// Inbound ingestion orchestration (duplicates, tenant routing, failures)
// ---------------------------------------------------------------------------

function makeIngestHarness(opts: {
  connections: Record<string, WhatsAppInboundConnection>;
}) {
  const claimed = new Set<string>();
  const activeTickets = new Map<string, { id: string }>();
  const createdTickets: Array<Record<string, unknown>> = [];
  const replies: Array<Record<string, unknown>> = [];
  const completed: Array<Record<string, unknown>> = [];

  const deps: WhatsAppIngestDeps = {
    resolveConnection: vi.fn(async (phoneNumberId: string) => {
      return opts.connections[phoneNumberId] ?? null;
    }),
    claimInboundMessage: vi.fn(async ({ connectionId, message }) => {
      const key = `${connectionId}:${message.id}`;
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    }),
    completeInboundMessage: vi.fn(async (args) => {
      completed.push(args);
    }),
    findActiveTicketForContact: vi.fn(async ({ connectionId, waId }) => {
      return activeTickets.get(`${connectionId}:${waId}`) ?? null;
    }),
    findOrCreateCustomer: vi.fn(async ({ waId }) => ({
      id: `customer-${waId}`,
      name: "Ada",
    })),
    createTicket: vi.fn(async (args) => {
      const ticket = { id: `ticket-${createdTickets.length + 1}`, number: createdTickets.length + 1 };
      createdTickets.push(args);
      activeTickets.set(`${args.connectionId}:${args.waId}`, { id: ticket.id });
      return ticket;
    }),
    addCustomerReply: vi.fn(async (args) => {
      replies.push(args);
    }),
  };

  return { deps, createdTickets, replies, completed, activeTickets };
}

const CONNECTION_A: WhatsAppInboundConnection = {
  id: "conn-a",
  tenantId: "tenant-a",
  phoneNumberId: "phone-a",
  whatsappEnabled: true,
};
const CONNECTION_B: WhatsAppInboundConnection = {
  id: "conn-b",
  tenantId: "tenant-b",
  phoneNumberId: "phone-b",
  whatsappEnabled: true,
};

describe("ingestWhatsAppWebhookPayload", () => {
  it("creates a ticket for a first inbound message and routes by phone_number_id", async () => {
    const h = makeIngestHarness({
      connections: { "phone-a": CONNECTION_A, "phone-b": CONNECTION_B },
    });
    const payloadA = parseWhatsAppWebhook(
      webhookPayload({
        phoneNumberId: "phone-a",
        messages: [textMessage({ id: "msg-a1" })],
        contacts: [{ wa_id: "2348012345678", profile: { name: "Ada" } }],
      }),
    );
    const summaryA = await ingestWhatsAppWebhookPayload(payloadA, h.deps);
    expect(summaryA).toMatchObject({ messages: 1, processed: 1, created: 1, replies: 0 });
    expect(h.createdTickets[0]).toMatchObject({
      tenantId: "tenant-a",
      connectionId: "conn-a",
      phoneNumberId: "phone-a",
      waId: "2348012345678",
      customerId: "customer-2348012345678",
    });
    expect(h.completed[0]).toMatchObject({
      tenantId: "tenant-a",
      connectionId: "conn-a",
      ticketId: "ticket-1",
      status: "processed",
    });

    // A second tenant's phone number must never reuse tenant A's ticket or ids.
    const payloadB = parseWhatsAppWebhook(
      webhookPayload({
        phoneNumberId: "phone-b",
        messages: [textMessage({ id: "msg-b1", from: "2348099999999" })],
      }),
    );
    const summaryB = await ingestWhatsAppWebhookPayload(payloadB, h.deps);
    expect(summaryB).toMatchObject({ messages: 1, processed: 1, created: 1 });
    expect(h.createdTickets[1]).toMatchObject({
      tenantId: "tenant-b",
      connectionId: "conn-b",
    });
    expect(h.createdTickets[1].tenantId).not.toBe(h.createdTickets[0].tenantId);
  });

  it("adds a reply to the active ticket on a later message", async () => {
    const h = makeIngestHarness({ connections: { "phone-a": CONNECTION_A } });
    const first = parseWhatsAppWebhook(
      webhookPayload({ phoneNumberId: "phone-a", messages: [textMessage({ id: "m1" })] }),
    );
    const second = parseWhatsAppWebhook(
      webhookPayload({
        phoneNumberId: "phone-a",
        messages: [textMessage({ id: "m2", text: { body: "Still there?" } })],
      }),
    );
    await ingestWhatsAppWebhookPayload(first, h.deps);
    const summary = await ingestWhatsAppWebhookPayload(second, h.deps);
    expect(summary).toMatchObject({ processed: 1, created: 0, replies: 1 });
    expect(h.replies).toHaveLength(1);
    expect(h.replies[0]).toMatchObject({
      tenantId: "tenant-a",
      ticketId: "ticket-1",
      body: "Still there?",
    });
  });

  it("absorbs Meta retries and duplicate message ids without a second ticket or reply", async () => {
    const h = makeIngestHarness({ connections: { "phone-a": CONNECTION_A } });
    const payload = parseWhatsAppWebhook(
      webhookPayload({ phoneNumberId: "phone-a", messages: [textMessage({ id: "dup-1" })] }),
    );
    const first = await ingestWhatsAppWebhookPayload(payload, h.deps);
    const second = await ingestWhatsAppWebhookPayload(payload, h.deps);
    const third = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        webhookPayload({ phoneNumberId: "phone-a", messages: [textMessage({ id: "dup-1" })] }),
      ),
      h.deps,
    );
    expect(first).toMatchObject({ created: 1, duplicates: 0 });
    expect(second).toMatchObject({ processed: 0, duplicates: 1, created: 0, replies: 0 });
    expect(third).toMatchObject({ processed: 0, duplicates: 1 });
    expect(h.createdTickets).toHaveLength(1);
    expect(h.replies).toHaveLength(0);
  });

  it("skips unknown, ambiguous/disabled and missing phone_number_id changes", async () => {
    const disabled: WhatsAppInboundConnection = {
      ...CONNECTION_A,
      id: "conn-disabled",
      phoneNumberId: "phone-disabled",
      whatsappEnabled: false,
    };
    const h = makeIngestHarness({
      connections: { "phone-a": CONNECTION_A, "phone-disabled": disabled },
    });

    const unknown = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        webhookPayload({ phoneNumberId: "unknown", messages: [textMessage({ id: "u1" })] }),
      ),
      h.deps,
    );
    expect(unknown).toMatchObject({ messages: 1, processed: 0, skipped: 1 });
    expect(unknown.reasons.unknown_connection).toBe(1);

    const off = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        webhookPayload({ phoneNumberId: "phone-disabled", messages: [textMessage({ id: "d1" })] }),
      ),
      h.deps,
    );
    expect(off).toMatchObject({ messages: 1, processed: 0, skipped: 1 });
    expect(off.reasons.feature_disabled).toBe(1);

    const missing = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        webhookPayload({ phoneNumberId: null, messages: [textMessage({ id: "x1" })] }),
      ),
      h.deps,
    );
    expect(missing).toMatchObject({ messages: 1, processed: 0, skipped: 1 });
    expect(missing.reasons.missing_phone_number_id).toBe(1);
    expect(h.createdTickets).toHaveLength(0);
  });

  it("records a failed message and keeps processing the rest of the batch", async () => {
    const h = makeIngestHarness({ connections: { "phone-a": CONNECTION_A } });
    const originalCreate = h.deps.createTicket;
    h.deps.createTicket = vi.fn(async (args) => {
      if (args.waId === "2348000000001") throw new Error("simulated failure");
      return originalCreate(args);
    });
    const summary = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        webhookPayload({
          phoneNumberId: "phone-a",
          messages: [
            textMessage({ id: "fail-1", from: "2348000000001" }),
            textMessage({ id: "ok-1", from: "2348000000002" }),
          ],
        }),
      ),
      h.deps,
    );
    expect(summary).toMatchObject({ messages: 2, processed: 1, created: 1, failed: 1 });
    expect(h.completed).toHaveLength(2);
    expect(h.completed[0]).toMatchObject({ status: "failed", ticketId: null });
    expect((h.completed[0] as { error?: string }).error).toContain("simulated failure");
    expect(h.completed[1]).toMatchObject({ status: "processed", ticketId: "ticket-1" });
  });

  it("counts status-only changes without creating anything", async () => {
    const h = makeIngestHarness({ connections: {} });
    const summary = await ingestWhatsAppWebhookPayload(
      parseWhatsAppWebhook(
        webhookPayload({
          statuses: [{ id: "wamid.out", status: "read", timestamp: "1767225600" }],
        }),
      ),
      h.deps,
    );
    expect(summary).toMatchObject({ messages: 0, processed: 0, statusUpdates: 1 });
    expect(h.createdTickets).toHaveLength(0);
  });
});

describe("whatsappSubject", () => {
  it("collapses whitespace and truncates to a ticket subject", () => {
    expect(whatsappSubject("  hello \n  world  ", "Ada")).toBe("hello world");
    expect(whatsappSubject("x".repeat(200), "Ada").length).toBe(120);
    expect(whatsappSubject("   ", "Ada")).toBe("WhatsApp message from Ada");
  });
});

// ---------------------------------------------------------------------------
// 24-hour customer service window + outbound queueing
// ---------------------------------------------------------------------------

describe("WhatsApp 24-hour window", () => {
  const now = new Date("2026-12-26T12:00:00.000Z");

  it("is open for less than 24h after the last inbound customer message", () => {
    const last = new Date(now.getTime() - 60 * 60 * 1000);
    const state = whatsappWindowState(last, now);
    expect(state.open).toBe(true);
    expect(state.expiresAt?.toISOString()).toBe(
      new Date(last.getTime() + WHATSAPP_WINDOW_MS).toISOString(),
    );
    expect(state.remainingMs).toBe(23 * 60 * 60 * 1000);
  });

  it("closes at exactly 24h, after 24h, and when there is no inbound message", () => {
    const exactly = new Date(now.getTime() - WHATSAPP_WINDOW_MS);
    expect(whatsappWindowState(exactly, now).open).toBe(false);
    expect(whatsappWindowState(new Date(now.getTime() - WHATSAPP_WINDOW_MS - 1), now).open).toBe(false);
    expect(whatsappWindowState(null, now).open).toBe(false);
  });

  it("assertWhatsAppWindowOpen throws a 409 ServiceError when closed", () => {
    const open = assertWhatsAppWindowOpen(new Date(now.getTime() - 1000), now);
    expect(open.open).toBe(true);
    try {
      assertWhatsAppWindowOpen(new Date(now.getTime() - WHATSAPP_WINDOW_MS - 1), now);
      throw new Error("expected throw");
    } catch (error) {
      expect((error as { status?: number }).status).toBe(409);
      expect((error as Error).message).toMatch(/24-hour messaging window is closed/);
    }
  });
});

describe("queueWhatsAppReplyForTicket", () => {
  const ticket = {
    id: "ticket-1",
    tenantId: "tenant-a",
    customerId: "customer-1",
    channel: "whatsapp",
    metadata: {},
  };
  const now = new Date("2026-12-26T12:00:00.000Z");

  it("queues a reply when the window is open", async () => {
    const insertOutbound = vi.fn(async () => ({ id: "wa-msg-1" }));
    const resolveTarget = vi.fn(async () => ({
      connectionId: "conn-a",
      to: "2348012345678",
      fromWaId: "2348000000000",
      lastInboundAt: new Date(now.getTime() - 1000),
      expiresAt: new Date(now.getTime() + 1000),
    }));
    const result = await queueWhatsAppReplyForTicket(
      { ticket, body: " On it ", now },
      { resolveTarget, insertOutbound },
    );
    expect(result).toEqual({
      queued: true,
      messageId: "wa-msg-1",
      connectionId: "conn-a",
      to: "2348012345678",
      windowExpiresAt: new Date(now.getTime() + 1000).toISOString(),
    });
    expect(insertOutbound).toHaveBeenCalledWith({
      tenantId: "tenant-a",
      ticketId: "ticket-1",
      connectionId: "conn-a",
      to: "2348012345678",
      body: " On it ",
    });
  });

  it("does not queue non-WhatsApp tickets", async () => {
    const resolveTarget = vi.fn();
    const insertOutbound = vi.fn();
    const result = await queueWhatsAppReplyForTicket(
      { ticket: { ...ticket, channel: "email" }, body: "hi", now },
      { resolveTarget, insertOutbound },
    );
    expect(result).toEqual({ queued: false, reason: "not_whatsapp" });
    expect(resolveTarget).not.toHaveBeenCalled();
    expect(insertOutbound).not.toHaveBeenCalled();
  });

  it("does not queue when no connection or recipient exists", async () => {
    const insertOutbound = vi.fn();
    const result = await queueWhatsAppReplyForTicket(
      { ticket, body: "hi", now },
      { resolveTarget: vi.fn(async () => null), insertOutbound },
    );
    expect(result).toEqual({ queued: false, reason: "no_target" });
    expect(insertOutbound).not.toHaveBeenCalled();
  });

  it("blocks free-form replies outside the 24h window before queueing", async () => {
    const insertOutbound = vi.fn();
    const resolveTarget = vi.fn(async () => {
      assertWhatsAppWindowOpen(
        new Date(now.getTime() - WHATSAPP_WINDOW_MS - 1),
        now,
      );
      return null;
    });
    await expect(
      queueWhatsAppReplyForTicket(
        { ticket, body: "late reply", now },
        { resolveTarget, insertOutbound },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(insertOutbound).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Internal worker auth
// ---------------------------------------------------------------------------

describe("requireWorkerAuth", () => {
  const env = { WORKER_INTERNAL_SECRET: "a-strong-worker-secret-123" };
  const req = (authorization?: string) =>
    new Request("http://127.0.0.1:4100/api/internal/whatsapp/webhook", {
      method: "POST",
      headers: authorization ? { authorization } : {},
    });

  it("accepts the exact bearer secret", () => {
    expect(() =>
      requireWorkerAuth(req("Bearer a-strong-worker-secret-123"), env),
    ).not.toThrow();
  });

  it("rejects missing, wrong and short-secret configurations", () => {
    expect(() => requireWorkerAuth(req(), env)).toThrow(/Unauthorized/);
    expect(() =>
      requireWorkerAuth(req("Bearer wrong-secret-value"), env),
    ).toThrow(/Unauthorized/);
    expect(() =>
      requireWorkerAuth(req("Bearer a-strong-worker-secret-123"), {}),
    ).toThrow(/not configured/);
    expect(() =>
      requireWorkerAuth(req("Bearer short"), { WORKER_INTERNAL_SECRET: "short" }),
    ).toThrow(/not configured/);
  });
});
