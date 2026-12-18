import { NextResponse } from "next/server";
import { syncAllGraphConnections } from "@/lib/channels/email-ingest";
import { renewExpiringGraphSubscriptions } from "@/lib/services/channels";
import { getApiActor } from "@/lib/authz/http";
import { hasTenantScope } from "@/lib/authz/policy";

/**
 * Cron entry point for the Graph email channel.
 *
 * Authorised when either:
 *  - the request carries CRON_SECRET (x-cron-secret header or Bearer token), or
 *  - an active platform admin (platform.operate) calls it from a session.
 * If CRON_SECRET is unset only platform admins may trigger the job.
 */
async function authorizeCron(req: Request): Promise<NextResponse | null> {
  const secret = process.env.CRON_SECRET;
  const provided = req.headers.get("x-cron-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (secret && provided && provided === secret) return null;
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasTenantScope(actor, "platform.operate")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return null;
}

async function run(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  const [sync, subscriptions] = await Promise.all([
    syncAllGraphConnections(),
    renewExpiringGraphSubscriptions(),
  ]);
  return NextResponse.json({ ok: true, sync, subscriptions });
}

export async function POST(req: Request) {
  return run(req);
}

export async function GET(req: Request) {
  return run(req);
}
