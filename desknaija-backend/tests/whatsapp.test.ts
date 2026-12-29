/**
 * Phase 2d — WhatsApp Cloud API unit tests (no DB, no network).
 */
import { describe, expect, it } from "vitest";
import {
  listWhatsAppMessages,
  normalizeWhatsAppMessage,
  resolveWhatsAppConfig,
  sendWhatsAppMessage,
  type WhatsAppRawMessage,
} from "@/lib/channels/whatsapp";
import { whatsappMessagesToGraphMessages } from "@/lib/channels/whatsapp-ingest";

const CONFIG = { phoneNumberId: "123456789", accessToken: "token-abc" };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fakeFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  return (async (input: any, init?: any) => handler(String(input), init)) as typeof fetch;
}

// ---------------------------------------------------------------------------
// Config resolution
// ---------------------------------------------------------------------------

describe("resolveWhatsAppConfig", () => {
  it("prefers per-connection config and secret", () => {
    const config = resolveWhatsAppConfig(
      { address: "+2348000000000", config: { phoneNumberId: "999" }, secret: "secrettoken" },
      {}
    );
    expect(config).toEqual({ phoneNumberId: "999", accessToken: "secrettoken" });
  });

  it("falls back to env config when the connection has none", () => {
    const config = resolveWhatsAppConfig(
      { address: "+2348000000000", config: {}, secret: null },
      { WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_ACCESS_TOKEN: "envtoken" }
    );
    expect(config).toEqual({ phoneNumberId: "123", accessToken: "envtoken" });
  });

  it("returns null when incomplete", () => {
    expect(resolveWhatsAppConfig({ address: "+2348000000000", config: {}, secret: null }, {})).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// normalizeWhatsAppMessage
// ---------------------------------------------------------------------------

describe("normalizeWhatsAppMessage", () => {
  it("maps a WhatsApp message to a GraphMessage", () => {
    const raw: WhatsAppRawMessage = {
      id: "wamid-1",
      from: { wa_id: "2348000000001", name: "Zainab" },
      timestamp: "2026-01-01T00:00:00Z",
      text: { body: "Payment failed" },
      replyToId: null,
    };
    const out = normalizeWhatsAppMessage(raw, ["2348000000000"]);
    expect(out).not.toHaveProperty("skip");
    if (!("skip" in out)) {
      expect(out.id).toBe("wamid-1");
      expect(out.body?.content).toBe("Payment failed");
      expect(out.from?.emailAddress?.address).toBe("2348000000001");
    }
  });

  it("skips own messages and messages without a sender", () => {
    expect((normalizeWhatsAppMessage({ id: "1", from: { wa_id: "me" }, timestamp: null, text: null, isFromMe: true } as any, []) as any).skip).toBe("own_message");
    expect((normalizeWhatsAppMessage({ id: "2", from: null, timestamp: null, text: null } as any, []) as any).skip).toBe("no_sender");
    expect((normalizeWhatsAppMessage({ id: "3", from: { wa_id: "me" }, timestamp: null, text: null }, ["me"]) as any).skip).toBe("own_message");
  });
});

// ---------------------------------------------------------------------------
// listWhatsAppMessages + sendWhatsAppMessage
// ---------------------------------------------------------------------------

describe("listWhatsAppMessages", () => {
  it("returns messages and the next cursor", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fakeFetch(async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({ data: [{ id: "m1", timestamp: null, text: { body: "hi" } }], paging: { next: { c: "abc" } } });
    });
    const page = await listWhatsAppMessages(CONFIG, {}, fetchImpl);
    expect(page.messages.length).toBe(1);
    expect(page.nextCursor).toBe("abc");
    expect(calls[0].url).toContain("/v27.0/123456789/messages?limit=100");
    // Access tokens must not leak into URLs/logs; Meta accepts a bearer header.
    expect(calls[0].url).not.toContain("access_token");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer token-abc");
  });

  it("follows the cursor for the next page", async () => {
    let call = 0;
    const fetchImpl = fakeFetch(async () => {
      call += 1;
      return call === 1
        ? jsonResponse({ data: [], paging: { next: { c: "abc" } } })
        : jsonResponse({ data: [], paging: { next: null } });
    });
    const page1 = await listWhatsAppMessages(CONFIG, {}, fetchImpl);
    const page2 = await listWhatsAppMessages(CONFIG, { cursor: "abc" }, fetchImpl);
    expect(page1.nextCursor).toBe("abc");
    expect(page2.nextCursor).toBeNull();
  });

  it("throws WhatsAppApiError on non-2xx", async () => {
    const fetchImpl = fakeFetch(async () => new Response("unauthorized", { status: 401 }));
    await expect(listWhatsAppMessages(CONFIG, {}, fetchImpl)).rejects.toThrow(/401/);
  });
});

describe("sendWhatsAppMessage", () => {
  it("posts a text message with the right payload", async () => {
    let captured: any = null;
    const fetchImpl = fakeFetch(async (url, init) => {
      captured = { url: String(url), init };
      return jsonResponse({ messages: [{ id: "wamid.out.1" }] });
    });
    const result = await sendWhatsAppMessage(CONFIG, { to: "+2348012345678", type: "text", text: "Hello" }, fetchImpl);
    const body = JSON.parse(captured.init.body);
    expect(body.messaging_product).toBe("whatsapp");
    expect(body.type).toBe("text");
    expect(body.text.body).toBe("Hello");
    expect(captured.url).toContain("/v27.0/123456789/messages");
    expect(captured.url).not.toContain("access_token");
    expect(captured.init.headers.Authorization).toBe("Bearer token-abc");
    expect(result.messageId).toBe("wamid.out.1");
  });

  it("rejects text messages without body", async () => {
    await expect(sendWhatsAppMessage(CONFIG, { to: "+2348012345678", type: "text" } as any)).rejects.toThrow(/body/);
  });

  it("rejects image messages without media id", async () => {
    await expect(sendWhatsAppMessage(CONFIG, { to: "+2348012345678", type: "image" } as any)).rejects.toThrow(/media/);
  });
});

// ---------------------------------------------------------------------------
// whatsapp → GraphMessage adapter (ingest reuse)
// ---------------------------------------------------------------------------

describe("whatsappMessagesToGraphMessages", () => {
  it("converts valid messages and drops skipped ones", () => {
    const messages: WhatsAppRawMessage[] = [
      { id: "m1", from: { wa_id: "u1" }, timestamp: null, text: { body: "hi" } },
      { id: "m2", from: { wa_id: "me" }, timestamp: null, text: { body: "mine" }, isFromMe: true },
    ];
    const out = whatsappMessagesToGraphMessages(messages, ["me"]);
    expect(out.length).toBe(1);
    expect(out[0].id).toBe("m1");
  });
});
