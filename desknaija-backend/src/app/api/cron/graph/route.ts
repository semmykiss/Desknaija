import { NextResponse } from "next/server";
import { syncAllGraphConnections } from "@/lib/channels/email-ingest";
import { renewExpiringGraphSubscriptions } from "@/lib/services/channels";
import { authorizeCron } from "@/lib/authz/cron";

/**
 * Cron entry point for the Graph email channel: runs inbox delta sync and
 * renews subscriptions expiring within 30 minutes. Authorised with CRON_SECRET
 * or a platform-admin session.
 */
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
