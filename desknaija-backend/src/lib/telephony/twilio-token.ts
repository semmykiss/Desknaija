/**
 * Twilio browser Voice SDK access tokens (plain HS256 JWT - no Twilio SDK).
 *
 * Access tokens are short-lived and scoped to a workspace identity. The Voice
 * grant allows incoming calls to ring browser devices registered with the same
 * identity, and outbound calls when a TwiML App SID is configured.
 */
import { createHmac } from "node:crypto";
import type { TwilioConfig } from "./twilio";

export type TwilioSoftphoneConfig = TwilioConfig & {
  twimlAppSid: string | null;
  identityPrefix: string;
};

export function twilioSoftphoneConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
  base: TwilioConfig | null,
): TwilioSoftphoneConfig | null {
  if (!base) return null;
  const raw = (env.TWILIO_TWIML_APP_SID ?? "").trim();
  const twimlAppSid =
    raw && !raw.startsWith("AP_placeholder") && /^AP[a-zA-Z0-9]{10,}$/.test(raw)
      ? raw
      : null;
  return {
    ...base,
    twimlAppSid,
    identityPrefix: (env.TWILIO_CLIENT_IDENTITY_PREFIX ?? "tenant").trim() || "tenant",
  };
}

/** Shared browser-device identity for a workspace (rings all online agents). */
export function twilioClientIdentity(
  identityPrefix: string,
  tenantSlug: string,
): string {
  const clean = `${identityPrefix}-${tenantSlug}`
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "-")
    .slice(0, 120);
  return clean || "tenant-workspace";
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export type TwilioAccessTokenInput = {
  accountSid: string;
  authToken: string;
  identity: string;
  ttlSeconds?: number;
  twimlAppSid?: string | null;
  now?: number;
};

export type TwilioAccessTokenResult = {
  token: string;
  identity: string;
  expiresAt: number;
  grant: {
    identity: string;
    voice: {
      incoming: { allow: boolean };
      outgoing?: { application_sid: string };
    };
  };
};

export function createTwilioAccessToken(
  input: TwilioAccessTokenInput,
): TwilioAccessTokenResult {
  if (!input.accountSid || !input.authToken)
    throw new Error("Twilio credentials are required to create an access token");
  if (!input.identity) throw new Error("A client identity is required");
  const now = Math.floor((input.now ?? Date.now()) / 1000);
  const ttl = Math.min(24 * 60 * 60, Math.max(60, input.ttlSeconds ?? 3600));
  const exp = now + ttl;
  const grant = {
    identity: input.identity,
    voice: {
      incoming: { allow: true },
      ...(input.twimlAppSid
        ? { outgoing: { application_sid: input.twimlAppSid } }
        : {}),
    },
  };
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    jti: `${input.accountSid}-${now}-${Math.random().toString(36).slice(2, 10)}`,
    grants: {
      identity: grant.identity,
      voice: grant.voice,
    },
    iat: now,
    exp,
    iss: input.accountSid,
    sub: input.accountSid,
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = createHmac("sha256", input.authToken)
    .update(unsigned)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return {
    token: `${unsigned}.${signature}`,
    identity: input.identity,
    expiresAt: exp * 1000,
    grant,
  };
}
