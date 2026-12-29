import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { restoreWhatsAppConsent } from "@/lib/services/whatsapp-consent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Admin restore: clear a contact's WhatsApp opt-out after they re-consented
 * through another channel (company admins only; audited).
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  try {
    const { id } = await params;
    const consent = await restoreWhatsAppConsent({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      consentId: id,
    });
    return NextResponse.json({ consent });
  } catch (e) {
    return errorResponse(e);
  }
}
