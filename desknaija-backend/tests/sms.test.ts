/**
 * SMS channels — TextBee + generic HTTP gateway unit tests (no DB, no network).
 */
import { describe, expect, it, vi } from "vitest";
import {
  inboundSmsWebhookUrl,
  normalizeInboundSmsPayload,
  normalizePhone,
  normalizeSmsAddress,
  phonesMatch,
} from "@/lib/channels/sms";
import {
  listTextBeeMessages,
  resolveTextBeeConfig,
  sendTextBeeBulkSms,
  sendTextBeeSms,
  textbeeMessagesToGraphMessages,
  TextBeeApiError,
} from "@/lib/channels/textbee";
import {
  resolveSmsGatewayConfig,
  sendSmsGatewayMessage,
  SmsGatewayError,
} from "@/lib/channels/sms-gateway";
import { PLANS } from "@/lib/platform-engine";
import { isFeatureEnabled } from "@/lib/features";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return (async (input: any, init?: any) =>
    handler(String(input), init)) as typeof fetch;
}

const TB_CONFIG = {
  deviceId: "dev-1",
  apiKey: "tb-key",
  baseUrl: "https://api.textbee.dev/api/v1/gateway",
};

// ---------------------------------------------------------------------------
// Pure SMS helpers
// ---------------------------------------------------------------------------

describe("SMS helpers", () => {
  it("normalises phone numbers and matches country-code variants", () => {
    expect(normalizePhone("+234 801-234-5678")).toBe("+2348012345678");
    expect(normalizePhone("08012345678")).toBe("08012345678");
    expect(normalizePhone("not a phone")).toBeNull();
    expect(normalizeSmsAddress("DeskNaija")).toBe("DeskNaija");
    expect(phonesMatch("+2348012345678", "2348012345678")).toBe(true);
    expect(phonesMatch("+2348012345678", "+2348099999999")).toBe(false);
  });

  it("builds inbound webhook URLs from INBOUND_SMS_URL or the app URL", () => {
    expect(
      inboundSmsWebhookUrl("conn-1", {
        INBOUND_SMS_URL: "https://hooks.example/sms",
      }),
    ).toBe("https://hooks.example/sms/conn-1");
    expect(
      inboundSmsWebhookUrl("conn-1", { NEXTAUTH_URL: "https://app.example/" }),
    ).toBe("https://app.example/api/inbound/sms/conn-1");
  });

  it("normalises generic and TextBee-shaped inbound payloads", () => {
    const single = normalizeInboundSmsPayload(
      {
        id: "msg-1",
        from: "+2348012345678",
        message: "Where is my order?",
        receivedAt: "2026-01-02T03:04:05Z",
      },
      { connectionId: "c1" },
    );
    expect(single.ok).toBe(true);
    if (single.ok) {
      expect(single.messages).toHaveLength(1);
      expect(single.messages[0].id).toBe("msg-1");
      expect(single.messages[0].from?.emailAddress?.address).toBe(
        "+2348012345678",
      );
      expect(single.messages[0].body?.content).toBe("Where is my order?");
      expect(single.messages[0].receivedDateTime).toBe(
        "2026-01-02T03:04:05.000Z",
      );
    }

    const envelope = normalizeInboundSmsPayload(
      {
        success: true,
        data: {
          messages: [
            { _id: "tb-2", sender: "+2348011111111", body: "Hello" },
            { _id: "tb-3", sender: "+2348011111111", body: "Bye" },
          ],
        },
      },
      { connectionId: "c1" },
    );
    expect(envelope.ok).toBe(true);
    if (envelope.ok) {
      expect(envelope.messages.map((m) => m.id)).toEqual(["tb-2", "tb-3"]);
    }
  });

  it("derives a deterministic id for messages without a provider id", () => {
    const payload = {
      sender: "+2348012345678",
      message: "No id here",
      receivedAt: "2026-01-02T03:04:05Z",
    };
    const a = normalizeInboundSmsPayload(payload, { connectionId: "c1" });
    const b = normalizeInboundSmsPayload(payload, { connectionId: "c1" });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(a.messages[0].id).toBe(b.messages[0].id);
      expect(a.messages[0].id.startsWith("sha256:")).toBe(true);
    }
  });

  it("rejects payloads without any messages", () => {
    expect(normalizeInboundSmsPayload(null, { connectionId: "c1" })).toEqual({
      ok: false,
      reason: "invalid_payload",
    });
    expect(
      normalizeInboundSmsPayload({ hello: "world" }, { connectionId: "c1" }),
    ).toEqual({ ok: false, reason: "invalid_payload" });
  });
});

