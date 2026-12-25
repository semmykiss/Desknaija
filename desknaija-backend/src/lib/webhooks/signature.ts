/**
 * outbound webhooks: pure signing, event mapping, URL safety and
 * retry planning helpers (no DB / network side effects, fully unit-tested).
 *
 * Signing scheme (documented in docs/phase-2-channels.md):
 *   header  x-desknaija-signature: sha256=<hex>
 *   input   "<unix-seconds>.<raw request body>"
 *   key     the webhook's `whsec_…` signing secret (shown once at create/rotate)
 * Consumers should verify with a constant-time comparison and reject
 * timestamps older than 5 minutes to prevent replay.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const WEBHOOK_SIGNATURE_HEADER = "x-desknaija-signature";
export const WEBHOOK_TIMESTAMP_HEADER = "x-desknaija-timestamp";
export const WEBHOOK_EVENT_HEADER = "x-desknaija-event";
export const WEBHOOK_DELIVERY_HEADER = "x-desknaija-delivery";
export const WEBHOOK_ATTEMPT_HEADER = "x-desknaija-attempt";

export const WEBHOOK_TOLERANCE_SECONDS = 300;
export const WEBHOOK_MAX_ATTEMPTS = 6;
/** Delay before the next attempt, indexed by the attempt that just failed (1-based). */
export const WEBHOOK_RETRY_BACKOFF_SECONDS = [
  60, 300, 1800, 7200, 21600,
] as const;
export const WEBHOOK_TIMEOUT_MS = 10_000;
export const WEBHOOK_MAX_RESPONSE_CHARS = 2000;
export const WEBHOOK_SECRET_PREFIX = "whsec_";

// ---------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------

export function signWebhook(
  secret: string,
  timestamp: number,
  body: string,
): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  return `sha256=${digest}`;
}

export function verifyWebhookSignature(params: {
  secret: string;
  timestamp: string | number;
  body: string;
  signature: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): boolean {
  const ts = Number(params.timestamp);
  if (!Number.isFinite(ts)) return false;
  const tolerance = params.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > tolerance) return false;
  const expected = Buffer.from(
    signWebhook(params.secret, ts, params.body),
    "utf8",
  );
  const provided = Buffer.from(params.signature ?? "", "utf8");
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

// ---------------------------------------------------------------------------
// Event catalogue + mapping (re-exported from the client-safe events module)
// ---------------------------------------------------------------------------

export {
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_WILDCARD,
  WEBHOOK_TEST_EVENT,
  normalizeWebhookEvents,
  webhookEventForTicketEvent,
  webhookMatchesEvent,
  type WebhookEventName,
} from "./events";

// ---------------------------------------------------------------------------
// Delivery outcome + retry plan (pure)
// ---------------------------------------------------------------------------

export type DeliveryOutcome = {
  ok: boolean;
  responseStatus?: number | null;
  responseBody?: string | null;
  error?: string | null;
  durationMs?: number | null;
};

export type DeliveryPlan = {
  status: "success" | "retrying" | "failed";
  attempts: number;
  nextAttemptAt: Date;
  deliveredAt: Date | null;
  error: string | null;
};

export function planWebhookDelivery(params: {
  attempts: number;
  maxAttempts: number;
  outcome: DeliveryOutcome;
  now: Date;
}): DeliveryPlan {
  const attempts = params.attempts + 1;
  if (params.outcome.ok) {
    return {
      status: "success",
      attempts,
      nextAttemptAt: params.now,
      deliveredAt: params.now,
      error: null,
    };
  }
  const error =
    params.outcome.error ??
    (params.outcome.responseStatus
      ? `HTTP ${params.outcome.responseStatus}`
      : "Delivery failed");
  if (attempts >= params.maxAttempts) {
    return {
      status: "failed",
      attempts,
      nextAttemptAt: params.now,
      deliveredAt: null,
      error,
    };
  }
  const delay =
    WEBHOOK_RETRY_BACKOFF_SECONDS[
      Math.min(attempts - 1, WEBHOOK_RETRY_BACKOFF_SECONDS.length - 1)
    ];
  return {
    status: "retrying",
    attempts,
    nextAttemptAt: new Date(params.now.getTime() + delay * 1000),
    deliveredAt: null,
    error,
  };
}

// ---------------------------------------------------------------------------
// URL safety (SSRF guard)
// ---------------------------------------------------------------------------

export type WebhookUrlResult =
  { ok: true; url: string } | { ok: false; error: string };

const ERR_PRIVATE = "Webhook URL cannot target a private or internal address";
const ERR_LINK_LOCAL = "Webhook URL cannot target a link-local address";
const ERR_UNSPECIFIED = "Webhook URL cannot target an unspecified address";
const ERR_RESERVED =
  "Webhook URL cannot target a multicast or reserved address";

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    n = n * 256 + value;
  }
  return n >>> 0;
}

function ipv4BlockReason(ip: string, allowPrivate: boolean): string | null {
  const n = ipv4ToInt(ip);
  if (n === null) return null;
  const a = n >>> 24;
  const b = (n >>> 16) & 0xff;
  const c = (n >>> 8) & 0xff;
  if (a === 169 && b === 254) return ERR_LINK_LOCAL; // 169.254.0.0/16 incl. cloud metadata
  if (n === 0) return ERR_UNSPECIFIED;
  if (a === 0) return ERR_PRIVATE;
  if (a >= 224) return ERR_RESERVED; // multicast + reserved + broadcast
  if (allowPrivate) return null;
  if (a === 10 || a === 127) return ERR_PRIVATE;
  if (a === 172 && b >= 16 && b <= 31) return ERR_PRIVATE;
  if (a === 192 && b === 168) return ERR_PRIVATE;
  if (a === 100 && (b & 0xc0) === 64) return ERR_PRIVATE; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return ERR_PRIVATE; // 198.18.0.0/15 benchmarking
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return ERR_PRIVATE; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 198 && b === 51 && c === 100) return ERR_PRIVATE; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return ERR_PRIVATE; // TEST-NET-3
  return null;
}

