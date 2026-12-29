import { NextResponse } from "next/server";
import { authorizeCron } from "@/lib/authz/cron";
import { syncAllSmsConnections } from "@/lib/channels/sms-ingest";

/**
 * Cron entry point for TextBee SMS channels: polls received messages for
 * every active TextBee connection and feeds them into the shared ingest
 * pipeline. Authorised with CRON_SECRET or a platform-admin session.
 */
async function run(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  const sms = await syncAllSmsConnections();
  return NextResponse.json({ ok: true, sms });
}

export async function POST(req: Request) {
  return run(req);
}

export async function GET(req: Request) {
  return run(req);
}