// ---------------------------------------------------------------------------
// TextBee
// ---------------------------------------------------------------------------

describe("TextBee config", () => {
  it("prefers connection config and encrypted secret over env", () => {
    expect(
      resolveTextBeeConfig(
        {
          address: "+2348000000000",
          config: { deviceId: "conn-device" },
          secret: "conn-key",
        },
        { TEXTBEE_DEVICE_ID: "env-device", TEXTBEE_API_KEY: "env-key" },
      ),
    ).toEqual({
      deviceId: "conn-device",
      apiKey: "conn-key",
      baseUrl: "https://api.textbee.dev/api/v1/gateway",
    });
  });

  it("falls back to env and returns null when incomplete", () => {
    expect(
      resolveTextBeeConfig(
        { address: "+2348000000000", config: {}, secret: null },
        { TEXTBEE_DEVICE_ID: "env-device", TEXTBEE_API_KEY: "env-key" },
      ),
    ).toMatchObject({ deviceId: "env-device", apiKey: "env-key" });
    expect(
      resolveTextBeeConfig(
        { address: "+2348000000000", config: {}, secret: null },
        {},
      ),
    ).toBeNull();
  });
});

describe("TextBee client", () => {
  it("sends an SMS with the x-api-key header and expected body", async () => {
    const fetchImpl = fakeFetch(async (_url, init) => {
      expect(init?.method).toBe("POST");
      expect((init?.headers as Record<string, string>)["x-api-key"]).toBe(
        "tb-key",
      );
      expect(JSON.parse(String(init?.body))).toEqual({
        deviceId: "dev-1",
        recipients: ["+2348012345678"],
        message: "Hello",
      });
      return jsonResponse({ data: { _id: "tb-msg-1" } });
    });
    const result = await sendTextBeeSms(
      TB_CONFIG,
      { recipients: ["+2348012345678"], message: "Hello" },
      fetchImpl,
    );
    expect(result.providerMessageId).toBe("tb-msg-1");
  });

  it("sends bulk SMS to /send-bulk-sms", async () => {
    const fetchImpl = fakeFetch(async (url, init) => {
      expect(url).toBe(
        "https://api.textbee.dev/api/v1/gateway/send-bulk-sms",
      );
      expect(JSON.parse(String(init?.body))).toEqual({
        deviceId: "dev-1",
        messages: [{ recipients: ["+234801"], message: "One" }],
      });
      return jsonResponse({ data: { id: "bulk-1" } });
    });
    const result = await sendTextBeeBulkSms(
      TB_CONFIG,
      [{ recipients: ["+234801"], message: "One" }],
      fetchImpl,
    );
    expect(result.providerMessageId).toBe("bulk-1");
  });

  it("lists messages with direction/page/limit query params", async () => {
    const fetchImpl = fakeFetch(async (url, init) => {
      const parsed = new URL(url);
      expect(parsed.pathname).toBe("/api/v1/gateway/messages");
      expect(parsed.searchParams.get("direction")).toBe("received");
      expect(parsed.searchParams.get("page")).toBe("2");
      expect(parsed.searchParams.get("limit")).toBe("20");
      expect((init?.headers as Record<string, string>)["x-api-key"]).toBe(
        "tb-key",
      );
      return jsonResponse({
        data: { messages: [{ _id: "m1", sender: "+234801", body: "Hi" }] },
        meta: { total: 25, totalPages: 2 },
      });
    });
    const page = await listTextBeeMessages(
      TB_CONFIG,
      { direction: "received", page: 2, limit: 20 },
      fetchImpl,
    );
    expect(page.messages).toHaveLength(1);
    expect(page.total).toBe(25);
    expect(page.hasMore).toBe(false);
  });

  it("surfaces API errors", async () => {
    const fetchImpl = fakeFetch(async () =>
      jsonResponse({ error: "unauthorized" }, 401),
    );
    await expect(
      sendTextBeeSms(
        TB_CONFIG,
        { recipients: ["+234801"], message: "Hi" },
        fetchImpl,
      ),
    ).rejects.toBeInstanceOf(TextBeeApiError);
  });

  it("normalises received TextBee messages and skips own/outbound ones", () => {
    const out = textbeeMessagesToGraphMessages(
      [
        {
          _id: "in-1",
          sender: "+2348012345678",
          message: "Support?",
          receivedAt: "2026-01-01T00:00:00Z",
        },
        {
          _id: "out-1",
          sender: "+2348000000000",
          message: "own device",
        },
        { _id: "out-2", sender: "+234801", message: "x", isFromMe: true },
      ],
      ["+2348000000000"],
    );
    expect(out.messages).toHaveLength(1);
    expect(out.messages[0].id).toBe("in-1");
    expect(out.skipped.own_message).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Generic SMS gateway
// ---------------------------------------------------------------------------

describe("generic SMS gateway", () => {
  it("resolves connection config over env, defaults and custom fields", () => {
    const config = resolveSmsGatewayConfig(
      {
        address: "DeskNaija",
        config: {
          endpoint: "https://sms.example/send",
          authHeader: "X-Api-Key",
          authScheme: "",
          senderField: "from",
          toField: "msisdn",
          messageField: "text",
        },
        secret: "conn-secret",
      },
      { SMS_GATEWAY_URL: "https://env.example/send", SMS_GATEWAY_API_KEY: "env" },
    );
    expect(config).toEqual({
      endpoint: "https://sms.example/send",
      apiKey: "conn-secret",
      authHeader: "X-Api-Key",
      authScheme: "",
      sender: "DeskNaija",
      senderField: "from",
      toField: "msisdn",
      messageField: "text",
    });
  });

  it("sends SMS with mapped fields and auth header", async () => {
    const fetchImpl = fakeFetch(async (url, init) => {
      expect(url).toBe("https://sms.example/send");
      expect((init?.headers as Record<string, string>)["X-Api-Key"]).toBe(
        "raw-key",
      );
      expect(JSON.parse(String(init?.body))).toEqual({
        from: "DeskNaija",
        msisdn: "+2348012345678",
        text: "Hello",
      });
      return jsonResponse({ data: { message_id: "gw-1" } });
    });
    const result = await sendSmsGatewayMessage(
      {
        endpoint: "https://sms.example/send",
        apiKey: "raw-key",
        authHeader: "X-Api-Key",
        authScheme: "",
        sender: "DeskNaija",
        senderField: "from",
        toField: "msisdn",
        messageField: "text",
      },
      { to: "+2348012345678", message: "Hello" },
      fetchImpl,
    );
    expect(result.providerMessageId).toBe("gw-1");
  });

  it("uses Bearer by default and surfaces gateway errors", async () => {
    const fetchImpl = vi.fn(async (_url: any, init?: any) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        "Bearer token",
      );
      return jsonResponse({ error: "bad gateway" }, 502);
    }) as unknown as typeof fetch;
    await expect(
      sendSmsGatewayMessage(
        {
          endpoint: "https://sms.example/send",
          apiKey: "token",
          authHeader: "Authorization",
          authScheme: "Bearer",
          sender: "",
          senderField: "sender",
          toField: "to",
          messageField: "message",
        },
        { to: "+234801", message: "Hi" },
        fetchImpl,
      ),
    ).rejects.toBeInstanceOf(SmsGatewayError);
  });
});

// ---------------------------------------------------------------------------
// Feature flag wiring
// ---------------------------------------------------------------------------

describe("sms feature flag", () => {
  it("is available on free, pro and enterprise plans and enabled per tenant", () => {
    expect(PLANS.free.features).toContain("sms");
    expect(PLANS.pro.features).toContain("sms");
    expect(PLANS.enterprise.features).toContain("sms");
    expect(isFeatureEnabled("sms", { features: { sms: true } })).toBe(true);
    expect(isFeatureEnabled("sms", { features: {} })).toBe(false);
  });
});
