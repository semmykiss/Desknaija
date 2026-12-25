/**
 * runtime support for the public REST API: key authentication,
 * per-key fixed-window rate limiting and Idempotency-Key replay records.
 *
 * State lives in Postgres so limits and idempotency hold across server
 * instances (the local PGlite database serializes queries with max: 1).
 */
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  apiIdempotencyKeys,
  apiKeys,
  apiRateLimitWindows,
  tenants,
} from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { parseApiKey, verifyApiKeySecret } from "@/lib/api/keys";
import { scopedActor } from "@/lib/api/scopes";
import { IDEMPOTENCY_TTL_MS } from "@/lib/api/idempotency";
import {
  RATE_LIMIT_WINDOW_RETENTION_MS,
  evaluateRateLimit,
  rateLimitWindow,
  type RateLimitState,
} from "@/lib/api/rate-limit";
import { resolveActor } from "@/lib/authz/actor";
import type { Actor } from "@/lib/authz/policy";

export type ApiKeyRow = typeof apiKeys.$inferSelect;

export type ApiAuthFailure = {
  ok: false;
  status: 401 | 403;
  code: string;
  message: string;
};

export type ApiAuthSuccess = {
  ok: true;
  key: ApiKeyRow;
  /** Creator's live actor intersected with the key's scopes. */
  actor: Actor;
};

/**
 * Validate a presented API key and resolve the effective actor for this
 * request. Fails closed: revoked/expired keys, deactivated key owners, missing
 * tenants and a disabled `restApi` flag are all refused.
 */
export async function authenticateApiKey(
  rawKey: string,
  now: Date = new Date(),
): Promise<ApiAuthSuccess | ApiAuthFailure> {
  const parsed = parseApiKey(rawKey);
  if (!parsed) {
    return {
      ok: false,
      status: 401,
      code: "invalid_api_key",
      message: "Invalid API key",
    };
  }
  const [key] = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.keyId, parsed.keyId))
    .limit(1);
  if (
    !key ||
    !verifyApiKeySecret(parsed.keyId, parsed.secret, key.secretHash)
  ) {
    return {
      ok: false,
      status: 401,
      code: "invalid_api_key",
      message: "Invalid API key",
    };
  }
  if (
    key.status !== "active" ||
    key.revokedAt ||
    (key.expiresAt && new Date(key.expiresAt).getTime() <= now.getTime())
  ) {
    return {
      ok: false,
      status: 401,
      code: "api_key_inactive",
      message: "API key is revoked or expired",
    };
  }

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, key.tenantId))
    .limit(1);
  if (!tenant) {
    return {
      ok: false,
      status: 401,
      code: "invalid_api_key",
      message: "Invalid API key",
    };
  }
  if (!isFeatureEnabled("restApi", tenant.settings)) {
    return {
      ok: false,
      status: 403,
      code: "feature_disabled",
      message: "The REST API is not enabled for this workspace",
    };
  }

  const owner = await resolveActor(key.createdBy);
  if (!owner || owner.tenantId !== key.tenantId) {
    return {
      ok: false,
      status: 401,
      code: "owner_inactive",
      message: "The API key owner is no longer active",
    };
  }

  return { ok: true, key, actor: scopedActor(owner, key.scopes ?? []) };
}

/**
 * Increment the key's counter for the current one-minute window and evaluate
 * it. Every authenticated request counts, including idempotent replays.
 */
export async function consumeApiRateLimit(
  apiKeyId: string,
  limit: number,
  now: Date,
): Promise<RateLimitState> {
  const window = rateLimitWindow(now);
  // Opportunistic pruning keeps the window table small without a dedicated cron.
  await db
    .delete(apiRateLimitWindows)
    .where(
      lt(
        apiRateLimitWindows.windowStart,
        new Date(now.getTime() - RATE_LIMIT_WINDOW_RETENTION_MS),
      ),
    );
  const [row] = await db
    .insert(apiRateLimitWindows)
    .values({
      apiKeyId,
      windowStart: window.windowStart,
      count: 1,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [apiRateLimitWindows.apiKeyId, apiRateLimitWindows.windowStart],
      set: { count: sql`${apiRateLimitWindows.count} + 1`, updatedAt: now },
    })
    .returning({ count: apiRateLimitWindows.count });
  return evaluateRateLimit({ count: row?.count ?? 1, limit, now });
}

/** Update `last_used_at` at most every 15 seconds to avoid a write per call. */
export async function touchApiKeyLastUsed(
  apiKeyId: string,
  now: Date,
): Promise<void> {
  await db
    .update(apiKeys)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(apiKeys.id, apiKeyId),
        or(
          isNull(apiKeys.lastUsedAt),
          lt(apiKeys.lastUsedAt, new Date(now.getTime() - 15_000)),
        ),
      ),
    );
}

export type BeginIdempotencyResult =
  | { type: "acquired"; id: string }
  | { type: "replay"; status: number; body: string }
  | { type: "conflict"; reason: "different_payload" | "in_progress" };

/**
 * Claim (keyId, Idempotency-Key) for processing, or report why it cannot be
 * claimed. The unique index on (api_key_id, idempotency_key) is the arbiter;
 * expired records are pruned before inserting so a key can be reused after
 * the 24h TTL.
 */
export async function beginIdempotentRequest(params: {
  tenantId: string;
  apiKeyId: string;
  idempotencyKey: string;
  requestHash: string;
  now: Date;
}): Promise<BeginIdempotencyResult> {
  const { tenantId, apiKeyId, idempotencyKey, requestHash, now } = params;
  await db
    .delete(apiIdempotencyKeys)
    .where(lt(apiIdempotencyKeys.expiresAt, now));

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const [inserted] = await db
        .insert(apiIdempotencyKeys)
        .values({
          tenantId,
          apiKeyId,
          idempotencyKey,
          requestHash,
          status: "processing",
          expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
        })
        .returning({ id: apiIdempotencyKeys.id });
      return { type: "acquired", id: inserted.id };
    } catch (error) {
      const [existing] = await db
        .select()
        .from(apiIdempotencyKeys)
        .where(
          and(
            eq(apiIdempotencyKeys.apiKeyId, apiKeyId),
            eq(apiIdempotencyKeys.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);
      if (!existing) {
        // Not a duplicate-key race (or the duplicate vanished): surface it.
        if (attempt === 1) throw error;
        continue;
      }
      if (new Date(existing.expiresAt).getTime() <= now.getTime()) {
        await db
          .delete(apiIdempotencyKeys)
          .where(eq(apiIdempotencyKeys.id, existing.id));
        continue;
      }
      if (existing.requestHash !== requestHash)
        return { type: "conflict", reason: "different_payload" };
      if (existing.status === "completed") {
        return {
          type: "replay",
          status: existing.responseStatus ?? 200,
          body: existing.responseBody ?? "{}",
        };
      }
      return { type: "conflict", reason: "in_progress" };
    }
  }
  throw new Error("Could not acquire idempotency record");
}

export async function completeIdempotentRequest(
  id: string,
  status: number,
  body: string,
  now: Date,
): Promise<void> {
  await db
    .update(apiIdempotencyKeys)
    .set({
      status: "completed",
      responseStatus: status,
      responseBody: body,
      completedAt: now,
    })
    .where(eq(apiIdempotencyKeys.id, id));
}

/** Drop a processing claim so the client can retry after a 5xx response. */
export async function releaseIdempotentRequest(id: string): Promise<void> {
  await db.delete(apiIdempotencyKeys).where(eq(apiIdempotencyKeys.id, id));
}