function ipv6BlockReason(ip: string, allowPrivate: boolean): string | null {
  const lower = ip.toLowerCase().split("%")[0];
  if (lower === "::" || lower === "0:0:0:0:0:0:0:0") return ERR_UNSPECIFIED;
  const dotted = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return ipv4BlockReason(dotted[1], allowPrivate);
  if (lower.startsWith("::ffff:")) {
    const segs = lower.slice("::ffff:".length).split(":").filter(Boolean);
    if (
      segs.length === 2 &&
      /^[0-9a-f]{1,4}$/.test(segs[0]) &&
      /^[0-9a-f]{1,4}$/.test(segs[1])
    ) {
      const hi = parseInt(segs[0], 16);
      const lo = parseInt(segs[1], 16);
      return ipv4BlockReason(
        `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`,
        allowPrivate,
      );
    }
  }
  if (lower === "::1" || lower === "0:0:0:0:0:0:0:1") {
    return allowPrivate ? null : ERR_PRIVATE;
  }
  if (/^fe[89ab]/.test(lower)) return ERR_LINK_LOCAL; // fe80::/10
  if (/^f[cd]/.test(lower)) return allowPrivate ? null : ERR_PRIVATE; // fc00::/7 unique local
  if (lower.startsWith("ff")) return ERR_RESERVED;
  return null;
}

/** Checks an IP literal against the webhook SSRF policy. Returns null when allowed. */
export function ipBlockReason(
  ip: string,
  allowPrivate: boolean,
): string | null {
  const bare = ip.startsWith("[") && ip.endsWith("]") ? ip.slice(1, -1) : ip;
  const kind = isIP(bare);
  if (kind === 4) return ipv4BlockReason(bare, allowPrivate);
  if (kind === 6) return ipv6BlockReason(bare, allowPrivate);
  return null;
}

const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "metadata",
]);

/**
 * Validates a webhook target URL synchronously. Private/loopback targets are
 * only allowed when `allowPrivate` is true (local development / tests); cloud
 * link-local addresses and localhost hostnames are always rejected.
 * Production must use `validateWebhookUrlResolved` so DNS answers are checked.
 */
export function validateWebhookUrl(
  raw: string,
  opts: { allowPrivate?: boolean } = {},
): WebhookUrlResult {
  const value = String(raw ?? "").trim();
  if (!value) return { ok: false, error: "Webhook URL is required" };
  if (value.length > 2000)
    return {
      ok: false,
      error: "Webhook URL is too long (max 2000 characters)",
    };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: "Enter a valid webhook URL" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "Webhook URL must use https://" };
  }
  const allowPrivate = opts.allowPrivate === true;
  if (!allowPrivate && url.protocol !== "https:") {
    return { ok: false, error: "Webhook URL must use https://" };
  }
  if (url.username || url.password) {
    return {
      ok: false,
      error: "Webhook URL must not include embedded credentials",
    };
  }
  url.hash = "";

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return { ok: false, error: "Webhook URL must include a host" };
  const bare =
    host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

  if (isIP(bare)) {
    const reason = ipBlockReason(bare, allowPrivate);
    if (reason) return { ok: false, error: reason };
    return { ok: true, url: url.toString() };
  }
  if (BLOCKED_HOSTS.has(bare) || bare.endsWith(".localhost")) {
    return { ok: false, error: ERR_PRIVATE };
  }
  if (
    bare.endsWith(".internal") ||
    bare.endsWith(".local") ||
    bare.endsWith(".home.arpa")
  ) {
    return { ok: false, error: ERR_PRIVATE };
  }
  if (!allowPrivate && !bare.includes(".")) {
    return { ok: false, error: ERR_PRIVATE };
  }
  return { ok: true, url: url.toString() };
}

/**
 * Full validation including DNS resolution for production: every resolved
 * address must be public. `resolve` is injectable for tests.
 */
export async function validateWebhookUrlResolved(
  raw: string,
  opts: {
    allowPrivate?: boolean;
    resolve?: (hostname: string) => Promise<string[]>;
  } = {},
): Promise<WebhookUrlResult> {
  const basic = validateWebhookUrl(raw, opts);
  if (!basic.ok) return basic;
  if (opts.allowPrivate) return basic;

  const url = new URL(basic.url);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const bare =
    host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (isIP(bare)) return basic;

  const resolve =
    opts.resolve ??
    (async (hostname: string) =>
      (await lookup(hostname, { all: true, verbatim: true })).map(
        (r) => r.address,
      ));
  let addresses: string[];
  try {
    addresses = await resolve(bare);
  } catch {
    return { ok: false, error: "Webhook host could not be resolved" };
  }
  if (!addresses.length)
    return { ok: false, error: "Webhook host could not be resolved" };
  for (const address of addresses) {
    const reason = ipBlockReason(address, false);
    if (reason) return { ok: false, error: reason };
  }
  return basic;
}

/** Environment-aware default: private targets only outside production. */
export function allowPrivateWebhookTargets(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.WEBHOOK_ALLOW_PRIVATE === "1" || env.WEBHOOK_ALLOW_PRIVATE === "true")
    return true;
  if (
    env.WEBHOOK_ALLOW_PRIVATE === "0" ||
    env.WEBHOOK_ALLOW_PRIVATE === "false"
  )
    return false;
  return env.NODE_ENV !== "production";
}
