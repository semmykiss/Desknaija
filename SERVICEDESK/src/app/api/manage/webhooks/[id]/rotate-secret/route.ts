import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { rotateWebhookSecret } from "@/lib/services/webhooks";

type Params = { params: Promise<{ id: string }> };

/** Issues a new signing secret. The plaintext secret is returned only here. */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("webhook.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json(await rotateWebhookSecret(guard.actor, id));
  } catch (e) {
    return errorResponse(e);
  }
}
