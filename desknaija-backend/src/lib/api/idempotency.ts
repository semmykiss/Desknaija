/**
 * Idempotency-Key rules and request fingerprints - pure helpers.
 *
 * A request is identified by (API key, Idempotency-Key). The fingerprint also
 * covers the HTTP method, path + query and the raw request body, so reusing a
 * key with a different payload is rejected instead of silently replaying.
 */
import { createHash } from "node:crypto";

export const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const IDEMPOTENCY_MIN_LENGTH = 8;
export const IDEMPOTENCY_MAX_LENGTH = 255;

/** Visible ASCII only (no whitespace), 8-255 characters. */
const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{8,255}$/;

export function isValidIdempotencyKey(
  value: string | null | undefined,
): value is string {
  return typeof value === "string" && IDEMPOTENCY_KEY_RE.test(value);
}

export function idempotencyFingerprint(
  method: string,
  pathWithQuery: string,
  rawBody: string,
): string {
  return createHash("sha256")
    .update(`${method.toUpperCase()}\n${pathWithQuery}\n`, "utf8")
    .update(rawBody ?? "", "utf8")
    .digest("hex");
}
