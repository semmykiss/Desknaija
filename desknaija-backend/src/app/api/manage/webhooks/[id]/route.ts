import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  disableWebhook,
  getWebhookWithDeliveries,
  updateWebhook,
} from "@/lib/services/webhooks";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("webhook.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json(await getWebhookWithDeliveries(guard.actor, id));
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("webhook.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json({
      row: await updateWebhook(guard.actor, id, body),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Soft disable: webhooks are never hard-deleted so delivery history remains. */
export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("webhook.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({ row: await disableWebhook(guard.actor, id) });
  } catch (e) {
    return errorResponse(e);
  }
}
