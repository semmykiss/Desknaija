/**
 * Secret encryption at rest.
 *
 * Channel credentials (e.g. the Microsoft Graph client secret) must never be
 * stored in plaintext or returned by the API. They are sealed with
 * AES-256-GCM under a deployment master key:
 *
 *   APP_ENCRYPTION_KEY = <base64 32 bytes | 64 hex chars | passphrase>
 *
 * A random 16-byte salt per secret is fed through scrypt to derive the
 * encryption key, so rotating the master key invalidates old ciphertext
 * (decryption fails closed) and the same plaintext never produces the same
 * ciphertext.
 *
 * Format: enc:v1:<salt>:<iv>:<tag>:<ciphertext> (base64url parts).
 */
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const PREFIX = "enc:v1:";
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const SALT_BYTES = 16;

export class SecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretError";
  }
}

/** True when a deployment master key is configured. */
export function encryptionConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.APP_ENCRYPTION_KEY && env.APP_ENCRYPTION_KEY.trim());
}

function deriveKey(master: string, salt: Buffer): Buffer {
  return scryptSync(master, salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
}

function masterKey(env: Record<string, string | undefined>): string {
  const raw = env.APP_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new SecretError(
      "APP_ENCRYPTION_KEY is not configured. Set it before saving channel credentials.",
    );
  }
  return raw;
}

/** Encrypt a secret for storage. Throws SecretError when no master key exists. */
export function encryptSecret(
  plaintext: string,
  env: Record<string, string | undefined> = process.env,
): string {
  if (!plaintext) throw new SecretError("Cannot encrypt an empty secret");
  const master = masterKey(env);
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = deriveKey(master, salt);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${salt.toString("base64url")}:${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

/** Decrypt a stored secret. Throws SecretError on malformed input or auth failure. */
export function decryptSecret(
  stored: string,
  env: Record<string, string | undefined> = process.env,
): string {
  if (!stored?.startsWith(PREFIX))
    throw new SecretError("Secret is not in the expected encrypted format");
  const master = masterKey(env);
  const parts = stored.slice(PREFIX.length).split(":");
  if (parts.length !== 4) throw new SecretError("Secret payload is malformed");
  const [saltB64, ivB64, tagB64, dataB64] = parts;
  try {
    const salt = Buffer.from(saltB64, "base64url");
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const data = Buffer.from(dataB64, "base64url");
    const key = deriveKey(master, salt);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    // Wrong master key, tampered ciphertext, or corrupt payload - never leak details.
    throw new SecretError(
      "Secret could not be decrypted with the configured key",
    );
  }
}

export function isEncryptedSecret(value: string | null | undefined): boolean {
  return Boolean(value?.startsWith(PREFIX));
}

/** Display-safe hint: never returns the secret, only its last 4 characters. */
export function secretHint(
  plaintext: string | null | undefined,
): string | null {
  if (!plaintext) return null;
  return plaintext.length <= 4 ? "••••" : `••••${plaintext.slice(-4)}`;
}

/** Cryptographically random token (clientState, API keys, webhook secrets). */
export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

/** Constant-time string comparison for shared secrets. */
export function safeEqual(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
