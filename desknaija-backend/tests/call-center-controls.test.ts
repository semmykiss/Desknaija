/**
 * Call center controls tests - pure unit tests (no DB, no network).
 * Covers per-number dial policy/spend caps, transcription config/request
 * shape, Twilio Voice token signing, recording media fetching and the
 * browser softphone / voicemail contracts.
 */
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  estimateSpendCents,
  evaluateDialPolicy,
  formatNaira,
  parseNumberDialPolicy,
  MAX_COST_PER_MINUTE_CENTS,
} from "@/lib/telephony/policy";
import {
  resolveTranscriptionConfig,
  publicTranscriptionConfig,
  transcribeAudio,
  TranscriptionError,
  DEFAULT_TRANSCRIPTION_MODEL,
} from "@/lib/ai/transcription";
import {
  createTwilioAccessToken,
  twilioClientIdentity,
  twilioSoftphoneConfigFromEnv,
} from "@/lib/telephony/twilio-token";
import {
  fetchBridgeRecordingMedia,
  fetchTwilioRecordingMedia,
  readMediaBytes,
  recordingResponseHeaders,
  RecordingMediaError,
} from "@/lib/telephony/recording-media";
import {
  createSipBridgeWebRtcSession,
  SipBridgeError,
} from "@/lib/telephony/sip-bridge";
import { voicemailTwiML, clientTwiML } from "@/lib/telephony/webhook";
import { validateIvrMenu, resolveIvrRoute } from "@/lib/telephony/ivr";
import type { TwilioConfig } from "@/lib/telephony/twilio";

function fakeFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return (async (input: any, init?: any) =>
    handler(String(input), init)) as typeof fetch;
}

const twilio: TwilioConfig = {
  accountSid: "AC_test_fixture_account_sid",
  authToken: "secret-token-value",
};

