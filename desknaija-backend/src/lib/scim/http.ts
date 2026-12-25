/**
 * shared HTTP pipeline for the SCIM 2.0 API (`/api/scim/v2`).
 *
 * Enforces in order:
 *   1. Bearer SCIM token authentication (tenant-scoped, hashed at rest).
 *   2. The tenant `scim` feature flag (kill switch).
 *   3. A bounded request body (512 KiB) parsed as a JSON object.
 *   4. RFC 7644 error envelopes and `application/scim+json` responses.
 *
 * Every response carries `X-Request-Id` and `Cache-Control: no-store`, and one
 * structured `scim_request` log line is written per request.
 */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ServiceError } from "@/lib/services/errors";
import {
  authenticateScimToken,
  touchScimTokenLastUsed,
  type ScimAuthFailure,
} from "@/lib/services/scim";
import { SCIM_CONTENT_TYPE, scimErrorBody } from "@/lib/scim/protocol";
import type { ScimToken } from "@/lib/db/schema";

export const SCIM_MAX_BODY_BYTES = 512 * 1024;

export type ScimRequestContext = {
  requestId: string;
  token: ScimToken;
  tenantId: string;
  method: string;
  url: URL;
  baseUrl: string;
  rawBody: string;
  json: Record<string, unknown> | null;
  now: Date;
};

export type ScimRouteResult = {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
};

function extractBearer(req: Request): {
  raw: string | null;
  malformed: boolean;
} {
  const authorization = req.headers.get("authorization");
  if (authorization === null || authorization.trim() === "")
    return { raw: null, malformed: false };
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  if (!match) return { raw: null, malformed: true };
  return { raw: match[1], malformed: false };
}

function scimTypeForError(error: ServiceError): string | undefined {
  if (
    error.code === "uniqueness" ||
    error.code === "invalidFilter" ||
    error.code === "invalidValue" ||
    error.code === "mutability"
  ) {
    return error.code;
  }
  return undefined;
}

export async function handleScimRequest(
  req: Request,
  handler: (ctx: ScimRequestContext) => Promise<ScimRouteResult>,
): Promise<NextResponse> {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const method = req.method.toUpperCase();
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    url = new URL("http://localhost/api/scim/v2");
  }
  let tokenId: string | null = null;
  let tenantId: string | null = null;
  let outcome: string | undefined;

  const log = (status: number) => {
    const fields = {
      level: status >= 500 ? "error" : status >= 400 ? "warn" : "info",
      msg: "scim_request",
      requestId,
      method,
      path: url.pathname,
      status,
      durationMs: Date.now() - startedAt,
      tokenId,
      tenantId,
      ...(outcome ? { outcome } : {}),
    };
    const line = JSON.stringify(fields);
    if (status >= 500) console.error(line);
    else if (status >= 400) console.warn(line);
    else console.info(line);
  };

  const respond = (
    status: number,
    body: unknown,
    extraHeaders: Record<string, string> = {},
    outcomeCode?: string,
  ): NextResponse => {
    if (outcomeCode) outcome = outcomeCode;
    log(status);
    const headers: Record<string, string> = {
      "X-Request-Id": requestId,
      "Cache-Control": "no-store",
      ...extraHeaders,
    };
    if (status === 204) return new NextResponse(null, { status, headers });
    headers["Content-Type"] = SCIM_CONTENT_TYPE;
    return NextResponse.json(body, { status, headers });
  };

  const fail = (
    status: number,
    detail: string,
    opts: {
      code?: string;
      scimType?: string;
      headers?: Record<string, string>;
    } = {},
  ): NextResponse =>
    respond(
      status,
      scimErrorBody(status, detail, opts.scimType),
      opts.headers ?? {},
      opts.code,
    );

  const authFail = (failure: ScimAuthFailure): NextResponse =>
    fail(failure.status, failure.message, {
      code: failure.code,
      headers: failure.status === 401 ? { "WWW-Authenticate": "Bearer" } : {},
    });

  try {
    // 1. Authentication --------------------------------------------------------
    const presented = extractBearer(req);
    if (!presented.raw) {
      if (presented.malformed) {
        return fail(401, "Authorization header must be: Bearer <scim-token>", {
          code: "invalid_token",
          headers: { "WWW-Authenticate": "Bearer" },
        });
      }
      return fail(
        401,
        "Missing SCIM token. Send Authorization: Bearer <scim-token>.",
        {
          code: "missing_token",
          headers: { "WWW-Authenticate": "Bearer" },
        },
      );
    }

    const now = new Date();
    const auth = await authenticateScimToken(presented.raw, now);
    if (!auth.ok) return authFail(auth);
    tokenId = auth.token.id;
    tenantId = auth.tenantId;
    await touchScimTokenLastUsed(auth.token.id, now);

    // 2. Body cap + parse ------------------------------------------------------
    let rawBody = "";
    let json: Record<string, unknown> | null = null;
    if (method !== "GET" && method !== "HEAD" && method !== "DELETE") {
      const contentLength = req.headers.get("content-length");
      if (contentLength !== null) {
        const declared = Number(contentLength);
        if (Number.isFinite(declared) && declared > SCIM_MAX_BODY_BYTES) {
          return fail(
            413,
            `Request body must be at most ${SCIM_MAX_BODY_BYTES} bytes`,
            { code: "payload_too_large" },
          );
        }
      }
      try {
        rawBody = await req.text();
      } catch {
        return fail(400, "Could not read the request body", {
          code: "invalidSyntax",
        });
      }
      if (Buffer.byteLength(rawBody, "utf8") > SCIM_MAX_BODY_BYTES) {
        return fail(
          413,
          `Request body must be at most ${SCIM_MAX_BODY_BYTES} bytes`,
          { code: "payload_too_large" },
        );
      }
      if (!rawBody.trim()) {
        return fail(400, "Request body must be a JSON object", {
          code: "invalidSyntax",
        });
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return fail(400, "Request body must be valid JSON", {
          code: "invalidSyntax",
        });
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return fail(400, "Request body must be a JSON object", {
          code: "invalidSyntax",
        });
      }
      json = parsed as Record<string, unknown>;
    }

    // 3. Handler ---------------------------------------------------------------
    const result = await handler({
      requestId,
      token: auth.token,
      tenantId: auth.tenantId,
      method,
      url,
      baseUrl: `${url.origin}/api/scim/v2`,
      rawBody,
      json,
      now,
    });
    return respond(
      result.status ?? 200,
      result.body ?? null,
      result.headers ?? {},
    );
  } catch (error) {
    if (error instanceof ServiceError) {
      return fail(error.status, error.message, {
        code: error.code,
        scimType: scimTypeForError(error),
      });
    }
    console.error("SCIM request failed", error);
    return fail(500, "Internal server error", { code: "internal_error" });
  }
}
