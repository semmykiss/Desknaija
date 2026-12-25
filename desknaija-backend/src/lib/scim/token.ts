/**
 * SCIM provisioning token format, generation and verification.
 *
 * Token format:  dns_<16 hex tokenId>_<43 char base64url secret>  (256-bit secret)
 * Display:       prefix = dns_<tokenId>  (safe to show in lists and audit logs)
 * At rest:       secretHash = sha256("<tokenId>.<secret>") hex
 *
 * The secret is 256 bits of CSPRNG output, so a fast hash is appropriate and
 * lookups by tokenId stay O(1). Comparison is constant time. The full token is
 * returned only by the create response.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const SCIM_TOKEN_PREFIX = "dns";

const TOKEN_ID_CHARS = 16; // 8 random bytes, hex
const SECRET_CHARS = 43; // 32 random bytes, unpadded base64url
const TOKEN_RE = new RegExp(
  `^dns_([0-9a-f]{${TOKEN_ID_CHARS}})_([A-Za-z0-9_-]{${SECRET_CHARS}})$`,
);
const HASH_RE = /^[0-9a-f]{64}$/;

export type ParsedScimToken = { tokenId: string; secret: string };

export function parseScimToken(
  raw: string | null | undefined,
): ParsedScimToken | null {
  if (typeof raw !== "string") return null;
  const match = TOKEN_RE.exec(raw.trim());
  if (!match) return null;
  return { tokenId: match[1], secret: match[2] };
}

export function hashScimTokenSecret(tokenId: string, secret: string): string {
  return createHash("sha256")
    .update(`${tokenId}.${secret}`, "utf8")
    .digest("hex");
}

export function verifyScimTokenSecret(
  tokenId: string,
  secret: string,
  storedHash: string,
): boolean {
  if (typeof storedHash !== "string" || !HASH_RE.test(storedHash)) return false;
  const expected = Buffer.from(hashScimTokenSecret(tokenId, secret), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return expected.length === stored.length && timingSafeEqual(expected, stored);
}

export type GeneratedScimToken = {
  /** Full token - shown once at creation, never stored. */
  token: string;
  /** Public lookup id (also embedded in the prefix). */
  tokenId: string;
  /** Display-safe prefix (`dns_<tokenId>`). */
  prefix: string;
  /** Hash persisted in `scim_tokens.secret_hash`. */
  secretHash: string;
};

export function generateScimToken(): GeneratedScimToken {
  const tokenId = randomBytes(TOKEN_ID_CHARS / 2).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  return {
    token: `${SCIM_TOKEN_PREFIX}_${tokenId}_${secret}`,
    tokenId,
    prefix: `${SCIM_TOKEN_PREFIX}_${tokenId}`,
    secretHash: hashScimTokenSecret(tokenId, secret),
  };
}
