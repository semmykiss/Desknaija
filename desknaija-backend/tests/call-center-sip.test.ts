/**
 * Call center SIP trunk tests - pure unit tests (no DB, no network).
 * Covers Nigeria-first phone normalization, SIP trunk validation, webhook
 * signing, the HTTP SIP bridge client, forward IVR routes and Twilio hangup.
 */
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  normalizeE164,
  isNigerianNumber,
  formatPhoneDisplay,
} from "@/lib/telephony/phone";
import {
  validateSipTrunk,
  newSipWebhookSecret,
  signSipWebhook,
  verifySipWebhookSignature,
  sipWebhookUrl,
  normalizeSipHost,
} from "@/lib/telephony/sip";
import {
  placeCallViaSipBridge,
  controlCallViaSipBridge,
  hangupViaSipBridge,
  testSipBridge,
  SipBridgeError,
} from "@/lib/telephony/sip-bridge";
import {
  validateIvrMenu,
  resolveIvrRoute,
  type IvrMenu,
} from "@/lib/telephony/ivr";
import { dialTwiML } from "@/lib/telephony/webhook";
import { endCall, TwilioApiError } from "@/lib/telephony/twilio";

function fakeFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return (async (input: any, init?: any) =>
    handler(String(input), init)) as typeof fetch;
}
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("phone normalization (Nigeria-first)", () => {
  it("expands local Nigerian numbers to E.164", () => {
    expect(normalizeE164("08012345678")).toBe("+2348012345678");
    expect(normalizeE164("0801 234 5678")).toBe("+2348012345678");
    expect(normalizeE164("2348012345678")).toBe("+2348012345678");
    expect(normalizeE164("002348012345678")).toBe("+2348012345678");
    expect(normalizeE164("+234 801 234 5678")).toBe("+2348012345678");
  });

  it("uses the trunk country for local numbers", () => {
    expect(normalizeE164("0201234567", "GB")).toBe("+44201234567");
    expect(normalizeE164("08012345678", "GH")).toBe("+2338012345678");
  });

  it("rejects implausible input", () => {
    expect(normalizeE164("")).toBeNull();
    expect(normalizeE164("abc")).toBeNull();
    expect(normalizeE164("123")).toBeNull();
    expect(normalizeE164("+0123456789")).toBeNull();
  });

  it("detects and formats Nigerian numbers", () => {
    expect(isNigerianNumber("+2348012345678")).toBe(true);
    expect(isNigerianNumber("+2349012345678")).toBe(true);
    expect(isNigerianNumber("+447700900123")).toBe(false);
    expect(formatPhoneDisplay("+2348012345678")).toBe("+234 801 234 5678");
    expect(formatPhoneDisplay("+447700900123")).toBe("+447700900123");
    expect(formatPhoneDisplay(null)).toBe("-");
  });
});

