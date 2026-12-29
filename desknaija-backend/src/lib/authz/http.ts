/**
 * API-route authorization helpers. Every handler starts by resolving the actor
 * from the session and then declaring the permission it needs - deny by default.
 */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { resolveActor } from "./actor";
import {
  canUseSupervisorMonitor,
  hasPermission,
  hasTenantScope,
  type Actor,
} from "./policy";
import type { PermissionCode } from "./permissions";
import { ServiceError } from "@/lib/services/errors";

/** Map a thrown ServiceError (or unknown error) to a JSON response. */
export function errorResponse(e: unknown): NextResponse {
  if (e instanceof ServiceError) {
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
  console.error("API error", e);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

/** Read a JSON body, returning null when it is missing or malformed. */
export async function readJson(
  req: Request,
): Promise<Record<string, unknown> | null> {
  const body = await req.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

export function unauthorized(message = "Unauthorized"): NextResponse {
  return NextResponse.json({ error: message }, { status: 401 });
}

export function forbidden(message = "Forbidden"): NextResponse {
  return NextResponse.json({ error: message }, { status: 403 });
}

export function notFound(message = "Not found"): NextResponse {
  return NextResponse.json({ error: message }, { status: 404 });
}

/** Resolve the active actor for an API request. Returns null when unauthenticated or deactivated. */
export async function getApiActor(): Promise<Actor | null> {
  const session = await getSession();
  return resolveActor(session?.user?.id);
}

type Guard<T> =
  { ok: true; actor: Actor; value?: T } | { ok: false; response: NextResponse };

/** Requires an active actor holding `permission` through any assignment. */
export async function guardPermission(
  permission: PermissionCode,
): Promise<Guard<void>> {
  const actor = await getApiActor();
  if (!actor) return { ok: false, response: unauthorized() };
  if (!hasPermission(actor, permission))
    return {
      ok: false,
      response: forbidden(`Missing permission: ${permission}`),
    };
  return { ok: true, actor };
}

/**
 * Requires the Supervisor Monitor feature: a supervisor/admin role that
 * actively carries `monitor.view`.
 */
export async function guardMonitorPermission(): Promise<Guard<void>> {
  const actor = await getApiActor();
  if (!actor) return { ok: false, response: unauthorized() };
  if (!hasPermission(actor, "monitor.view"))
    return {
      ok: false,
      response: forbidden("Missing permission: monitor.view"),
    };
  if (!canUseSupervisorMonitor(actor))
    return {
      ok: false,
      response: forbidden(
        "Supervisor Monitor is restricted to supervisors and admins",
      ),
    };
  return { ok: true, actor };
}

/** Requires an active actor holding `permission` at tenant scope. */
export async function guardTenantPermission(
  permission: PermissionCode,
): Promise<Guard<void>> {
  const actor = await getApiActor();
  if (!actor) return { ok: false, response: unauthorized() };
  if (!hasPermission(actor, permission))
    return {
      ok: false,
      response: forbidden(`Missing permission: ${permission}`),
    };
  if (!hasTenantScope(actor, permission)) {
    return {
      ok: false,
      response: forbidden(`Permission ${permission} requires tenant scope`),
    };
  }
  return { ok: true, actor };
}

/** Requires any active actor (e.g. own profile / own notifications). */
export async function guardActor(): Promise<Guard<void>> {
  const actor = await getApiActor();
  if (!actor) return { ok: false, response: unauthorized() };
  return { ok: true, actor };
}
