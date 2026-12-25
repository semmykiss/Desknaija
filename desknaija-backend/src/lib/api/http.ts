/**
 * shared HTTP pipeline for the public REST API (`/api/v1`).
 *
 * Every public route goes through `handlePublicApiRequest`, which enforces in
 * order:
 *   1. API key authentication (Bearer token or X-API-Key) against the hashed
 *      key record, with the effective actor resolved live from the key owner.
 *   2. Per-key fixed-window rate limiting (Postgres-backed, shared across
 *      instances), returning X-RateLimit-* headers on every authenticated
 *      response and 429 + Retry-After when exceeded.
 *   3. Optional Idempotency-Key protection on mutating methods: 24h replay of
 *      the stored response (with `Idempotent-Replayed: true`), 409 when the
 *      same key is reused with a different request or is still in progress.
 *      5xx responses are never stored so clients can retry safely.
 *   4. Structured JSON errors: `{ "error": { "code", "message" } }`, plus a
 *      request id (`X-Request-Id`) and one structured log line per request.
 *
 * Handlers return `{ status, body }` for JSON bodies, throw `ServiceError`
 * for expected failures, and never see raw credentials.
 */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Actor } from "@/lib/authz/policy";
import { ServiceError } from "@/lib/services/errors";
import {
  authenticateApiKey,
  beginIdempotentRequest,
  completeIdempotentRequest,
  consumeApiRateLimit,
  releaseIdempotentRequest,
  touchApiKeyLastUsed,
  type ApiKeyRow,
} from "@/lib/services/api-runtime";
import { idempotencyFingerprint, isValidIdempotencyKey } from "./idempotency";
import { rateLimitHeaders, type RateLimitState } from "./rate-limit";

export const PUBLIC_API_MAX_BODY_BYTES = 256 * 1024;
const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export type PublicApiRequestContext = {
  requestId: string;
  key: ApiKeyRow;
  actor: Actor;
  rateLimit: RateLimitState;
  now: Date;
  rawBody: string;
  method: string;
  url: URL;
};

export type ApiRouteResult = {
  status?: number;
  body: unknown;
};

export function errorCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return "bad_request";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 405:
      return "method_not_allowed";
    case 409:
      return "conflict";
    case 413:
      return "payload_too_large";
    case 422:
      return "unprocessable_entity";
    case 429:
      return "rate_limit_exceeded";
    default:
      return status >= 500 ? "internal_error" : "error";
  }
}

/** Parse a JSON request body into an object or throw a structured 400. */
export function parseApiJsonObject(rawBody: string): Record<string, unknown> {
  if (!rawBody || !rawBody.trim()) {
    throw new ServiceError(
      400,
      "Request body must be a JSON object",
      "invalid_json",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new ServiceError(
      400,
      "Request body must be valid JSON",
      "invalid_json",
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ServiceError(
      400,
      "Request body must be a JSON object",
      "invalid_json",
    );
  }
  return parsed as Record<string, unknown>;
}

/** Validate with a zod schema or throw a structured 400 validation error. */
export function parseApiInput<S extends z.ZodTypeAny>(
  schema: S,
  data: unknown,
): z.infer<S> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue && issue.path.length ? `${issue.path.join(".")}: ` : "";
    throw new ServiceError(
      400,
      `${path}${issue?.message ?? "Invalid input"}`,
      "validation_error",
    );
  }
  return parsed.data as z.infer<S>;
}

type PresentedKey =
  { raw: string; malformed?: false } | { raw: null; malformed: boolean };

function extractPresentedKey(req: Request): PresentedKey {
  const authorization = req.headers.get("authorization");
  if (authorization !== null && authorization.trim() !== "") {
    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    if (!match) return { raw: null, malformed: true };
    return { raw: match[1] };
  }
  const headerKey = req.headers.get("x-api-key");
  if (headerKey !== null && headerKey.trim() !== "")
    return { raw: headerKey.trim() };
  return { raw: null, malformed: false };
}

