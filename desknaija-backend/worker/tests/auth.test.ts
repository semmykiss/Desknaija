import { describe, expect, it } from "vitest";
import {
  authenticateSocket,
  createHttpSessionVerifier,
  type SessionVerifier,
} from "../src/auth.js";
import { buildPrincipal } from "../src/access.js";
import type { PrincipalStore, TicketRef } from "../src/types.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const agent = buildPrincipal({
  userId: USER_A,
  tenantId: TENANT_A,
  name: "Agent A",
  email: "agent-a@example.test",
  legacyRole: "agent",
  roleKeys: [],
  rbacV2: false,
})!;

function storeWith(principal: typeof agent | null): PrincipalStore {
  return {
    async resolvePrincipal() {
      return principal;
    },
    async findTicket(): Promise<TicketRef | null> {
      return null;
    },
  };
}

describe("socket authentication", () => {
  const identityVerifier: SessionVerifier = {
    async verify(cookie) {
      return cookie === "valid-cookie"
        ? { userId: USER_A, tenantId: TENANT_A }
        : null;
    },
  };

  it("rejects missing, invalid and failing session lookups", async () => {
    const store = storeWith(agent);
    expect(await authenticateSocket(undefined, { verifier: identityVerifier, store })).toBeNull();
    expect(await authenticateSocket("wrong-cookie", { verifier: identityVerifier, store })).toBeNull();
    expect(
      await authenticateSocket("valid-cookie", {
        verifier: {
          async verify() {
            throw new Error("session service unavailable");
          },
        },
        store,
      }),
    ).toBeNull();
    expect(
      await authenticateSocket("valid-cookie", {
        verifier: identityVerifier,
        store: {
          async resolvePrincipal() {
            throw new Error("db unavailable");
          },
          async findTicket() {
            return null;
          },
        },
      }),
    ).toBeNull();
  });

  it("returns the DB principal only when user and tenant match the session", async () => {
    expect(
      await authenticateSocket("valid-cookie", {
        verifier: identityVerifier,
        store: storeWith(agent),
      }),
    ).toEqual(agent);

    const wrongTenant = { ...agent, tenantId: TENANT_B };
    expect(
      await authenticateSocket("valid-cookie", {
        verifier: identityVerifier,
        store: storeWith(wrongTenant),
      }),
    ).toBeNull();

    expect(
      await authenticateSocket("valid-cookie", {
        verifier: identityVerifier,
        store: storeWith(null),
      }),
    ).toBeNull();
  });
});

describe("Next.js session verifier", () => {
  it("forwards the cookie header to /api/auth/session and parses the identity", async () => {
    let seenUrl = "";
    let seenCookie: string | null = null;
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(input);
      seenCookie = new Headers(init?.headers).get("cookie");
      return new Response(
        JSON.stringify({
          user: { id: USER_A, tenantId: TENANT_A, role: "agent" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const verifier = createHttpSessionVerifier(
      "http://127.0.0.1:4100/some/path",
      fakeFetch,
    );
    expect(await verifier.verify("next-auth.session-token=abc")).toEqual({
      userId: USER_A,
      tenantId: TENANT_A,
    });
    expect(seenUrl).toBe("http://127.0.0.1:4100/api/auth/session");
    expect(seenCookie).toBe("next-auth.session-token=abc");
  });

  it("fails closed for empty, unauthenticated, malformed and network-error responses", async () => {
    const verifierWith = (body: unknown, status = 200) =>
      createHttpSessionVerifier(
        "http://127.0.0.1:4100",
        (async () =>
          new Response(JSON.stringify(body), {
            status,
            headers: { "content-type": "application/json" },
          })) as typeof fetch,
      );

    expect(await verifierWith({}).verify(undefined)).toBeNull();
    expect(await verifierWith({}).verify("cookie")).toBeNull();
    expect(await verifierWith({ user: { id: "bad", tenantId: TENANT_A } }).verify("cookie")).toBeNull();
    expect(await verifierWith({ user: { id: USER_A, tenantId: "bad" } }).verify("cookie")).toBeNull();
    expect(await verifierWith({}, 500).verify("cookie")).toBeNull();

    const networkErrorVerifier = createHttpSessionVerifier(
      "http://127.0.0.1:4100",
      (async () => {
        throw new Error("connection refused");
      }) as typeof fetch,
    );
    expect(await networkErrorVerifier.verify("cookie")).toBeNull();
  });
});
