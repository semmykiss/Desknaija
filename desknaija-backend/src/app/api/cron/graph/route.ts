import { NextResponse } from "next/server";
import { syncAllEmailConnections } from "@/lib/channels/email-sync";
import { renewExpiringGraphSubscriptions } from "@/lib/services/channels";
import { refreshExpiringEmailConnections } from "@/lib/services/email-oauth";
import { authorizeCron } from "@/lib/authz/cron";

/**
 * Cron entry point for email channels: runs inbox sync for Graph, OAuth
 * (Microsoft 365, Google / Google Workspace, Zoho Mail) and IMAP mailboxes,
 * refreshes expiring OAuth mailbox tokens and renews Graph subscriptions
 * expiring within 30 minutes. Authorised with CRON_SECRET or a platform-admin
 * session.
 */
async function run(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  const [sync, subscriptions, emailRefresh] = await Promise.all([
    syncAllEmailConnections(),
    renewExpiringGraphSubscriptions(),
    refreshExpiringEmailConnections(),
  ]);
  return NextResponse.json({ ok: true, sync, subscriptions, emailRefresh });
}

export async function POST(req: Request) {
  return run(req);
}

export async function GET(req: Request) {
  return run(req);
}
