/**
 * signed session tokens for the platform owner console.
 *
 * The console is deliberately isolated from tenant NextAuth sessions: owners
 * live in `platform_owners`, sign in at `/owner/login`, and receive an
 * HttpOnly cookie carrying an HMAC-signed token. A tenant user cannot access
 * the console, and an owner account cannot access a tenant dashboard (owners
 * have no `users` row).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const OWNER_SESSION_COOKIE = "desknaija_owner";
export const OWNER_SESSION_TTL_SECONDS = 12 * 60 * 60;
const DEV_FALLBACK_SECRET = "dev-platform-console-secret-change-me";

export type OwnerSession = {
  ownerId: string;
  email: string;
  /** Expiry as epoch seconds. */
  exp: number;
};

export function ownerSessionSecret(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    env.PLATFORM_SESSION_SECRET?.trim() ||
    env.NEXTAUTH_SECRET?.trim() ||
    DEV_FALLBACK_SECRET
  );
}

function signPayload(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function signOwnerSession(
  owner: { id: string; email: string },
  secret: string,
  nowMs: number = Date.now(),
  ttlSeconds: number = OWNER_SESSION_TTL_SECONDS,
): string {
  const session: OwnerSession = {
    ownerId: owner.id,
    email: owner.email,
    exp: Math.floor(nowMs / 1000) + ttlSeconds,
  };
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString(
    "base64url",
  );
  return `${payload}.${signPayload(payload, secret)}`;
}

export function verifyOwnerSession(
  token: string | null | undefined,
  secret: string,
  nowMs: number = Date.now(),
): OwnerSession | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = signPayload(payload, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const session = parsed as Partial<OwnerSession>;
  if (typeof session.ownerId !== "string" || !session.ownerId) return null;
  if (typeof session.email !== "string" || !session.email) return null;
  if (typeof session.exp !== "number" || session.exp * 1000 <= nowMs)
    return null;
  return { ownerId: session.ownerId, email: session.email, exp: session.exp };
}

/** Cookie max-age in seconds (computed from the token expiry). */
export function ownerSessionMaxAge(
  token: string,
  nowMs: number = Date.now(),
): number {
  const dot = token.indexOf(".");
  if (dot <= 0) return OWNER_SESSION_TTL_SECONDS;
  try {
    const session = JSON.parse(
      Buffer.from(token.slice(0, dot), "base64url").toString("utf8"),
    ) as { exp?: number };
    if (typeof session.exp !== "number") return OWNER_SESSION_TTL_SECONDS;
    return Math.max(0, session.exp - Math.floor(nowMs / 1000));
  } catch {
    return OWNER_SESSION_TTL_SECONDS;
  }
}
