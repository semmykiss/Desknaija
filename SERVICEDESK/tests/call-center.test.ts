/**
 * Phase 3 call center — pure unit tests (no DB, no network).
 * Covers Twilio signature validation, the IVR engine and the REST client.
 */
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  twilioCanonicalString,
  computeTwilioSignature,
  verifyTwilioSignature,
  signaturesEqual,
  isTwilioTimestampFresh,
} from "@/lib/telephony/signature";
import {
  normalizeDigits,
  resolveIvrRoute,
  validateIvrMenu,
  validateIvrRoute,
  escapeTwiml,
  type IvrMenu,
} from "@/lib/telephony/ivr";
import { placeCall, getCall, TwilioApiError, twilioConfigFromEnv } from "@/lib/telephony/twilio";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
function fakeFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  return (async (input: any, init?: any) => handler(String(input), init)) as typeof fetch;
}

const AUTH = "test-auth-token";
const URL = "https://example.com/api/telephony/voice?tenant=demo";

describe("Twilio signature validation", () => {
  it("builds a canonical string with sorted key+value pairs", () => {
    const canonical = twilioCanonicalString(URL, { CallSid: "CA1", From: "+123", Digits: "1" });
    expect(canonical).toBe(`${URL}CallSidCA1Digits1From+123`);
  });

  it("supports repeated params", () => {
    expect(twilioCanonicalString(URL, { a: ["1", "2"] })).toBe(`${URL}a1a2`);
  });

  it("computes the expected base64 HMAC-SHA1", () => {
    const expected = createHmac("sha1", AUTH).update(twilioCanonicalString(URL, { CallSid: "CA1" })).digest("base64");
    expect(computeTwilioSignature(AUTH, URL, { CallSid: "CA1" })).toBe(expected);
  });

  it("verifies a valid signature and rejects a tampered one", () => {
    const signature = computeTwilioSignature(AUTH, URL, { CallSid: "CA1", From: "+123" });
    expect(verifyTwilioSignature({ authToken: AUTH, url: URL, signature, formParams: { CallSid: "CA1", From: "+123" } })).toBe(true);
    expect(verifyTwilioSignature({ authToken: AUTH, url: URL, signature, formParams: { CallSid: "CA2", From: "+123" } })).toBe(false);
  });

  it("fails closed when signature or token is missing", () => {
    expect(verifyTwilioSignature({ authToken: AUTH, url: URL, signature: null, formParams: {} })).toBe(false);
    expect(verifyTwilioSignature({ authToken: "", url: URL, signature: "x", formParams: {} })).toBe(false);
  });

  it("compares signatures in constant time", () => {
    const a = computeTwilioSignature(AUTH, URL, {});
    expect(signaturesEqual(a, a)).toBe(true);
    expect(signaturesEqual(a, a.slice(0, -1) + "X")).toBe(false);
  });

  it("rejects stale timestamps", () => {
    const now = 1_700_000_000;
    expect(isTwilioTimestampFresh(now, now)).toBe(true);
    expect(isTwilioTimestampFresh(now - 400, now)).toBe(false);
  });
});

const menu: IvrMenu = {
  id: "m1",
  greeting: "Press 1 for support.",
  routes: {
    "1": { type: "ticket", label: "Speak to support" },
    "2": { type: "department", target: "dept-1" },
    "9": { type: "menu", target: "m2" },
  },
  fallback: { type: "hangup" },
  status: "active",
};

describe("IVR engine", () => {
  it("normalizes DTMF digits", () => {
    expect(normalizeDigits(" 1 w 2 ")).toBe("12");
  });

  it("resolves keypress routes", () => {
    expect(resolveIvrRoute(menu, "1")).toMatchObject({ matchedKey: "1", usedFallback: false, route: { type: "ticket" } });
    expect(resolveIvrRoute(menu, "2")).toMatchObject({ matchedKey: "2", route: { type: "department" } });
  });

  it("uses fallback for invalid/empty input", () => {
    expect(resolveIvrRoute(menu, "")).toMatchObject({ usedFallback: true, route: { type: "hangup" } });
    expect(resolveIvrRoute(menu, "7")).toMatchObject({ usedFallback: true });
  });

  it("hangs up when the menu is disabled", () => {
    expect(resolveIvrRoute({ ...menu, status: "disabled" }, "1").route.type).toBe("hangup");
  });

  it("validates route and menu definitions", () => {
    expect(validateIvrRoute({ type: "ticket", target: "x" })).toBeNull();
    expect(validateIvrRoute({ type: "ticket" })).toBeNull();
    expect(validateIvrRoute({ type: "bogus" })).toMatch(/type/);
    expect(validateIvrMenu(menu.routes, menu.fallback)).toBeNull();
    expect(validateIvrMenu({ "12": { type: "hangup" } }, menu.fallback)).toMatch(/digit/);
  });

  it("escapes TwiML text", () => {
    expect(escapeTwiml('<say>"hi" & bye</say>')).toBe("&lt;say&gt;&quot;hi&quot; &amp; bye&lt;/say&gt;");
  });
});

describe("Twilio REST client", () => {
  const config = { accountSid: "AC123", authToken: AUTH };

  it("reads config from env and ignores placeholders", () => {
    expect(twilioConfigFromEnv({ TWILIO_ACCOUNT_SID: "AC123", TWILIO_AUTH_TOKEN: AUTH })).toEqual(config);
    expect(twilioConfigFromEnv({ TWILIO_ACCOUNT_SID: "AC_placeholder", TWILIO_AUTH_TOKEN: AUTH })).toBeNull();
  });

  it("places a call with basic auth and form body", async () => {
    let captured: any = null;
    const fetchImpl = fakeFetch(async (url, init) => {
      captured = { url, init };
      return json({ sid: "CA1", status: "queued" });
    });
    const result = await placeCall(config, { to: "+234", from: "+235", twiml: "<Response/>" }, fetchImpl);
    expect(result).toEqual({ sid: "CA1", status: "queued" });
    expect(captured.url).toContain("/Accounts/AC123/Calls.json");
    expect(captured.init.headers.Authorization).toBe(`Basic ${Buffer.from("AC123:" + AUTH).toString("base64")}`);
    expect((captured.init.body as URLSearchParams).get("To")).toBe("+234");
  });

  it("throws TwilioApiError on non-2xx", async () => {
    const fetchImpl = fakeFetch(async () => new Response("forbidden", { status: 403 }));
    await expect(placeCall(config, { to: "+234", from: "+235" }, fetchImpl)).rejects.toThrow(TwilioApiError);
  });

  it("fetches call and recording metadata", async () => {
    const fetchImpl = fakeFetch(async () => json({ sid: "CA1", status: "completed", duration: "42", uri: "/u" }));
    expect((await getCall(config, "CA1", fetchImpl)).status).toBe("completed");
  });
});
