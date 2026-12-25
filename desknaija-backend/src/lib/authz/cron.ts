/**
 * Cron authorisation shared by all `/api/cron/*` routes.
 *
 * A job may run when either:
 *  - the request carries the deployment's CRON_SECRET (`x-cron-secret` header
 *    or `Authorization: Bearer …`), compared in constant time, or
 *  - an active platform admin (`platform.operate` at tenant scope) triggers it
 *    from a signed-in session (useful for manual runs / local dev).
 * When CRON_SECRET is unset only platform admins may trigger the job.
 */
import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/authz/http";
import { hasTenantScope } from "@/lib/authz/policy";
import { safeEqual } from "@/lib/crypto/secrets";

export async function authorizeCron(
  req: Request,
): Promise<NextResponse | null> {
  const secret = process.env.CRON_SECRET;
  const provided =
    req.headers.get("x-cron-secret") ??
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (secret && provided && safeEqual(provided, secret)) return null;
  const actor = await getApiActor();
  if (!actor)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasTenantScope(actor, "platform.operate"))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return null;
}
