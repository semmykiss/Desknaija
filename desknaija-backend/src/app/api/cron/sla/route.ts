import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { runSlaMonitor } from "@/lib/services/sla-monitor";
import { authorizeCron } from "@/lib/authz/cron";

async function run() {
  const rows = await db.select({ id: tenants.id }).from(tenants);
  const results: Record<
    string,
    {
      checked: number;
      updated: number;
      breached: number;
      alertsFired: number;
      notifications: number;
    }
  > = {};
  for (const t of rows) {
    results[t.id] = await runSlaMonitor(t.id);
  }
  return results;
}

/**
 * Authorised with CRON_SECRET or a platform admin session (see lib/authz/cron).
 */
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
