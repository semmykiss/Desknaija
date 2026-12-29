import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { listWhatsAppTemplatesCached } from "@/lib/services/whatsapp-templates";

/** List cached WhatsApp templates for the actor's tenant (company admins/supervisors with channel.view). */
export async function GET(req: Request) {
  const guard = await guardPermission("channel.view");
  if (!guard.ok) return guard.response;
  try {
    const connectionId =
      new URL(req.url).searchParams.get("connectionId")?.trim() || null;
    const rows = await listWhatsAppTemplatesCached(guard.actor.tenantId, {
      connectionId,
    });
    return NextResponse.json({
      templates: rows.map((row) => ({
        id: row.id,
        connectionId: row.connectionId,
        externalId: row.externalId,
        name: row.name,
        language: row.language,
        category: row.category,
        status: row.status,
        parameterFormat: row.parameterFormat,
        components: row.components,
        rejectedReason: row.rejectedReason,
        qualityScore: row.qualityScore,
        isActive: row.isActive,
        lastSyncedAt: row.lastSyncedAt,
      })),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
