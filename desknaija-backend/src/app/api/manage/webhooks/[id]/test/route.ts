import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { sendTestWebhook } from "@/lib/services/webhooks";

type Params = { params: Promise<{ id: string }> };

/** Sends one signed `webhook.test` event and returns the delivery record. */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("webhook.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      delivery: await sendTestWebhook(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
