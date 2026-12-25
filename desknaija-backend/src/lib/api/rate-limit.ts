/**
 * Fixed-window API rate limits - pure math + header formatting.
 *
 * Windows are one minute aligned to the UTC minute boundary. Counters are kept
 * in Postgres (`api_rate_limit_windows`) so the limit is shared by every server
 * instance instead of living in process memory.
 */
export const RATE_LIMIT_WINDOW_MS = 60_000;
/** Old windows are deleted opportunistically after this long. */
export const RATE_LIMIT_WINDOW_RETENTION_MS = 10 * 60_000;

export type RateLimitWindow = {
  windowStart: Date;
  resetAt: Date;
  /** Unix seconds when the current window resets. */
  resetUnix: number;
  /** Whole seconds until reset (at least 1) for Retry-After. */
  retryAfterSeconds: number;
};

export function rateLimitWindow(now: Date): RateLimitWindow {
  const ms = now.getTime();
  const startMs = Math.floor(ms / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;
  const endMs = startMs + RATE_LIMIT_WINDOW_MS;
  return {
    windowStart: new Date(startMs),
    resetAt: new Date(endMs),
    resetUnix: Math.floor(endMs / 1000),
    retryAfterSeconds: Math.max(1, Math.ceil((endMs - ms) / 1000)),
  };
}

export type RateLimitState = {
  limit: number;
  count: number;
  remaining: number;
  allowed: boolean;
  resetUnix: number;
  retryAfterSeconds: number;
};

export function evaluateRateLimit(input: {
  count: number;
  limit: number;
  now: Date;
}): RateLimitState {
  const window = rateLimitWindow(input.now);
  const count = Math.max(0, Math.floor(input.count));
  const limit = Math.max(0, Math.floor(input.limit));
  return {
    limit,
    count,
    remaining: Math.max(0, limit - count),
    allowed: count <= limit,
    resetUnix: window.resetUnix,
    retryAfterSeconds: window.retryAfterSeconds,
  };
}

export function rateLimitHeaders(
  state: RateLimitState,
): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(state.limit),
    "X-RateLimit-Remaining": String(state.remaining),
    "X-RateLimit-Reset": String(state.resetUnix),
  };
}