describe("SIP trunk validation", () => {
  it("normalizes a Nigerian SIP trunk profile", () => {
    const result = validateSipTrunk({
      name: "  Lagos support trunk ",
      sipServer: "sip://SIP.Provider.NG:5060",
      sipPort: 5061,
      transport: "tls",
      outboundProxy: "sbc.provider.ng:5061",
      authUsername: " 2348012345678 ",
      callerId: "08012345678",
      didNumbers: ["08023456789", "+2348034567890", "08023456789"],
      codec: "opus,g711a",
      gatewayUrl: "https://bridge.internal/",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      name: "Lagos support trunk",
      country: "NG",
      sipServer: "sip.provider.ng",
      sipPort: 5061,
      transport: "tls",
      outboundProxy: "sbc.provider.ng",
      authUsername: "2348012345678",
      callerId: "+2348012345678",
      didNumbers: ["+2348023456789", "+2348034567890"],
      gatewayUrl: "https://bridge.internal",
    });
  });

  it("defaults port, transport, country and codecs", () => {
    const result = validateSipTrunk({ name: "Main", sipServer: "10.0.0.5" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      country: "NG",
      sipServer: "10.0.0.5",
      sipPort: 5060,
      transport: "udp",
      codec: "opus,g711a,g711u",
      callerId: null,
      didNumbers: [],
      gatewayUrl: null,
    });
  });

  it("rejects invalid host, port, transport, caller ID, DID and bridge URL", () => {
    expect(validateSipTrunk({ name: "x", sipServer: "a.test" }).ok).toBe(false);
    expect(validateSipTrunk({ name: "Main", sipServer: "bad host!" }).ok).toBe(false);
    expect(
      validateSipTrunk({ name: "Main", sipServer: "a.test", sipPort: 70000 }).ok,
    ).toBe(false);
    expect(
      validateSipTrunk({
        name: "Main",
        sipServer: "a.test",
        transport: "sctp" as any,
      }).ok,
    ).toBe(false);
    expect(
      validateSipTrunk({ name: "Main", sipServer: "a.test", callerId: "abc" }).ok,
    ).toBe(false);
    expect(
      validateSipTrunk({
        name: "Main",
        sipServer: "a.test",
        didNumbers: ["not-a-number"],
      }).ok,
    ).toBe(false);
    expect(
      validateSipTrunk({
        name: "Main",
        sipServer: "a.test",
        gatewayUrl: "ftp://bridge.test",
      }).ok,
    ).toBe(false);
  });

  it("normalizes SIP hostnames", () => {
    expect(normalizeSipHost("sips://SIP.Example.NG:5061/path")).toBe(
      "sip.example.ng",
    );
    expect(normalizeSipHost("127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeSipHost("-bad.test")).toBeNull();
    expect(normalizeSipHost(null)).toBeNull();
  });

  it("generates random webhook secrets", () => {
    const a = newSipWebhookSecret();
    const b = newSipWebhookSecret();
    expect(a).toMatch(/^sip_[A-Za-z0-9_-]{20,}$/);
    expect(a).not.toBe(b);
  });

  it("signs and verifies SIP webhooks with optional sha256 prefix", () => {
    const body = JSON.stringify({ event: "inbound", callId: "c1" });
    const sig = signSipWebhook("secret", body);
    const expected = createHmac("sha256", "secret").update(body).digest("hex");
    expect(sig).toBe(expected);
    expect(
      verifySipWebhookSignature({ secret: "secret", body, signature: sig }),
    ).toBe(true);
    expect(
      verifySipWebhookSignature({
        secret: "secret",
        body,
        signature: `sha256=${sig}`,
      }),
    ).toBe(true);
    expect(
      verifySipWebhookSignature({
        secret: "secret",
        body: `${body} `,
        signature: sig,
      }),
    ).toBe(false);
    expect(
      verifySipWebhookSignature({ secret: "secret", body, signature: null }),
    ).toBe(false);
    expect(
      verifySipWebhookSignature({ secret: "", body, signature: sig }),
    ).toBe(false);
  });

  it("builds the inbound webhook URL with tenant and trunk", () => {
    expect(
      sipWebhookUrl({
        tenantSlug: "desk naija",
        trunkId: "t1",
        env: { SIP_WEBHOOK_BASE_URL: "https://api.example.ng/", NEXTAUTH_URL: "x" },
      }),
    ).toBe("https://api.example.ng/api/telephony/sip?tenant=desk%20naija&trunk=t1");
    expect(
      sipWebhookUrl({
        tenantSlug: "demo",
        trunkId: "t1",
        env: { NEXTAUTH_URL: "https://app.example.ng" },
      }),
    ).toBe("https://app.example.ng/api/telephony/sip?tenant=demo&trunk=t1");
  });
});

describe("HTTP SIP bridge client", () => {
  const config = { gatewayUrl: "https://bridge.test/", gatewaySecret: "s3cret" };
  const placeInput = {
    ...config,
    trunkId: "trunk-1",
    to: "+2348012345678",
    from: "+2348099999999",
    callerId: "+2348099999999",
    sip: {
      server: "sip.provider.ng",
      port: 5061,
      transport: "tls",
      outboundProxy: null,
      username: "user",
      password: "pass",
      codec: "opus",
    },
    webhookUrl: "https://app.example.ng/api/telephony/sip?tenant=demo&trunk=trunk-1",
    metadata: { tenantId: "t1" },
  };

  it("originates a call with bearer auth and returns the bridge call id", async () => {
    const captured: { url: string; init?: RequestInit } = { url: "" };
    const fetchImpl = fakeFetch(async (url, init) => {
      captured.url = url;
      captured.init = init;
      return json({ callId: "bridge-123", status: "ringing" });
    });
    const result = await placeCallViaSipBridge(placeInput, fetchImpl);
    expect(result).toEqual({ callId: "bridge-123", status: "ringing" });
    expect(captured.url).toBe("https://bridge.test/calls");
    expect(captured.init?.method).toBe("POST");
    expect((captured.init?.headers as any).authorization).toBe("Bearer s3cret");
    const body = JSON.parse(String(captured.init?.body));
    expect(body).toMatchObject({
      command: "originate",
      trunkId: "trunk-1",
      to: "+2348012345678",
      from: "+2348099999999",
      callerId: "+2348099999999",
      webhookUrl: placeInput.webhookUrl,
      sip: placeInput.sip,
    });
  });

  it("falls back to a generated call id and queued status on empty 2xx", async () => {
    const result = await placeCallViaSipBridge(
      placeInput,
      fakeFetch(async () => new Response("", { status: 200 })),
    );
    expect(result.callId).toMatch(/^sip-/);
    expect(result.status).toBe("queued");
  });

  it("throws SipBridgeError with status on bridge failure", async () => {
    await expect(
      placeCallViaSipBridge(
        placeInput,
        fakeFetch(async () => json({ error: "trunk busy" }, 503)),
      ),
    ).rejects.toMatchObject({ name: "SipBridgeError", status: 503 });
    await expect(
      placeCallViaSipBridge(
        placeInput,
        fakeFetch(async () => {
          throw new Error("ECONNREFUSED");
        }),
      ),
    ).rejects.toThrow(/SIP bridge unreachable/);
  });

  it("sends in-call controls to /calls/{id}/actions", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = fakeFetch(async (url, init) => {
      calls.push({ url, init });
      return json({ status: "held" });
    });
    const result = await controlCallViaSipBridge(
      { ...config, callId: "bridge/123", action: "hold" },
      fetchImpl,
    );
    expect(result).toEqual({ ok: true, status: "held" });
    expect(calls[0].url).toBe("https://bridge.test/calls/bridge%2F123/actions");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ action: "hold" });

    await controlCallViaSipBridge(
      { ...config, callId: "c1", action: "transfer", target: "+2348012345678" },
      fetchImpl,
    );
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      action: "transfer",
      target: "+2348012345678",
    });

    await controlCallViaSipBridge(
      { ...config, callId: "c1", action: "dtmf", digits: "12#" },
      fetchImpl,
    );
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({
      action: "dtmf",
      digits: "12#",
    });
  });

  it("surfaces control errors", async () => {
    await expect(
      controlCallViaSipBridge(
        { ...config, callId: "c1", action: "mute" },
        fakeFetch(async () => json({ error: "no such call" }, 404)),
      ),
    ).rejects.toBeInstanceOf(SipBridgeError);
  });

  it("hangs up and probes health", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = fakeFetch(async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/health")) return new Response("ok", { status: 200 });
      return json({ ok: true });
    });
    expect(
      await hangupViaSipBridge({ ...config, callId: "c1" }, fetchImpl),
    ).toBe(true);
    expect(calls[0].url).toBe("https://bridge.test/hangup");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ callId: "c1" });

    const health = await testSipBridge(config, fetchImpl);
    expect(health.ok).toBe(true);
    expect(health.message).toContain("SIP bridge healthy");
    expect(calls[1].url).toBe("https://bridge.test/health");
    expect((calls[1].init?.headers as any).authorization).toBe("Bearer s3cret");

    const down = await testSipBridge(
      config,
      fakeFetch(async () => {
        throw new Error("offline");
      }),
    );
    expect(down.ok).toBe(false);
    expect(down.message).toContain("unreachable");
  });
});

