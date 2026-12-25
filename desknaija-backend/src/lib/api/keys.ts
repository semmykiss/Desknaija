/**
 * API key format, generation, parsing and secret verification.
 *
 * Key format:  dnk_<16 hex keyId>_<43 char base64url secret>   (256-bit secret)
 * Display:     prefix = dnk_<keyId>  (safe to show in lists and audit logs)
 * At rest:     secretHash = sha256("<keyId>.<secret>") hex
 *
 * The secret is 256 bits of CSPRNG output, so a fast keyed hash is appropriate
 * (no password stretching needed) and lookups by keyId stay O(1). Comparison
 * is constant time. The full key is returned only by the create response.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const API_KEY_PREFIX = "dnk";
export const API_KEY_DEFAULT_RATE_LIMIT = 60;
export const API_KEY_MIN_RATE_LIMIT = 1;
export const API_KEY_MAX_RATE_LIMIT = 6000;

const KEY_ID_CHARS = 16; // 8 random bytes, hex
const SECRET_CHARS = 43; // 32 random bytes, unpadded base64url
const KEY_RE = new RegExp(
  `^dnk_([0-9a-f]{${KEY_ID_CHARS}})_([A-Za-z0-9_-]{${SECRET_CHARS}})$`,
);
const HASH_RE = /^[0-9a-f]{64}$/;

export type ParsedApiKey = { keyId: string; secret: string };

export function parseApiKey(
  raw: string | null | undefined,
): ParsedApiKey | null {
  if (typeof raw !== "string") return null;
  const match = KEY_RE.exec(raw.trim());
  if (!match) return null;
  return { keyId: match[1], secret: match[2] };
}

export function hashApiKeySecret(keyId: string, secret: string): string {
  return createHash("sha256")
    .update(`${keyId}.${secret}`, "utf8")
    .digest("hex");
}

export function verifyApiKeySecret(
  keyId: string,
  secret: string,
  storedHash: string,
): boolean {
  if (typeof storedHash !== "string" || !HASH_RE.test(storedHash)) return false;
  const expected = Buffer.from(hashApiKeySecret(keyId, secret), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return expected.length === stored.length && timingSafeEqual(expected, stored);
}

export type GeneratedApiKey = {
  /** Full key - shown once at creation, never stored. */
  key: string;
  /** Public lookup id (also embedded in the prefix). */
  keyId: string;
  /** Display-safe prefix (`dnk_<keyId>`). */
  prefix: string;
  /** Hash persisted in `api_keys.secret_hash`. */
  secretHash: string;
};

export function generateApiKey(): GeneratedApiKey {
  const keyId = randomBytes(KEY_ID_CHARS / 2).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  return {
    key: `${API_KEY_PREFIX}_${keyId}_${secret}`,
    keyId,
    prefix: `${API_KEY_PREFIX}_${keyId}`,
    secretHash: hashApiKeySecret(keyId, secret),
  };
}
