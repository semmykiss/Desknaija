/**
 * Twilio webhook request validation.
 *
 * Official scheme (Twilio Docs - "Validate requests from Twilio"):
 *   X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + sortedParams))
 * where `url` is the full request URL (including query string) and
 * `sortedParams` is the concatenation of key+value for every POST form field,
 * ordered lexicographically by key. Comparison is constant-time.
 *
 * This is a hand-written implementation (no SDK package). The auth token is
 * NEVER logged or returned - it comes from the environment/server only.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const TWILIO_SIGNATURE_HEADER = "x-twilio-signature";
/** Default replay tolerance; Twilio does not mandate one, but we reject stale requests. */
export const TWILIO_TOLERANCE_SECONDS = 300;

/** Build the canonical string Twilio signs: url + sorted key/value pairs. */
export function twilioCanonicalString(
  url: string,
  params: Record<string, string | string[] | undefined>,
): string {
  const keys = Object.keys(params)
    .filter((k) => k !== TWILIO_SIGNATURE_HEADER)
    .sort();
  let canonical = url;
  for (const key of keys) {
    const raw = params[key];
    const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
    for (const value of values) canonical += `${key}${value}`;
  }
  return canonical;
}

/** Compute the expected base64 HMAC-SHA1 signature. */
export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string | string[] | undefined>,
): string {
  return createHmac("sha1", authToken)
    .update(twilioCanonicalString(url, params))
    .digest("base64");
}

/** Constant-time comparison of two base64 signature strings. */
export function signaturesEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Validate a Twilio webhook request. Returns true only when the supplied
 * signature matches. `params` must be the raw form fields (not JSON).
 */
export function verifyTwilioSignature(params: {
  authToken: string;
  url: string;
  signature: string | null | undefined;
  formParams: Record<string, string | string[] | undefined>;
}): boolean {
  if (!params.authToken || !params.signature) return false;
  const expected = computeTwilioSignature(
    params.authToken,
    params.url,
    params.formParams,
  );
  return signaturesEqual(expected, params.signature);
}

/** Determine whether a request timestamp (seconds) is within tolerance. */
export function isTwilioTimestampFresh(
  timestampSeconds: number,
  nowSeconds = Date.now() / 1000,
): boolean {
  return Math.abs(nowSeconds - timestampSeconds) <= TWILIO_TOLERANCE_SECONDS;
}