describe("IVR forward routes", () => {
  const menu: IvrMenu = {
    id: "menu-1",
    greeting: "Welcome",
    routes: {
      "1": { type: "ticket", label: "Support" },
      "2": { type: "forward", target: "08012345678", label: "Sales" },
      "3": { type: "forward", target: "sip:agent@provider.ng" },
      "4": { type: "department", target: "dept-1" },
    },
    fallback: { type: "forward", target: "+2348099999999" },
    status: "active",
  };

  it("accepts valid forward routes and rejects bad targets", () => {
    expect(validateIvrMenu(menu.routes, menu.fallback)).toBeNull();
    expect(
      validateIvrMenu(
        { "1": { type: "forward", target: "" } },
        { type: "hangup" },
      ),
    ).toMatch(/Forward route requires/);
    expect(
      validateIvrMenu(
        { "1": { type: "forward", target: "not a target" } },
        { type: "hangup" },
      ),
    ).toMatch(/phone number or sip: address/);
  });

  it("resolves forward keypresses and fallback", () => {
    const direct = resolveIvrRoute(menu, "2");
    expect(direct.route).toMatchObject({
      type: "forward",
      target: "08012345678",
      label: "Sales",
    });
    expect(direct.usedFallback).toBe(false);
    const fallback = resolveIvrRoute(menu, "9");
    expect(fallback.route.type).toBe("forward");
    expect(fallback.usedFallback).toBe(true);
    expect(resolveIvrRoute(menu, "1").route.type).toBe("ticket");
  });

  it("escapes forward targets in Twilio TwiML", () => {
    const phone = dialTwiML("+2348012345678", { message: "Connecting <now>" });
    expect(phone).toContain("<Dial");
    expect(phone).toContain("<Number>+2348012345678</Number>");
    expect(phone).toContain("Connecting &lt;now&gt;");
    const sip = dialTwiML("sip:agent@provider.ng");
    expect(sip).toContain("<Sip>sip:agent@provider.ng</Sip>");
    expect(dialTwiML("bad\"<target>")).not.toContain("<Sip>bad");
  });
});

describe("Twilio hangup", () => {
  it("posts Status=completed to the call resource", async () => {
    const captured: { url: string; init?: RequestInit } = { url: "" };
    const result = await endCall(
      { accountSid: "AC123", authToken: "token" },
      "CA/1",
      fakeFetch(async (url, init) => {
        captured.url = url;
        captured.init = init;
        return json({ sid: "CA/1", status: "completed" });
      }),
    );
    expect(result).toEqual({ sid: "CA/1", status: "completed" });
    expect(captured.url).toContain("/Accounts/AC123/Calls/CA%2F1.json");
    expect(captured.init?.method).toBe("POST");
    expect(String(captured.init?.body)).toBe("Status=completed");
    expect((captured.init?.headers as any)["Content-Type"]).toBe(
      "application/x-www-form-urlencoded",
    );
  });

  it("throws TwilioApiError on failure", async () => {
    await expect(
      endCall(
        { accountSid: "AC123", authToken: "token" },
        "CA1",
        fakeFetch(async () => json({ message: "not found" }, 404)),
      ),
    ).rejects.toBeInstanceOf(TwilioApiError);
  });
});
