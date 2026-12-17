import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { runSlaMonitor } from "@/lib/services/sla-monitor";
import { getApiActor } from "@/lib/authz/http";
import { hasTenantScope } from "@/lib/authz/policy";

async function run() {
  const rows = await db.select({ id: tenants.id }).from(tenants);
  const results: Record<string, { checked: number; updated: number; breached: number; alertsFired: number; notifications: number }> = {};
  for (const t of rows) {
    results[t.id] = await runSlaMonitor(t.id);
  }
  return results;
}

/**
 * Authorised when either:
 *  - the request carries the configured CRON_SECRET (x-cron-secret header or
 *    `Authorization: Bearer …`), or
 *  - an active platform admin (platform.operate) calls it from a session.
 * There is no built-in fallback secret: if CRON_SECRET is unset only platform
 * admins may trigger the job.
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

export async function POST(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  return NextResponse.json({ ok: true, results: await run() });
}

export async function GET(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  return NextResponse.json({ ok: true, results: await run() });
}
