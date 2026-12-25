/**
 * TOTP (RFC 4226 / RFC 6238) using node:crypto only.
 *
 * Secrets are base32-encoded (RFC 4648, no padding). Codes are 6 digits with
 * a 30-second step and a ±1 step verification window (90 seconds of skew
 * tolerance). Constant-time comparison is used for code checks.
 */
import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.replace(/=+$/, "").replace(/\s/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("Invalid base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Generate a fresh 160-bit (20-byte) secret, base32-encoded (32 chars). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** otpauth:// URI for authenticator apps. */
export function otpauthUri(
  secretBase32: string,
  accountName: string,
  issuer = "DeskNaija",
): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

function totpAt(secretBase32: string, counter: number, digits: number): string {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, "0");
}

/** Current TOTP code for a secret (default: 6 digits, 30s step). */
export function totpCode(
  secretBase32: string,
  now: Date = new Date(),
  digits = 6,
  step = 30,
): string {
  return totpAt(secretBase32, Math.floor(now.getTime() / 1000 / step), digits);
}

/** Verify a code against a secret with a ±`window` step tolerance. */
export function verifyTotp(
  secretBase32: string | null | undefined,
  code: string,
  now: Date = new Date(),
  window = 1,
  step = 30,
  digits = 6,
): boolean {
  if (!secretBase32 || !code || !/^\d+$/.test(code)) return false;
  const counter = Math.floor(now.getTime() / 1000 / step);
  for (let drift = -window; drift <= window; drift++) {
    const candidate = totpAt(secretBase32, counter + drift, digits);
    const a = Buffer.from(candidate.padStart(digits, "0"));
    const b = Buffer.from(code.padStart(digits, "0"));
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}
