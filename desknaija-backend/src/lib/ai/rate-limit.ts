/**
 * in-process fixed-window rate limiter for AI generation.
 *
 * Best-effort cost guard (per process): one bucket per tenant+user+task. The
 * limit is configurable via `AI_RATE_LIMIT` (default 30 requests per 5 min).
 * Production deployments with multiple instances should also enable an edge
 * rate limit; this prevents a stuck client from looping model calls.
 */

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
};

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5000;

export const AI_RATE_WINDOW_MS = 5 * 60 * 1000;
export const DEFAULT_AI_RATE_LIMIT = 30;

export function aiRateLimitPerWindow(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.AI_RATE_LIMIT;
  const n = raw ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 1) return DEFAULT_AI_RATE_LIMIT;
  return Math.min(500, Math.floor(n));
}

export function checkAiRateLimit(
  key: string,
  options: { limit?: number; windowMs?: number; now?: number } = {},
): RateLimitResult {
  const limit = options.limit ?? DEFAULT_AI_RATE_LIMIT;
  const windowMs = options.windowMs ?? AI_RATE_WINDOW_MS;
  const now = options.now ?? Date.now();

  if (buckets.size > MAX_BUCKETS) {
    for (const [k, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(k);
    }
    if (buckets.size > MAX_BUCKETS) buckets.clear();
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    const bucket: Bucket = { count: 1, resetAt: now + windowMs };
    buckets.set(key, bucket);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      resetAt: bucket.resetAt,
    };
  }

  if (existing.count >= limit) {
    return { allowed: false, limit, remaining: 0, resetAt: existing.resetAt };
  }

  existing.count += 1;
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
  };
}

/** Test helper: clear all buckets. */
export function resetAiRateLimits(): void {
  buckets.clear();
}
