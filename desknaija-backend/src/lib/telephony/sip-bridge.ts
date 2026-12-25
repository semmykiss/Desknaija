/**
 * HTTP SIP bridge client.
 *
 * Raw SIP signalling over UDP/TCP/TLS needs a media gateway (FreeSWITCH,
 * Asterisk, Kamailio, or the ITSP's own softswitch). The bridge exposes three
 * tiny HTTP endpoints on the private network:
 *
 *   POST {gatewayUrl}/calls   originate a call
 *   POST {gatewayUrl}/hangup  tear down a call
 *   GET  {gatewayUrl}/health  readiness probe
 *
 * Every request carries `Authorization: Bearer <gatewaySecret>`. See
 * `docs/phase-3-call-center.md` for the request/response contract and the
 * matching inbound webhook contract implemented at `/api/telephony/sip`.
 */
import { lookup } from "node:dns/promises";
import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";

export type SipBridgeConfig = {
  gatewayUrl: string;
  gatewaySecret: string;
};

export class SipBridgeError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "SipBridgeError";
    this.status = status;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type SipBridgePlaceCallInput = SipBridgeConfig & {
  trunkId: string;
  to: string;
  from: string;
  callerId?: string | null;
  sip: {
    server: string;
    port: number;
    transport: string;
    outboundProxy: string | null;
    username: string | null;
    password: string | null;
    codec: string;
  };
  webhookUrl: string;
  metadata?: Record<string, unknown>;
};

/** Originate a call through the SIP bridge. Returns the bridge's call id. */
export async function placeCallViaSipBridge(
  input: SipBridgePlaceCallInput,
  fetchImpl: FetchLike = fetch,
): Promise<{ callId: string; status: string }> {
  const url = `${input.gatewayUrl.replace(/\/+$/, "")}/calls`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${input.gatewaySecret}`,
      },
      body: JSON.stringify({
        command: "originate",
        trunkId: input.trunkId,
        to: input.to,
        from: input.from,
        callerId: input.callerId ?? input.from,
        sip: input.sip,
        webhookUrl: input.webhookUrl,
        metadata: input.metadata ?? {},
      }),
    });
  } catch (e) {
    throw new SipBridgeError(
      `SIP bridge unreachable: ${e instanceof Error ? e.message : "network error"}`,
      502,
    );
  }
  const text = await res.text();
  if (!res.ok) {
    throw new SipBridgeError(
      `SIP bridge ${res.status}: ${text.slice(0, 200) || "call failed"}`,
      res.status >= 400 && res.status < 600 ? res.status : 502,
    );
  }
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    /* ignore non-JSON 2xx body */
  }
  const callId = String(
    data.callId ?? data.callSid ?? data.id ?? `sip-${Date.now()}`,
  );
  return { callId, status: String(data.status ?? "queued") };
}

export type SipBridgeCallAction =
  | "hold"
  | "resume"
  | "mute"
  | "unmute"
  | "transfer"
  | "conference"
  | "dtmf";

/**
 * Run an in-call control against the SIP bridge.
 * Contract: POST {gatewayUrl}/calls/{callId}/actions with a JSON body
 * `{ action, target?, digits? }`; any 2xx response is treated as accepted.
 */
export async function controlCallViaSipBridge(
  input: SipBridgeConfig & {
    callId: string;
    action: SipBridgeCallAction;
    target?: string;
    digits?: string;
  },
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; status: string }> {
  const url = `${input.gatewayUrl.replace(/\/+$/, "")}/calls/${encodeURIComponent(input.callId)}/actions`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${input.gatewaySecret}`,
      },
      body: JSON.stringify({
        action: input.action,
        ...(input.target ? { target: input.target } : {}),
        ...(input.digits ? { digits: input.digits } : {}),
      }),
    });
  } catch (e) {
    throw new SipBridgeError(
      `SIP bridge unreachable: ${e instanceof Error ? e.message : "network error"}`,
      502,
    );
  }
  const text = await res.text();
  if (!res.ok) {
    throw new SipBridgeError(
      `SIP bridge ${res.status}: ${text.slice(0, 200) || "action failed"}`,
      res.status >= 400 && res.status < 600 ? res.status : 502,
    );
  }
  let status = "accepted";
  try {
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (typeof data.status === "string") status = data.status;
  } catch {
    /* ignore non-JSON 2xx body */
  }
  return { ok: true, status };
}

export type SipBridgeWebRtcSession = {
  wsUrl: string;
  sipUri: string;
  username: string;
  password: string;
  displayName: string | null;
  iceServers: RTCIceServerLike[];
  expiresAt: string | null;
};

export type RTCIceServerLike = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

/**
 * Ask the SIP bridge for temporary browser WebRTC (SIP over WebSocket)
 * credentials. Contract: POST {gatewayUrl}/webrtc/session with JSON
 * `{ trunkId, userId, numberE164, callerId, identity, webhookUrl }`.
 * The bridge returns `{ wsUrl, sipUri, username, password, displayName?,
 * iceServers?, expiresAt? }`. Credentials are short-lived and never persisted.
 */
