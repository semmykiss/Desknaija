import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/authz/http";
import { BILLING_WEBHOOK_SIGNATURE_HEADER } from "@/lib/billing-provider";
import { processBillingWebhook } from "@/lib/services/billing";

/**
 * Payment-provider webhook endpoint. No session: authenticity comes from the
 * HMAC-SHA256 `x-billing-signature` header (`sha256=<hex>`), verified against
 * BILLING_WEBHOOK_SECRET. Events are idempotent on the provider event id.
 */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get(BILLING_WEBHOOK_SIGNATURE_HEADER);
    const result = await processBillingWebhook(rawBody, signature);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
