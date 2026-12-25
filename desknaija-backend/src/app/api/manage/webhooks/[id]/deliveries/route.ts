import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { listWebhookDeliveries } from "@/lib/services/webhooks";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const guard = await guardPermission("webhook.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const limitParam = Number(new URL(req.url).searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(limitParam)
    ? Math.min(100, Math.max(1, Math.trunc(limitParam)))
    : 50;
  try {
    return NextResponse.json({
      rows: await listWebhookDeliveries(guard.actor, id, limit),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
