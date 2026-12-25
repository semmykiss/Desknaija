/**
 * Small in-memory fixed-window rate limiter for public portal endpoints.
 *
 * Single-process only (sufficient for the current single-node deployment and
 * tests); a shared Redis/DB-backed limiter belongs with the production hardening
 * work. Helpers are pure/injectable so the window behaviour is unit tested.
 */

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

export function createFixedWindowLimiter(options: {
  limit: number;
  windowMs: number;
  maxKeys?: number;
  now?: () => number;
}) {
  const { limit, windowMs } = options;
  const maxKeys = options.maxKeys ?? 10_000;
  const now = options.now ?? (() => Date.now());
  const buckets = new Map<string, { count: number; resetAt: number }>();

  function prune(current: number) {
    if (buckets.size < maxKeys) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= current) buckets.delete(key);
    }
    // Still full of live buckets: drop the oldest insertion order entries.
    while (buckets.size >= maxKeys) {
      const first = buckets.keys().next();
      if (first.done) break;
      buckets.delete(first.value);
    }
  }

  return {
    consume(key: string, cost = 1): RateLimitResult {
      const current = now();
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= current) {
        if (!bucket) prune(current);
        bucket = { count: 0, resetAt: current + windowMs };
        buckets.set(key, bucket);
      }
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((bucket.resetAt - current) / 1000),
      );
      if (bucket.count + cost > limit) {
        return { allowed: false, remaining: 0, retryAfterSeconds };
      }
      bucket.count += cost;
      return {
        allowed: true,
        remaining: Math.max(0, limit - bucket.count),
        retryAfterSeconds,
      };
    },
    reset() {
      buckets.clear();
    },
    size() {
      return buckets.size;
    },
  };
}

const limiters = new Map<string, ReturnType<typeof createFixedWindowLimiter>>();

function limiterFor(scope: string, limit: number, windowMs: number) {
  const key = `${scope}:${limit}:${windowMs}`;
  let limiter = limiters.get(key);
  if (!limiter) {
    limiter = createFixedWindowLimiter({ limit, windowMs });
    limiters.set(key, limiter);
  }
  return limiter;
}

/** Best-effort client address for per-visitor portal limits. */
export function clientAddressFromHeaders(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip")?.trim() || "local";
}

function envLimit(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

/**
 * Apply a named portal rate limit for the requesting client address + scope.
 * Limits can be tuned with `PORTAL_RATE_LIMIT_<NAME>` env vars (POSTs/min).
 */
export function checkPortalRateLimit(
  req: Request,
  scope: string,
  defaults: { limit: number; windowMs?: number; envVar?: string } = {
    limit: 60,
  },
): RateLimitResult {
  const windowMs = defaults.windowMs ?? 60_000;
  const limit = defaults.envVar
    ? envLimit(defaults.envVar, defaults.limit)
    : defaults.limit;
  const ip = clientAddressFromHeaders(req.headers);
  return limiterFor(scope, limit, windowMs).consume(`${ip}:${scope}`);
}

/** Test helper: clear all registered LIMITERS. */
export function resetPortalRateLimits(): void {
  limiters.clear();
}