export async function createSipBridgeWebRtcSession(
  input: SipBridgeConfig & {
    trunkId: string;
    userId: string;
    numberE164: string;
    callerId?: string | null;
    identity: string;
    webhookUrl: string;
  },
  fetchImpl: FetchLike = fetch,
): Promise<SipBridgeWebRtcSession> {
  if (!/^[a-z0-9._-]{1,64}$/i.test(input.identity)) {
    throw new SipBridgeError("Invalid softphone identity", 400);
  }
  const url = `${input.gatewayUrl.replace(/\/+$/, "")}/webrtc/session`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${input.gatewaySecret}`,
      },
      body: JSON.stringify({
        trunkId: input.trunkId,
        userId: input.userId,
        numberE164: input.numberE164,
        callerId: input.callerId ?? input.numberE164,
        identity: input.identity,
        webhookUrl: input.webhookUrl,
      }),
    });
  } catch (e) {
    throw new SipBridgeError(
      `SIP bridge unreachable: ${e instanceof Error ? e.message : "network error"}`,
      502,
    );
  }
  const text = await res.text();
  if (!res.ok) {
    throw new SipBridgeError(
      `SIP bridge ${res.status}: ${text.slice(0, 200) || "WebRTC session failed"}`,
      res.status >= 400 && res.status < 600 ? res.status : 502,
    );
  }
  let data: Record<string, unknown>;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new SipBridgeError("SIP bridge returned invalid WebRTC session JSON", 502);
  }
  const wsUrl = typeof data.wsUrl === "string" ? data.wsUrl.trim() : "";
  const sipUri = typeof data.sipUri === "string" ? data.sipUri.trim() : "";
  const username = typeof data.username === "string" ? data.username.trim() : "";
  const password = typeof data.password === "string" ? data.password : "";
  if (!wsUrl || !sipUri || !username || !password) {
    throw new SipBridgeError(
      "SIP bridge WebRTC session is missing wsUrl, sipUri, username or password",
      502,
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(wsUrl);
  } catch {
    throw new SipBridgeError("SIP bridge returned an invalid wsUrl", 502);
  }
  const localHttp =
    parsed.protocol === "ws:" &&
    (parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1");
  if (parsed.protocol !== "wss:" && !localHttp) {
    throw new SipBridgeError(
      "SIP bridge WebRTC wsUrl must use wss:// (ws:// is only allowed for localhost)",
      502,
    );
  }
  if (!/^sips?:/i.test(sipUri)) {
    throw new SipBridgeError("SIP bridge returned an invalid sipUri", 502);
  }
  const iceServers = Array.isArray(data.iceServers)
    ? (data.iceServers as unknown[]).filter((s) => {
        if (!s || typeof s !== "object") return false;
        const urls = (s as RTCIceServerLike).urls;
        return (
          typeof urls === "string" ||
          (Array.isArray(urls) && urls.every((u) => typeof u === "string"))
        );
      }).slice(0, 8) as RTCIceServerLike[]
    : [];
  return {
    wsUrl,
    sipUri,
    username,
    password,
    displayName:
      typeof data.displayName === "string" && data.displayName.trim()
        ? data.displayName.trim().slice(0, 120)
        : null,
    iceServers,
    expiresAt:
      typeof data.expiresAt === "string" && data.expiresAt.trim()
        ? data.expiresAt.trim()
        : null,
  };
}

/** Ask the SIP bridge to end a call (best-effort). */
export async function hangupViaSipBridge(
  input: SipBridgeConfig & { callId: string },
  fetchImpl: FetchLike = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(
      `${input.gatewayUrl.replace(/\/+$/, "")}/hangup`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${input.gatewaySecret}`,
        },
        body: JSON.stringify({ callId: input.callId }),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}

/** Readiness probe for the SIP bridge (`GET /health`). */
export async function testSipBridge(
  input: SipBridgeConfig,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const started = Date.now();
  try {
    const res = await fetchImpl(
      `${input.gatewayUrl.replace(/\/+$/, "")}/health`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${input.gatewaySecret}` },
      },
    );
    const latencyMs = Date.now() - started;
    const text = (await res.text()).slice(0, 160);
    return {
      ok: res.ok,
      message: res.ok
        ? `SIP bridge healthy${text ? `: ${text}` : ""}`
        : `SIP bridge returned ${res.status}${text ? `: ${text}` : ""}`,
      latencyMs,
    };
  } catch (e) {
    return {
      ok: false,
      message: `SIP bridge unreachable: ${e instanceof Error ? e.message : "network error"}`,
      latencyMs: Date.now() - started,
    };
  }
}

/**
 * Lightweight reachability check for the SIP signalling endpoint itself.
 * TCP/TLS performs a socket connect; UDP resolves DNS (true UDP reachability is
 * media-gateway territory and is covered by the bridge health check).
 */
export async function probeSipEndpoint(params: {
  host: string;
  port: number;
  transport: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const started = Date.now();
  const timeoutMs = params.timeoutMs ?? 3000;

  if (params.transport === "udp") {
    try {
      const result = await lookup(params.host);
      return {
        ok: true,
        message: `SIP server resolves to ${result.address}. UDP signalling is verified by the SIP bridge or a test call.`,
        latencyMs: Date.now() - started,
      };
    } catch {
      return {
        ok: false,
        message: `Could not resolve SIP server "${params.host}"`,
        latencyMs: Date.now() - started,
      };
    }
  }

  return new Promise((resolve) => {
    const socket =
      params.transport === "tls"
        ? tlsConnect({
            host: params.host,
            port: params.port,
            servername: params.host,
            timeout: timeoutMs,
            rejectUnauthorized: false,
          })
        : netConnect({ host: params.host, port: params.port, timeout: timeoutMs });
    let settled = false;
    const done = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, message, latencyMs: Date.now() - started });
    };
    socket.once(params.transport === "tls" ? "secureConnect" : "connect", () =>
      done(
        true,
        `Connected to ${params.host}:${params.port} over ${params.transport.toUpperCase()}`,
      ),
    );
    socket.once("timeout", () =>
      done(false, `Timed out connecting to ${params.host}:${params.port}`),
    );
    socket.once("error", (err: Error) =>
      done(false, `Could not connect to ${params.host}:${params.port}: ${err.message}`),
    );
  });
}