describe("per-number dial policy", () => {
  it("parses limits and treats blanks as unlimited", () => {
    const parsed = parseNumberDialPolicy({});
    expect(parsed).toEqual({ ok: true, value: {} });

    const blank = parseNumberDialPolicy({
      maxCallsPerHour: null,
      maxCallsPerDay: "",
      monthlySpendCapCents: null,
      costPerMinuteCents: "",
    });
    expect(blank.ok).toBe(true);
    if (blank.ok) {
      expect(blank.value).toEqual({
        maxCallsPerHour: null,
        maxCallsPerDay: null,
        monthlySpendCapCents: null,
        costPerMinuteCents: 0,
      });
    }
  });

  it("rejects invalid limits", () => {
    const bad = parseNumberDialPolicy({ maxCallsPerHour: 0 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("Calls per hour");

    const fractional = parseNumberDialPolicy({ maxCallsPerDay: 2.5 });
    expect(fractional.ok).toBe(false);

    const tooSmallCap = parseNumberDialPolicy({ monthlySpendCapCents: 50 });
    expect(tooSmallCap.ok).toBe(false);

    const negativeRate = parseNumberDialPolicy({ costPerMinuteCents: -1 });
    expect(negativeRate.ok).toBe(false);

    const tooFast = parseNumberDialPolicy({
      costPerMinuteCents: MAX_COST_PER_MINUTE_CENTS + 1,
    });
    expect(tooFast.ok).toBe(false);
  });

  it("estimates spend rounded up per billed minute", () => {
    expect(estimateSpendCents(0, 1200)).toBe(0);
    expect(estimateSpendCents(30, 1200)).toBe(600);
    expect(estimateSpendCents(61, 1200)).toBe(1220);
    expect(estimateSpendCents(-5, 1200)).toBe(0);
    expect(estimateSpendCents(60, 0)).toBe(0);
  });

  it("formats naira from kobo", () => {
    expect(formatNaira(0)).toBe("₦0.00");
    expect(formatNaira(250000)).toBe("₦2,500.00");
  });

  it("blocks hourly and daily rate limit breaches", () => {
    const policy = {
      maxCallsPerHour: 2,
      maxCallsPerDay: 5,
      monthlySpendCapCents: null,
      costPerMinuteCents: 0,
    };
    expect(
      evaluateDialPolicy(policy, {
        callsLastHour: 1,
        callsLastDay: 1,
        secondsThisMonth: 0,
      }),
    ).toEqual({ allowed: true, estimatedSpendCents: 0 });

    const hour = evaluateDialPolicy(policy, {
      callsLastHour: 2,
      callsLastDay: 2,
      secondsThisMonth: 0,
    });
    expect(hour.allowed).toBe(false);
    if (!hour.allowed) {
      expect(hour.code).toBe("rate_hour");
      expect(hour.limit).toBe(2);
    }

    const day = evaluateDialPolicy(policy, {
      callsLastHour: 0,
      callsLastDay: 5,
      secondsThisMonth: 0,
    });
    expect(day.allowed).toBe(false);
    if (!day.allowed) expect(day.code).toBe("rate_day");
  });

  it("blocks when accrued spend reaches or would cross the monthly cap", () => {
    const policy = {
      maxCallsPerHour: null,
      maxCallsPerDay: null,
      monthlySpendCapCents: 1000, // ₦10.00
      costPerMinuteCents: 600, // ₦6.00/min
    };
    // 60s at 600 kobo = 600 spent; one more minute would be 1200 > 1000.
    const nearCap = evaluateDialPolicy(policy, {
      callsLastHour: 0,
      callsLastDay: 0,
      secondsThisMonth: 60,
    });
    expect(nearCap.allowed).toBe(false);
    if (!nearCap.allowed) {
      expect(nearCap.code).toBe("spend_cap");
      expect(nearCap.current).toBe(600);
      expect(nearCap.message).toContain("₦10.00");
    }

    // 30s at 600 = 300 spent; +600 = 900 <= 1000 allowed.
    const underCap = evaluateDialPolicy(policy, {
      callsLastHour: 0,
      callsLastDay: 0,
      secondsThisMonth: 30,
    });
    expect(underCap).toEqual({ allowed: true, estimatedSpendCents: 300 });

    // Unpriced numbers never trigger a spend cap.
    const free = evaluateDialPolicy(
      { ...policy, costPerMinuteCents: 0 },
      { callsLastHour: 0, callsLastDay: 0, secondsThisMonth: 3600 },
    );
    expect(free.allowed).toBe(true);
  });
});

describe("voicemail transcription", () => {
  it("resolves unavailable/live/mock modes safely", () => {
    expect(resolveTranscriptionConfig({})).toBeNull();
    expect(
      resolveTranscriptionConfig({ TRANSCRIPTION_API_KEY: "placeholder-key" }),
    ).toBeNull();

    const live = resolveTranscriptionConfig({
      TRANSCRIPTION_API_KEY: "sk-live-123",
      TRANSCRIPTION_MODEL: "whisper-large-v3",
      TRANSCRIPTION_BASE_URL: "https://api.groq.com/openai/v1/",
      TRANSCRIPTION_TIMEOUT_MS: "500",
    });
    expect(live).toMatchObject({
      provider: "openai",
      live: true,
      apiKey: "sk-live-123",
      model: "whisper-large-v3",
      baseUrl: "https://api.groq.com/openai/v1",
      timeoutMs: 1000,
    });

    const fallback = resolveTranscriptionConfig({ AI_API_KEY: "sk-ai-123" });
    expect(fallback?.model).toBe(DEFAULT_TRANSCRIPTION_MODEL);
    expect(fallback?.baseUrl).toBe("https://api.openai.com/v1");

    const mock = resolveTranscriptionConfig({
      TRANSCRIPTION_PROVIDER: "mock",
    });
    expect(mock).toMatchObject({ provider: "mock", live: false });
    expect(publicTranscriptionConfig(mock)).toEqual({
      configured: true,
      mode: "mock",
      provider: "mock",
      model: DEFAULT_TRANSCRIPTION_MODEL,
    });
    expect(publicTranscriptionConfig(null)).toEqual({
      configured: false,
      mode: "unavailable",
    });
  });

  it("posts multipart audio to an OpenAI-compatible endpoint", async () => {
    let seenUrl = "";
    let seenAuth = "";
    const seen: { body?: FormData } = {};
    const config = {
      provider: "openai" as const,
      apiKey: "sk-live-123",
      model: "whisper-1",
      baseUrl: "https://api.openai.com/v1",
      timeoutMs: 5000,
      live: true,
    };
    const fetchImpl = fakeFetch(async (url, init) => {
      seenUrl = url;
      seenAuth = String((init?.headers as Record<string, string>)?.authorization);
      seen.body = init?.body as FormData;
      return new Response(JSON.stringify({ text: "  Hello from voicemail  " }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const audio = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" });
    const result = await transcribeAudio(
      config,
      { audio, filename: "vm.mp3" },
      fetchImpl,
    );
    expect(result).toEqual({
      text: "Hello from voicemail",
      provider: "openai",
      model: "whisper-1",
    });
    expect(seenUrl).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(seenAuth).toBe("Bearer sk-live-123");
    expect(seen.body?.get("model")).toBe("whisper-1");
    expect(seen.body?.get("response_format")).toBe("json");
  });

  it("returns a deterministic mock transcript without calling the network", async () => {
    const config = resolveTranscriptionConfig({
      TRANSCRIPTION_PROVIDER: "mock",
    })!;
    let called = false;
    const fetchImpl = fakeFetch(async () => {
      called = true;
      return new Response("{}");
    });
    const result = await transcribeAudio(
      config,
      { audio: new Blob(["abc"]) },
      fetchImpl,
    );
    expect(called).toBe(false);
    expect(result.provider).toBe("mock");
    expect(result.text).toContain("Mock transcript");
  });

  it("surfaces provider failures and rejects empty audio", async () => {
    const config = {
      provider: "openai" as const,
      apiKey: "sk-live-123",
      model: "whisper-1",
      baseUrl: "https://api.openai.com/v1",
      timeoutMs: 5000,
      live: true,
    };
    await expect(
      transcribeAudio(config, { audio: new Blob([]) }, fakeFetch(async () => new Response("{}"))),
    ).rejects.toBeInstanceOf(TranscriptionError);

    const failure = transcribeAudio(
      config,
      { audio: new Blob(["abc"]) },
      fakeFetch(async () => new Response("bad key", { status: 401 })),
    );
    await expect(failure).rejects.toMatchObject({
      name: "TranscriptionError",
      status: 401,
    });
  });
});

describe("Twilio Voice SDK access tokens", () => {
  it("creates a signed HS256 token with voice grants", () => {
    const now = 1_700_000_000_000;
    const result = createTwilioAccessToken({
      accountSid: twilio.accountSid,
      authToken: twilio.authToken,
      identity: "tenant-desknaija-demo",
      ttlSeconds: 3600,
      twimlAppSid: "APtestFixtureTwimlAppSid",
      now,
    });
    const [header, payload, signature] = result.token.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({
      alg: "HS256",
      typ: "JWT",
    });
    const body = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(body.iss).toBe(twilio.accountSid);
    expect(body.sub).toBe(twilio.accountSid);
    expect(body.grants.identity).toBe("tenant-desknaija-demo");
    expect(body.grants.voice.incoming).toEqual({ allow: true });
    expect(body.grants.voice.outgoing).toEqual({
      application_sid: "APtestFixtureTwimlAppSid",
    });
    expect(body.iat).toBe(1_700_000_000);
    expect(body.exp).toBe(1_700_003_600);

    const expected = createHmac("sha256", twilio.authToken)
      .update(`${header}.${payload}`)
      .digest("base64url");
    expect(signature).toBe(expected);
    expect(result.expiresAt).toBe((1_700_000_000 + 3600) * 1000);
  });

  it("omits outgoing grant without a TwiML app and clamps TTL", () => {
    const result = createTwilioAccessToken({
      accountSid: twilio.accountSid,
      authToken: twilio.authToken,
      identity: "tenant-x",
      ttlSeconds: 5,
    });
    expect(result.grant.voice.outgoing).toBeUndefined();
    expect((result.expiresAt - Date.now()) / 1000).toBeLessThanOrEqual(61);
  });

  it("normalizes identities and ignores placeholder TwiML app SIDs", () => {
    expect(twilioClientIdentity("Tenant", "My Workspace!")).toBe(
      "tenant-my-workspace-",
    );
    const config = twilioSoftphoneConfigFromEnv(
      {
        TWILIO_TWIML_APP_SID: "AP_placeholder",
        TWILIO_CLIENT_IDENTITY_PREFIX: "Desk",
      },
      twilio,
    );
    expect(config?.twimlAppSid).toBeNull();
    expect(config?.identityPrefix).toBe("Desk");

    const real = twilioSoftphoneConfigFromEnv(
      { TWILIO_TWIML_APP_SID: "APtestFixtureTwimlAppSid" },
      twilio,
    );
    expect(real?.twimlAppSid).toBe("APtestFixtureTwimlAppSid");
  });
});

describe("recording media proxying", () => {
  it("fetches Twilio recordings with Basic auth and proxy headers", async () => {
    let seenUrl = "";
    let seenAuth = "";
    const fetchImpl = fakeFetch(async (url, init) => {
      seenUrl = url;
      seenAuth = String((init?.headers as Record<string, string>)?.authorization);
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: {
          "content-type": "audio/mpeg",
          "content-length": "4",
        },
      });
    });
    const media = await fetchTwilioRecordingMedia(
      twilio,
      "REtestFixtureRecordingSid",
      { format: "mp3", fetchImpl },
    );
    expect(seenUrl).toContain(
      `/2010-04-01/Accounts/${twilio.accountSid}/Recordings/REtestFixtureRecordingSid.mp3`,
    );
    expect(seenAuth).toBe(
      `Basic ${Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString("base64")}`,
    );
    expect(media.provider).toBe("twilio");
    expect(media.contentType).toBe("audio/mpeg");
    expect(media.contentLength).toBe("4");
    expect(recordingResponseHeaders(media, "../evil name.mp3")).toEqual({
      "content-type": "audio/mpeg",
      "content-length": "4",
      "content-disposition": 'inline; filename=".._evil_name.mp3"',
      "cache-control": "private, no-store",
      "accept-ranges": "none",
    });

    const bytes = await readMediaBytes(media);
    expect(Array.from(bytes.bytes)).toEqual([1, 2, 3, 4]);
  });

  it("fetches SIP bridge recordings with the bearer secret", async () => {
    let seenUrl = "";
    let seenAuth = "";
    const fetchImpl = fakeFetch(async (url, init) => {
      seenUrl = url;
      seenAuth = String((init?.headers as Record<string, string>)?.authorization);
      return new Response(new Blob(["audio"]), {
        status: 200,
        headers: { "content-type": "audio/wav" },
      });
    });
    const media = await fetchBridgeRecordingMedia(
      {
        gatewayUrl: "http://bridge.local:8088/",
        gatewaySecret: "bridge-secret",
        recordingSid: "rec 1",
        callId: "call-1",
      },
      fetchImpl,
    );
    expect(seenUrl).toBe(
      "http://bridge.local:8088/recordings/rec%201?callId=call-1",
    );
    expect(seenAuth).toBe("Bearer bridge-secret");
    expect(media.provider).toBe("sip_bridge");
    expect(media.contentType).toBe("audio/wav");
  });

  it("maps upstream errors and caps in-memory reads", async () => {
    const notFound = fetchTwilioRecordingMedia(twilio, "REmissing", {
      fetchImpl: fakeFetch(async () => new Response("nope", { status: 404 })),
    });
    await expect(notFound).rejects.toMatchObject({
      name: "RecordingMediaError",
      status: 404,
    });

    const network = fetchBridgeRecordingMedia(
      {
        gatewayUrl: "http://bridge.local",
        gatewaySecret: "s",
        recordingSid: "rec",
      },
      fakeFetch(async () => {
        throw new Error("offline");
      }),
    );
    await expect(network).rejects.toMatchObject({
      name: "RecordingMediaError",
      status: 502,
    });

    const media = await fetchTwilioRecordingMedia(twilio, "REabc", {
      fetchImpl: fakeFetch(
        async () =>
          new Response(new Uint8Array(10), {
            status: 200,
            headers: { "content-type": "audio/mpeg" },
          }),
      ),
    });
    await expect(readMediaBytes(media, 4)).rejects.toMatchObject({
      name: "RecordingMediaError",
      status: 413,
    });
  });
});

describe("browser softphone contracts", () => {
  it("requests temporary SIP WebRTC credentials from the bridge", async () => {
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    const fetchImpl = fakeFetch(async (url, init) => {
      seenUrl = url;
      seenInit = init;
      return new Response(
        JSON.stringify({
          wsUrl: "wss://sip.example.ng:7443",
          sipUri: "sip:tenant-desknaija-demo@pbx.example.ng",
          username: "tenant-desknaija-demo",
          password: "temporary-password",
          displayName: "DeskNaija support",
          iceServers: [
            { urls: "stun:stun.l.google.com:19302" },
            { urls: ["turn:turn.example.ng:3478"], username: "u", credential: "c" },
          ],
          expiresAt: "2026-12-25T16:00:00.000Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const session = await createSipBridgeWebRtcSession(
      {
        gatewayUrl: "http://bridge.local:8088/",
        gatewaySecret: "bridge-secret",
        trunkId: "trunk-1",
        userId: "user-1",
        numberE164: "+2348012345678",
        callerId: "+2348012345678",
        identity: "agent-user-1",
        webhookUrl: "https://crm.example.ng/api/telephony/sip?tenant=demo&trunk=trunk-1",
      },
      fetchImpl,
    );
    expect(seenUrl).toBe("http://bridge.local:8088/webrtc/session");
    expect(seenInit?.method).toBe("POST");
    expect((seenInit?.headers as Record<string, string>).authorization).toBe(
      "Bearer bridge-secret",
    );
    expect(JSON.parse(String(seenInit?.body))).toMatchObject({
      trunkId: "trunk-1",
      numberE164: "+2348012345678",
      identity: "agent-user-1",
    });
    expect(session).toMatchObject({
      wsUrl: "wss://sip.example.ng:7443",
      sipUri: "sip:tenant-desknaija-demo@pbx.example.ng",
      username: "tenant-desknaija-demo",
      password: "temporary-password",
      displayName: "DeskNaija support",
    });
    expect(session.iceServers).toHaveLength(2);
  });

  it("rejects insecure or incomplete WebRTC sessions", async () => {
    const insecure = createSipBridgeWebRtcSession(
      {
        gatewayUrl: "http://bridge.local",
        gatewaySecret: "s",
        trunkId: "t",
        userId: "u",
        numberE164: "+2348012345678",
        identity: "agent-1",
        webhookUrl: "https://example.ng/hook",
      },
      fakeFetch(async () =>
        new Response(
          JSON.stringify({
            wsUrl: "ws://public.example.ng:5066",
            sipUri: "sip:a@b",
            username: "a",
            password: "b",
          }),
        ),
      ),
    );
    await expect(insecure).rejects.toBeInstanceOf(SipBridgeError);

    const missing = createSipBridgeWebRtcSession(
      {
        gatewayUrl: "http://bridge.local",
        gatewaySecret: "s",
        trunkId: "t",
        userId: "u",
        numberE164: "+2348012345678",
        identity: "agent-1",
        webhookUrl: "https://example.ng/hook",
      },
      fakeFetch(async () => new Response(JSON.stringify({ wsUrl: "wss://x" }))),
    );
    await expect(missing).rejects.toMatchObject({ status: 502 });

    const badIdentity = createSipBridgeWebRtcSession(
      {
        gatewayUrl: "http://bridge.local",
        gatewaySecret: "s",
        trunkId: "t",
        userId: "u",
        numberE164: "+2348012345678",
        identity: "bad identity!",
        webhookUrl: "https://example.ng/hook",
      },
      fakeFetch(async () => new Response("{}")),
    );
    await expect(badIdentity).rejects.toMatchObject({ status: 400 });
  });

  it("accepts ws:// only for localhost bridges", async () => {
    const local = createSipBridgeWebRtcSession(
      {
        gatewayUrl: "http://127.0.0.1:8088",
        gatewaySecret: "s",
        trunkId: "t",
        userId: "u",
        numberE164: "+2348012345678",
        identity: "agent-1",
        webhookUrl: "https://example.ng/hook",
      },
      fakeFetch(async () =>
        new Response(
          JSON.stringify({
            wsUrl: "ws://127.0.0.1:8088/ws",
            sipUri: "sip:agent-1@127.0.0.1",
            username: "agent-1",
            password: "pw",
          }),
        ),
      ),
    );
    await expect(local).resolves.toMatchObject({
      wsUrl: "ws://127.0.0.1:8088/ws",
    });
  });
});

describe("voicemail and softphone TwiML / IVR routes", () => {
  it("builds voicemail TwiML with an escaped recording action", () => {
    const xml = voicemailTwiML(
      "https://crm.example.ng/api/telephony/voicemail?tenant=a&b=1",
      'Leave a "message" & hang up',
    );
    expect(xml).toContain(
      'action="https://crm.example.ng/api/telephony/voicemail?tenant=a&amp;b=1"',
    );
    expect(xml).toContain("<Record maxLength=\"120\"");
    expect(xml).toContain("Leave a &quot;message&quot; &amp; hang up");
    expect(voicemailTwiML("https://x.test/hook")).toContain(
      "Please leave a message after the tone",
    );
  });

  it("builds client TwiML that rings browser softphones", () => {
    const xml = clientTwiML("tenant-desk <x>", {
      message: "Connecting you & your team",
      callerId: "+2348012345678",
    });
    expect(xml).toContain('<Dial callerId="+2348012345678">');
    expect(xml).toContain("<Client>tenant-desk &lt;x&gt;</Client>");
    expect(xml).toContain("Connecting you &amp; your team");
    expect(clientTwiML("tenant-desk")).toContain(
      "<Dial><Client>tenant-desk</Client></Dial>",
    );
  });

  it("validates and resolves voicemail/client IVR routes", () => {
    expect(
      validateIvrMenu(
        {
          "1": { type: "voicemail", label: "Leave a message" },
          "2": { type: "client" },
          "3": { type: "forward", target: "+2348012345678" },
        },
        { type: "hangup" },
      ),
    ).toBeNull();
    expect(
      validateIvrMenu({ "1": { type: "voicemail" } }, { type: "hangup" }),
    ).toBeNull();

    const menu = {
      id: "m1",
      greeting: "Hello",
      status: "active" as const,
      routes: {
        "1": { type: "voicemail" as const, label: "Leave a message" },
        "2": { type: "client" as const },
      },
      fallback: { type: "hangup" as const },
    };
    const vm = resolveIvrRoute(menu, "1");
    expect(vm.route).toEqual({
      type: "voicemail",
      label: "Leave a message",
    });
    const client = resolveIvrRoute(menu, "2");
    expect(client.route).toEqual({ type: "client" });
  });
});
