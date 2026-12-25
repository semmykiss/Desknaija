/**
 * Generic SIP trunk configuration helpers (Nigeria-first).
 *
 * A SIP trunk is an ITSP/PBX account that lets DeskNaija send and receive
 * calls over SIP. The app stores the trunk profile (signalling endpoint,
 * credentials, caller ID, Nigerian DIDs) and either:
 *   - originates calls through a small HTTP SIP bridge (FreeSWITCH/Asterisk
 *     adapter) configured with `gatewayUrl` + `gatewaySecret`, or
 *   - lets an existing PBX/SBC drive DeskNaija by posting signed call events
 *     to `/api/telephony/sip`.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { normalizeE164 } from "./phone";

export type SipTransport = "udp" | "tcp" | "tls";
export const SIP_TRANSPORTS: readonly SipTransport[] = ["udp", "tcp", "tls"];

export type SipTrunkInput = {
  name: string;
  country?: string;
  sipServer: string;
  sipPort?: number;
  transport?: SipTransport;
  outboundProxy?: string | null;
  authUsername?: string | null;
  authPassword?: string | null;
  callerId?: string | null;
  didNumbers?: string[];
  codec?: string | null;
  gatewayUrl?: string | null;
  gatewaySecret?: string | null;
};

export type SipTrunkValidation =
  | { ok: true; value: NormalizedSipTrunk }
  | { ok: false; error: string };

export type NormalizedSipTrunk = {
  name: string;
  country: string;
  sipServer: string;
  sipPort: number;
  transport: SipTransport;
  outboundProxy: string | null;
  authUsername: string | null;
  callerId: string | null;
  didNumbers: string[];
  codec: string;
  gatewayUrl: string | null;
};

const HOST_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$/;

export function normalizeSipHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const host = String(value)
    .trim()
    .replace(/^sips?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "");
  if (!host || host.length > 253 || !HOST_RE.test(host)) return null;
  return host.toLowerCase();
}

function normalizeHttpUrl(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/**
 * Validate and normalize a generic SIP trunk profile.
 * Accepts local Nigerian numbers in callerId / DIDs and converts them to E.164.
 */
export function validateSipTrunk(input: SipTrunkInput): SipTrunkValidation {
  const name = input.name?.trim();
  if (!name || name.length < 2 || name.length > 150)
    return { ok: false, error: "Trunk name must be 2-150 characters" };

  const country = (input.country?.trim().toUpperCase() || "NG").slice(0, 2);
  if (!/^[A-Z]{2}$/.test(country))
    return { ok: false, error: "Country must be a 2-letter ISO code (e.g. NG)" };

  const sipServer = normalizeSipHost(input.sipServer);
  if (!sipServer)
    return {
      ok: false,
      error:
        "SIP server must be a hostname or IP address (for example sip.provider.ng)",
    };

  const sipPort = input.sipPort ?? 5060;
  if (!Number.isInteger(sipPort) || sipPort < 1 || sipPort > 65535)
    return { ok: false, error: "SIP port must be between 1 and 65535" };

  const transport = (input.transport ?? "udp") as SipTransport;
  if (!SIP_TRANSPORTS.includes(transport))
    return { ok: false, error: "Transport must be UDP, TCP or TLS" };

  let outboundProxy: string | null = null;
  if (input.outboundProxy?.trim()) {
    outboundProxy = normalizeSipHost(input.outboundProxy);
    if (!outboundProxy)
      return { ok: false, error: "Outbound proxy must be a hostname or IP" };
  }

  let callerId: string | null = null;
  if (input.callerId?.trim()) {
    callerId = normalizeE164(input.callerId, country);
    if (!callerId)
      return {
        ok: false,
        error:
          "Caller ID must be a valid phone number (e.g. +2348012345678 or 08012345678)",
      };
  }

  const didNumbers: string[] = [];
  for (const raw of input.didNumbers ?? []) {
    if (!raw?.trim()) continue;
    const normalized = normalizeE164(raw, country);
    if (!normalized)
      return {
        ok: false,
        error: `DID number "${raw.trim()}" is not a valid phone number`,
      };
    if (!didNumbers.includes(normalized)) didNumbers.push(normalized);
  }

  const codecRaw = input.codec?.trim() || "opus,g711a,g711u";
  if (!/^[a-zA-Z0-9_,.-]+$/.test(codecRaw))
    return {
      ok: false,
      error: "Codecs must be a comma-separated list (e.g. opus,g711a,g711u)",
    };

  let gatewayUrl: string | null = null;
  if (input.gatewayUrl?.trim()) {
    gatewayUrl = normalizeHttpUrl(input.gatewayUrl);
    if (!gatewayUrl)
      return {
        ok: false,
        error: "SIP bridge URL must be a valid http:// or https:// URL",
      };
  }

  return {
    ok: true,
    value: {
      name,
      country,
      sipServer,
      sipPort,
      transport,
      outboundProxy,
      authUsername: input.authUsername?.trim() || null,
      callerId,
      didNumbers,
      codec: codecRaw,
      gatewayUrl,
    },
  };
}

/** Generate a random webhook signing secret for a SIP trunk. */
export function newSipWebhookSecret(): string {
  return `sip_${randomBytes(24).toString("base64url")}`;
}

/** Compute the HMAC-SHA256 signature the SIP bridge must send in `x-desknaija-signature`. */
export function signSipWebhook(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/** Constant-time verification of a SIP webhook signature (accepts optional `sha256=` prefix). */
export function verifySipWebhookSignature(params: {
  secret: string;
  body: string;
  signature: string | null | undefined;
}): boolean {
  if (!params.secret || !params.signature) return false;
  const provided = params.signature.trim().replace(/^sha256=/i, "");
  const expected = signSipWebhook(params.secret, params.body);
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Public webhook URL the SIP bridge posts call events to. */
export function sipWebhookUrl(params: {
  tenantSlug: string;
  trunkId: string;
  env?: Record<string, string | undefined>;
}): string {
  const env = params.env ?? process.env;
  const base = (
    env.SIP_WEBHOOK_BASE_URL?.trim() ||
    env.NEXTAUTH_URL?.trim() ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");
  return `${base}/api/telephony/sip?tenant=${encodeURIComponent(params.tenantSlug)}&trunk=${encodeURIComponent(params.trunkId)}`;
}
