/**
 * Phase 2c - public REST API pure helpers (unit).
 *
 * Covers API key format/hash verification, scope validation and actor
 * intersection, Idempotency-Key validation and request fingerprints, and the
 * fixed-window rate limit math. No server or database required.
 */
import { describe, expect, it } from "vitest";
import {
  API_KEY_DEFAULT_RATE_LIMIT,
  API_KEY_MAX_RATE_LIMIT,
  API_KEY_MIN_RATE_LIMIT,
  API_KEY_PREFIX,
  generateApiKey,
  hashApiKeySecret,
  parseApiKey,
  verifyApiKeySecret,
} from "@/lib/api/keys";
import {
  IDEMPOTENCY_MAX_LENGTH,
  IDEMPOTENCY_MIN_LENGTH,
  IDEMPOTENCY_TTL_MS,
  idempotencyFingerprint,
  isValidIdempotencyKey,
} from "@/lib/api/idempotency";
import {
  RATE_LIMIT_WINDOW_MS,
  RATE_LIMIT_WINDOW_RETENTION_MS,
  evaluateRateLimit,
  rateLimitHeaders,
  rateLimitWindow,
} from "@/lib/api/rate-limit";
import {
  API_SCOPES,
  API_SCOPE_CODES,
  API_SCOPE_LIST,
  assertApiScopes,
  isApiScope,
  normalizeApiScopes,
  scopedActor,
} from "@/lib/api/scopes";
import type { Actor, Assignment } from "@/lib/authz/policy";
import { ServiceError } from "@/lib/services/errors";

function assignment(overrides: Partial<Assignment> & Pick<Assignment, "id" | "permissions" | "scopeType">): Assignment {
  return {
    roleId: `role-${overrides.id}`,
    roleKey: "custom",
    roleName: "Custom role",
    scopeId: null,
    ...overrides,
  };
}

function makeActor(overrides: Partial<Actor> = {}): Actor {
  const assignments = overrides.assignments ?? [
    assignment({ id: "a1", scopeType: "tenant", permissions: ["ticket.view", "ticket.create", "ticket.update", "ticket.assign", "ticket.close", "ticket.reply", "ticket.note"] }),
    assignment({ id: "a2", scopeType: "department", scopeId: "dept-1", permissions: ["ticket.view", "ticket.note"] }),
    assignment({ id: "a3", scopeType: "group", scopeId: "group-1", permissions: ["chat.view"] }),
  ];
  const permissions = new Set<string>();
  for (const a of assignments) for (const p of a.permissions) permissions.add(p);
  return {
    userId: "user-1",
    tenantId: "tenant-1",
    name: "Owner",
    email: "owner@example.test",
    legacyRole: "owner",
    rbacV2: true,
    assignments,
    permissions,
    departmentIds: ["dept-1"],
    groupIds: ["group-1"],
    groupDepartments: { "group-1": "dept-1" },
    ...overrides,
  };
}

