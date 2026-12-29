import { isRecord, isUuid } from "./access.js";
import type { Principal, PrincipalStore } from "./types.js";

export interface SessionIdentity {
  userId: string;
  tenantId: string;
}

export interface SessionVerifier {
  verify(cookieHeader: string | undefined): Promise<SessionIdentity | null>;
}

/**
 * Ask the running Next.js app who owns the session cookie. NextAuth remains
 * the single authority on token encryption/expiry; the worker only forwards
 * the cookie and receives the stable user + tenant ids.
 */
export function createHttpSessionVerifier(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5_000,
): SessionVerifier {
  const sessionUrl = new URL(
    "/api/auth/session",
    baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`,
  );

  return {
    async verify(cookieHeader) {
      if (!cookieHeader) return null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(sessionUrl, {
          method: "GET",
          headers: {
            cookie: cookieHeader,
            accept: "application/json",
          },
          signal: controller.signal,
        });
        if (!res.ok) return null;
        const body: unknown = await res.json();
        if (!isRecord(body) || !isRecord(body.user)) return null;
        const { id, tenantId } = body.user;
        if (
          typeof id !== "string" ||
          typeof tenantId !== "string" ||
          !isUuid(id) ||
          !isUuid(tenantId)
        ) {
          return null;
        }
        return { userId: id, tenantId };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Socket authentication: verify the NextAuth cookie through the app, then
 * reload the principal from the database so deactivation/role changes take
 * effect immediately and the token cannot be replayed across tenants.
 */
export async function authenticateSocket(
  cookieHeader: string | undefined,
  deps: { verifier: SessionVerifier; store: PrincipalStore },
): Promise<Principal | null> {
  if (!cookieHeader) return null;

  let identity: SessionIdentity | null;
  try {
    identity = await deps.verifier.verify(cookieHeader);
  } catch {
    return null;
  }
  if (!identity) return null;

  let principal: Principal | null;
  try {
    principal = await deps.store.resolvePrincipal(
      identity.userId,
      identity.tenantId,
    );
  } catch {
    return null;
  }
  if (!principal) return null;
  if (
    principal.userId !== identity.userId ||
    principal.tenantId !== identity.tenantId
  ) {
    return null;
  }
  return principal;
}
