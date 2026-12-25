import { NextResponse } from "next/server";
import { authorizeCron } from "@/lib/authz/cron";
import { dispatchDueWebhookDeliveries } from "@/lib/services/webhooks";

/**
 * Cron entry point for outbound webhooks: delivers pending/retrying deliveries
 * whose `next_attempt_at` is due (schedule every minute). Authorised with
 * CRON_SECRET or a platform-admin session.
 */
async function run(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  const summary = await dispatchDueWebhookDeliveries();
  return NextResponse.json({ ok: true, ...summary });
}

export async function POST(req: Request) {
  return run(req);
}

export async function GET(req: Request) {
  return run(req);
}