describe("API key format and hashing", () => {
  it("generates high-entropy keys with a display-safe prefix and SHA-256 hash", () => {
    const generated = generateApiKey();
    expect(generated.key).toMatch(/^dnk_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    expect(generated.keyId).toMatch(/^[0-9a-f]{16}$/);
    expect(generated.prefix).toBe(`${API_KEY_PREFIX}_${generated.keyId}`);
    expect(generated.key.startsWith(`${generated.prefix}_`)).toBe(true);
    expect(generated.secretHash).toMatch(/^[0-9a-f]{64}$/);
    // The stored hash is never the secret itself.
    expect(generated.secretHash).not.toContain(generated.key.split("_")[2]);
    expect(generated.key).not.toContain(generated.secretHash);
    expect(API_KEY_PREFIX).toBe("dnk");
  });

  it("generates unique key ids and hashes every time", () => {
    const ids = new Set<string>();
    const hashes = new Set<string>();
    for (let i = 0; i < 25; i++) {
      const key = generateApiKey();
      ids.add(key.keyId);
      hashes.add(key.secretHash);
    }
    expect(ids.size).toBe(25);
    expect(hashes.size).toBe(25);
  });

  it("parses valid keys (trimming outer whitespace) and rejects malformed input", () => {
    const generated = generateApiKey();
    const secret = generated.key.slice(generated.prefix.length + 1);
    expect(parseApiKey(generated.key)).toEqual({ keyId: generated.keyId, secret });
    expect(parseApiKey(`  ${generated.key}\n`)).toEqual({ keyId: generated.keyId, secret });

    const reject = [
      null,
      undefined,
      "",
      "not-a-key",
      `dnk_${generated.keyId}`, // missing secret
      `dnk_${generated.keyId}_`, // empty secret
      generated.key.replace(/^dnk_/, "dnx_"), // wrong prefix
      generated.key.slice(0, -1), // truncated secret
      `${generated.key}A`, // extra char
      generated.key.replace("_", "-"),
      generated.key.replace(/_([A-Za-z0-9_-]{43})$/, "_$1="), // padding not allowed
      generated.key.replace(/_([A-Za-z0-9_-]{43})$/, "_$1+"), // non-url-safe char
      `dnk_${"Z".repeat(16)}_${secret}`, // key id must be lowercase hex
      `dnk_${generated.keyId.slice(0, 15)}_${secret}`, // short key id
      `dnk_${generated.keyId}0_${secret}`, // long key id
      `dnk_${generated.keyId}_${secret.slice(0, 42)}`, // 42-char secret
      `dnk_${generated.keyId}_${secret}A`, // 44-char secret
      ` ${generated.key.slice(0, 10)} ${generated.key.slice(11)}`, // inner whitespace
    ];
    for (const candidate of reject) expect(parseApiKey(candidate as any)).toBeNull();
  });

  it("verifies secrets in constant-time style and binds the hash to the key id", () => {
    const generated = generateApiKey();
    const secret = generated.key.slice(generated.prefix.length + 1);
    expect(verifyApiKeySecret(generated.keyId, secret, generated.secretHash)).toBe(true);
    expect(verifyApiKeySecret(generated.keyId, `${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`, generated.secretHash)).toBe(false);
    expect(verifyApiKeySecret("0000000000000000", secret, generated.secretHash)).toBe(false);
    expect(verifyApiKeySecret(generated.keyId, secret, "not-a-hash")).toBe(false);
    expect(verifyApiKeySecret(generated.keyId, secret, generated.secretHash.toUpperCase())).toBe(false);
    expect(verifyApiKeySecret(generated.keyId, secret, generated.secretHash.slice(0, 63))).toBe(false);

    expect(hashApiKeySecret("abc", "secret")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKeySecret("abc", "secret")).toBe(hashApiKeySecret("abc", "secret"));
    expect(hashApiKeySecret("abc", "secret")).not.toBe(hashApiKeySecret("abd", "secret"));
  });

  it("exposes the documented rate limit bounds", () => {
    expect(API_KEY_DEFAULT_RATE_LIMIT).toBe(60);
    expect(API_KEY_MIN_RATE_LIMIT).toBe(1);
    expect(API_KEY_MAX_RATE_LIMIT).toBe(6000);
  });
});

describe("API scopes and effective actor", () => {
  it("publishes a labelled catalogue of known scopes", () => {
    expect(API_SCOPE_CODES).toEqual([
      "ticket.view",
      "ticket.create",
      "ticket.update",
      "ticket.assign",
      "ticket.close",
      "ticket.reply",
      "ticket.note",
      "ticket.transfer",
    ]);
    expect(API_SCOPE_LIST).toHaveLength(API_SCOPE_CODES.length);
    for (const scope of API_SCOPE_LIST) {
      expect(scope.code).toBe(Object.keys(API_SCOPES).find((k) => k === scope.code));
      expect(scope.label.length).toBeGreaterThan(2);
      expect(scope.description.length).toBeGreaterThan(5);
      expect(isApiScope(scope.code)).toBe(true);
    }
    for (const invalid of ["", "ticket.delete", "apikey.manage", "TICKET.VIEW", "toString", "constructor", "__proto__"]) {
      expect(isApiScope(invalid)).toBe(false);
    }
  });

  it("normalizes valid scope lists (dedupe, canonical order) and rejects invalid ones", () => {
    expect(normalizeApiScopes(["ticket.create", "ticket.view"])).toEqual(["ticket.view", "ticket.create"]);
    expect(normalizeApiScopes(["ticket.note", "ticket.view", "ticket.note"])).toEqual(["ticket.view", "ticket.note"]);
    expect(normalizeApiScopes(["ticket.transfer"])).toEqual(["ticket.transfer"]);

    for (const invalid of [
      undefined,
      null,
      "ticket.view",
      [],
      {},
      ["ticket.view", "ticket.unknown"],
      ["ticket.view", 5],
      ["ticket.view", null],
      ["ticket.view", ["ticket.create"]],
      [""],
    ]) {
      expect(normalizeApiScopes(invalid)).toBeNull();
    }
  });

  it("intersects the owner's assignments with the key scopes without mutating the actor", () => {
    const owner = makeActor();
    const snapshot = JSON.stringify(owner);

    const apiActor = scopedActor(owner, ["ticket.view", "ticket.update", "ticket.note"]);

    expect([...apiActor.permissions].sort()).toEqual(["ticket.note", "ticket.update", "ticket.view"]);
    // Assignments that lose every permission are dropped; partial ones keep their scope.
    expect(apiActor.assignments.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(apiActor.assignments[0].permissions).toEqual(["ticket.view", "ticket.update", "ticket.note"]);
    expect(apiActor.assignments[1].permissions).toEqual(["ticket.view", "ticket.note"]);
    expect(apiActor.assignments[1].scopeType).toBe("department");
    expect(apiActor.assignments[1].scopeId).toBe("dept-1");
    // Membership and identity carry over unchanged.
    expect(apiActor.departmentIds).toEqual(["dept-1"]);
    expect(apiActor.groupIds).toEqual(["group-1"]);
    expect(apiActor.groupDepartments).toEqual({ "group-1": "dept-1" });
    expect(apiActor.userId).toBe(owner.userId);
    expect(apiActor.tenantId).toBe(owner.tenantId);
    // The original actor is untouched.
    expect(JSON.stringify(owner)).toBe(snapshot);

    // Scopes the owner doesn't have never appear; unknown scopes are ignored.
    const narrow = scopedActor(owner, ["chat.view", "ticket.transfer", "ticket.view"]);
    expect([...narrow.permissions].sort()).toEqual(["chat.view", "ticket.view"]);
    expect(narrow.assignments.map((a) => a.id)).toEqual(["a1", "a2", "a3"]);

    const none = scopedActor(owner, []);
    expect(none.permissions.size).toBe(0);
    expect(none.assignments).toEqual([]);
    expect(JSON.stringify(owner)).toBe(snapshot);
  });

  it("asserts required scopes with a structured insufficient_scope error", () => {
    const owner = makeActor();
    const apiActor = scopedActor(owner, ["ticket.view", "ticket.create"]);

    expect(() => assertApiScopes(apiActor, [])).not.toThrow();
    expect(() => assertApiScopes(apiActor, ["ticket.view"])).not.toThrow();
    expect(() => assertApiScopes(apiActor, ["ticket.view", "ticket.create"])).not.toThrow();

    let thrown: unknown;
    try {
      assertApiScopes(apiActor, ["ticket.view", "ticket.update"]);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ServiceError);
    expect((thrown as ServiceError).status).toBe(403);
    expect((thrown as ServiceError).code).toBe("insufficient_scope");
    expect((thrown as ServiceError).message).toContain("ticket.update");
  });
});

describe("Idempotency-Key validation and fingerprints", () => {
  it("accepts 8-255 visible ASCII characters and rejects everything else", () => {
    expect(IDEMPOTENCY_MIN_LENGTH).toBe(8);
    expect(IDEMPOTENCY_MAX_LENGTH).toBe(255);
    expect(IDEMPOTENCY_TTL_MS).toBe(24 * 60 * 60 * 1000);

    for (const valid of [
      "abcdefgh",
      "550e8400-e29b-41d4-a716-446655440000",
      "order:2026-03-01/42",
      "!#$%&'()*+,-./09:;=?@AZ[]^_`az{|}~",
      "a".repeat(255),
    ]) {
      expect(isValidIdempotencyKey(valid)).toBe(true);
    }

    for (const invalid of [
      undefined,
      null,
      "",
      "short",
      "1234567",
      "a".repeat(256),
      "has space inside",
      " leading-space",
      "trailing-space ",
      "tab\tinside",
      "line\nbreak",
      "carriage\rreturn",
      "unicode-é-key",
      "nul\u0000byte",
      "del\u007fchar",
    ]) {
      expect(isValidIdempotencyKey(invalid as any)).toBe(false);
    }
  });

  it("fingerprints method, path+query and body deterministically", () => {
    const base = idempotencyFingerprint("POST", "/api/v1/tickets", '{"subject":"Hi"}');
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(idempotencyFingerprint("POST", "/api/v1/tickets", '{"subject":"Hi"}')).toBe(base);
    // The HTTP method is normalized to upper case.
    expect(idempotencyFingerprint("post", "/api/v1/tickets", '{"subject":"Hi"}')).toBe(base);

    // Any change to body, query, path or method changes the fingerprint.
    expect(idempotencyFingerprint("POST", "/api/v1/tickets", '{"subject":"Hi "}')).not.toBe(base);
    expect(idempotencyFingerprint("POST", "/api/v1/tickets", '{"subject":"Hi"}\n')).not.toBe(base);
    expect(idempotencyFingerprint("POST", "/api/v1/tickets?dryRun=1", '{"subject":"Hi"}')).not.toBe(base);
    expect(idempotencyFingerprint("POST", "/api/v1/tickets?x=1", '{"subject":"Hi"}')).not.toBe(base);
    expect(idempotencyFingerprint("POST", "/api/v1/tickets/", '{"subject":"Hi"}')).not.toBe(base);
    expect(idempotencyFingerprint("PATCH", "/api/v1/tickets", '{"subject":"Hi"}')).not.toBe(base);
    expect(idempotencyFingerprint("POST", "/api/v1/tickets", "")).not.toBe(base);
    expect(idempotencyFingerprint("POST", "/api/v1/tickets", "")).not.toBe(
      idempotencyFingerprint("POST", "/api/v1/tickets/", "")
    );
  });
});

describe("fixed-window rate limit math", () => {
  it("aligns windows to UTC minute boundaries and computes Retry-After", () => {
    expect(RATE_LIMIT_WINDOW_MS).toBe(60_000);
    expect(RATE_LIMIT_WINDOW_RETENTION_MS).toBeGreaterThan(RATE_LIMIT_WINDOW_MS);

    const mid = new Date("2026-03-01T10:15:12.345Z");
    const window = rateLimitWindow(mid);
    expect(window.windowStart.toISOString()).toBe("2026-03-01T10:15:00.000Z");
    expect(window.resetAt.toISOString()).toBe("2026-03-01T10:16:00.000Z");
    expect(window.resetUnix).toBe(Date.UTC(2026, 2, 1, 10, 16, 0) / 1000);
    expect(window.retryAfterSeconds).toBe(48); // 47.655s remaining rounds up

    const boundary = rateLimitWindow(new Date("2026-03-01T10:15:00.000Z"));
    expect(boundary.windowStart.toISOString()).toBe("2026-03-01T10:15:00.000Z");
    expect(boundary.resetUnix).toBe(Date.UTC(2026, 2, 1, 10, 16, 0) / 1000);
    expect(boundary.retryAfterSeconds).toBe(60);

    const lastMs = rateLimitWindow(new Date("2026-03-01T10:15:59.999Z"));
    expect(lastMs.windowStart.toISOString()).toBe("2026-03-01T10:15:00.000Z");
    expect(lastMs.resetUnix).toBe(Date.UTC(2026, 2, 1, 10, 16, 0) / 1000);
    expect(lastMs.retryAfterSeconds).toBe(1);

    const next = rateLimitWindow(new Date("2026-03-01T10:16:00.000Z"));
    expect(next.windowStart.toISOString()).toBe("2026-03-01T10:16:00.000Z");
    expect(next.resetUnix).toBe(Date.UTC(2026, 2, 1, 10, 17, 0) / 1000);
    expect(next.retryAfterSeconds).toBe(60);
  });

  it("allows requests up to and including the limit, then blocks", () => {
    const now = new Date("2026-03-01T10:15:30.000Z");
    const first = evaluateRateLimit({ count: 1, limit: 3, now });
    expect(first).toEqual({ limit: 3, count: 1, remaining: 2, allowed: true, resetUnix: Date.UTC(2026, 2, 1, 10, 16, 0) / 1000, retryAfterSeconds: 30 });
    expect(evaluateRateLimit({ count: 0, limit: 3, now })).toMatchObject({ count: 0, remaining: 3, allowed: true });
    expect(evaluateRateLimit({ count: 3, limit: 3, now })).toMatchObject({ remaining: 0, allowed: true });
    expect(evaluateRateLimit({ count: 4, limit: 3, now })).toMatchObject({ limit: 3, count: 4, remaining: 0, allowed: false });
    expect(evaluateRateLimit({ count: 999, limit: 3, now })).toMatchObject({ remaining: 0, allowed: false });
    // Defensive clamps on nonsensical counters.
    expect(evaluateRateLimit({ count: -5, limit: 3, now })).toMatchObject({ count: 0, remaining: 3, allowed: true });
    expect(evaluateRateLimit({ count: 1, limit: 0, now })).toMatchObject({ limit: 0, remaining: 0, allowed: false });
  });

  it("formats X-RateLimit-* headers", () => {
    const state = evaluateRateLimit({ count: 2, limit: 5, now: new Date("2026-03-01T10:15:30.000Z") });
    expect(rateLimitHeaders(state)).toEqual({
      "X-RateLimit-Limit": "5",
      "X-RateLimit-Remaining": "3",
      "X-RateLimit-Reset": String(Date.UTC(2026, 2, 1, 10, 16, 0) / 1000),
    });
    const blocked = evaluateRateLimit({ count: 6, limit: 5, now: new Date("2026-03-01T10:15:30.000Z") });
    expect(rateLimitHeaders(blocked)["X-RateLimit-Remaining"]).toBe("0");
  });
});
