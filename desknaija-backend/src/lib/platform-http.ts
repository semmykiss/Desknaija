/**
 * HTTP helpers for the platform owner console API.
 *
 * Every `/api/platform/*` handler returns 404 while the `platformConsole`
 * deployment flag is off (the console does not exist for tenants) and 401
 * unless a valid owner session cookie is presented.
 */
import { NextResponse } from "next/server";
import type { PlatformOwner } from "@/lib/db/schema";
import {
  ownerConsoleEnabled,
  requirePlatformOwner,
} from "@/lib/services/platform";
import { ServiceError } from "@/lib/services/errors";

export function platformNotFound(): NextResponse {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

export function errorToResponse(e: unknown): NextResponse {
  if (e instanceof ServiceError) {
    return NextResponse.json(
      { error: e.message, code: e.code },
      { status: e.status },
    );
  }
  console.error("Platform API error", e);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function readJsonBody(req: Request): Promise<unknown> {
  return req.json().catch(() => null);
}

/** Run an owner-only handler; 404 when the console flag is off, 401 without an owner cookie. */
export async function withPlatformOwner(
  handler: (owner: PlatformOwner) => Promise<NextResponse>,
): Promise<NextResponse> {
  if (!ownerConsoleEnabled()) return platformNotFound();
  let owner: PlatformOwner;
  try {
    owner = await requirePlatformOwner();
  } catch (e) {
    return errorToResponse(e);
  }
  try {
    return await handler(owner);
  } catch (e) {
    return errorToResponse(e);
  }
}

/** Run a public console handler (login) gated only by the deployment flag. */
export async function withPlatformFlag(
  handler: () => Promise<NextResponse>,
): Promise<NextResponse> {
  if (!ownerConsoleEnabled()) return platformNotFound();
  try {
    return await handler();
  } catch (e) {
    return errorToResponse(e);
  }
}
