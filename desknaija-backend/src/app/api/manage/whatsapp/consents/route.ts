import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { listWhatsAppConsents } from "@/lib/services/whatsapp-consent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List WhatsApp marketing consent records for the actor's tenant. */
export async function GET(req: Request) {
  const guard = await guardPermission("channel.view");
  if (!guard.ok) return guard.response;
  try {
    const params = new URL(req.url).searchParams;
    const consents = await listWhatsAppConsents(guard.actor.tenantId, {
      optedOutOnly: params.get("optedOut") === "1",
      limit: params.get("limit") ? Number(params.get("limit")) : undefined,
    });
    return NextResponse.json({ consents });
  } catch (e) {
    return errorResponse(e);
  }
}