export async function handlePublicApiRequest(
  req: Request,
  handler: (ctx: PublicApiRequestContext) => Promise<ApiRouteResult>,
): Promise<NextResponse> {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const method = req.method.toUpperCase();
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    url = new URL("http://localhost/");
  }
  const isMutating = MUTATING_METHODS.has(method);

  let apiKeyId: string | null = null;
  let tenantId: string | null = null;
  let rateLimit: RateLimitState | null = null;
  let outcome: string | undefined;

  const log = (status: number) => {
    const fields = {
      level: status >= 500 ? "error" : status >= 400 ? "warn" : "info",
      msg: "public_api_request",
      requestId,
      method,
      path: url.pathname,
      status,
      durationMs: Date.now() - startedAt,
      apiKeyId,
      tenantId,
      ...(outcome ? { outcome } : {}),
    };
    const line = JSON.stringify(fields);
    if (status >= 500) console.error(line);
    else if (status >= 400) console.warn(line);
    else console.info(line);
  };

  const headers = (
    extra: Record<string, string> = {},
  ): Record<string, string> => ({
    "X-Request-Id": requestId,
    "Cache-Control": "no-store",
    ...(rateLimit ? rateLimitHeaders(rateLimit) : {}),
    ...extra,
  });

  const fail = (
    status: number,
    code: string,
    message: string,
    extra: Record<string, string> = {},
  ): NextResponse => {
    outcome = code;
    log(status);
    return NextResponse.json(
      { error: { code, message } },
      { status, headers: headers(extra) },
    );
  };

  try {
    // 1. Authentication --------------------------------------------------------
    const presented = extractPresentedKey(req);
    if (!presented.raw) {
      if (presented.malformed) {
        return fail(
          401,
          "invalid_api_key",
          "Authorization header must be: Bearer <api-key>",
          { "WWW-Authenticate": "Bearer" },
        );
      }
      return fail(
        401,
        "missing_api_key",
        "Missing API key. Send Authorization: Bearer <api-key>.",
        {
          "WWW-Authenticate": "Bearer",
        },
      );
    }

    const now = new Date();
    const auth = await authenticateApiKey(presented.raw, now);
    if (!auth.ok) {
      return fail(
        auth.status,
        auth.code,
        auth.message,
        auth.status === 401 ? { "WWW-Authenticate": "Bearer" } : {},
      );
    }
    apiKeyId = auth.key.id;
    tenantId = auth.key.tenantId;

    // 2. Rate limit (before idempotency: replays also consume quota) -----------
    rateLimit = await consumeApiRateLimit(
      auth.key.id,
      auth.key.rateLimitPerMinute,
      now,
    );
    await touchApiKeyLastUsed(auth.key.id, now);
    if (!rateLimit.allowed) {
      return fail(
        429,
        "rate_limit_exceeded",
        `Rate limit of ${rateLimit.limit} requests per minute exceeded. Retry after ${rateLimit.retryAfterSeconds}s.`,
        { "Retry-After": String(rateLimit.retryAfterSeconds) },
      );
    }

    // Read the raw body once so idempotency can fingerprint the exact payload.
    let rawBody = "";
    if (method !== "GET" && method !== "HEAD") {
      const contentLength = req.headers.get("content-length");
      if (contentLength !== null) {
        const declared = Number(contentLength);
        if (Number.isFinite(declared) && declared > PUBLIC_API_MAX_BODY_BYTES) {
          return fail(
            413,
            "payload_too_large",
            `Request body must be at most ${PUBLIC_API_MAX_BODY_BYTES} bytes`,
          );
        }
      }
      try {
        rawBody = await req.text();
      } catch {
        return fail(400, "invalid_body", "Could not read the request body");
      }
      if (Buffer.byteLength(rawBody, "utf8") > PUBLIC_API_MAX_BODY_BYTES) {
        return fail(
          413,
          "payload_too_large",
          `Request body must be at most ${PUBLIC_API_MAX_BODY_BYTES} bytes`,
        );
      }
    }

    // 3. Idempotency -----------------------------------------------------------
    let idempotencyKey: string | null = null;
    if (isMutating) {
      const raw = req.headers.get("idempotency-key");
      if (raw !== null) {
        if (!isValidIdempotencyKey(raw)) {
          return fail(
            400,
            "invalid_idempotency_key",
            "Idempotency-Key must be 8-255 visible ASCII characters",
          );
        }
        idempotencyKey = raw;
      }
    }

    let claimId: string | null = null;
    if (idempotencyKey) {
      const fingerprint = idempotencyFingerprint(
        method,
        `${url.pathname}${url.search}`,
        rawBody,
      );
      const begin = await beginIdempotentRequest({
        tenantId: auth.key.tenantId,
        apiKeyId: auth.key.id,
        idempotencyKey,
        requestHash: fingerprint,
        now,
      });
      if (begin.type === "replay") {
        let stored: unknown = null;
        try {
          stored = JSON.parse(begin.body);
        } catch {
          stored = null;
        }
        outcome = "replayed";
        log(begin.status);
        return NextResponse.json(
          stored ?? {
            error: {
              code: "internal_error",
              message: "Stored response could not be read",
            },
          },
          {
            status: begin.status,
            headers: headers({ "Idempotent-Replayed": "true" }),
          },
        );
      }
      if (begin.type === "conflict") {
        if (begin.reason === "different_payload") {
          return fail(
            409,
            "idempotency_key_reused",
            "This Idempotency-Key was already used for a different request",
          );
        }
        return fail(
          409,
          "idempotency_in_progress",
          "A request with this Idempotency-Key is still being processed. Retry shortly.",
          { "Retry-After": "1" },
        );
      }
      claimId = begin.id;
    }

    // 4. Handler ---------------------------------------------------------------
    let status = 200;
    let body: unknown;
    try {
      const result = await handler({
        requestId,
        key: auth.key,
        actor: auth.actor,
        rateLimit,
        now,
        rawBody,
        method,
        url,
      });
      status = result.status ?? 200;
      body = result.body;
    } catch (error) {
      if (error instanceof ServiceError) {
        status = error.status;
        outcome = error.code ?? errorCodeForStatus(status);
        body = { error: { code: outcome, message: error.message } };
      } else {
        console.error(
          JSON.stringify({
            level: "error",
            msg: "public_api_unhandled_error",
            requestId,
            method,
            path: url.pathname,
            apiKeyId,
            error:
              error instanceof Error
                ? (error.stack ?? error.message)
                : String(error),
          }),
        );
        status = 500;
        outcome = "internal_error";
        body = {
          error: { code: "internal_error", message: "Internal server error" },
        };
      }
    }

    if (claimId) {
      try {
        if (status < 500) {
          await completeIdempotentRequest(
            claimId,
            status,
            JSON.stringify(body),
            new Date(),
          );
        } else {
          await releaseIdempotentRequest(claimId);
        }
      } catch (error) {
        console.error(
          JSON.stringify({
            level: "error",
            msg: "public_api_idempotency_store_failed",
            requestId,
            apiKeyId,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }

    log(status);
    return NextResponse.json(body, { status, headers: headers() });
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "public_api_unhandled_error",
        requestId,
        method,
        path: url.pathname,
        apiKeyId,
        error:
          error instanceof Error
            ? (error.stack ?? error.message)
            : String(error),
      }),
    );
    outcome = "internal_error";
    log(500);
    return NextResponse.json(
      { error: { code: "internal_error", message: "Internal server error" } },
      {
        status: 500,
        headers: headers(),
      },
    );
  }
}
