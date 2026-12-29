import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { syncWhatsAppTemplates } from "@/lib/services/whatsapp-templates";

/** Sync approved/known message templates from Meta for this tenant's WhatsApp connection(s). */
export async function POST(req: Request) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const body = (await readJson(req)) ?? {};
  const connectionId =
    body && typeof (body as { connectionId?: unknown }).connectionId === "string"
      ? ((body as { connectionId: string }).connectionId)
      : null;
  try {
    const result = await syncWhatsAppTemplates(guard.actor, { connectionId });
    return NextResponse.json({
      synced: result.synced,
      templates: result.templates.map((row) => ({
        id: row.id,
        connectionId: row.connectionId,
        name: row.name,
        language: row.language,
        category: row.category,
        status: row.status,
        parameterFormat: row.parameterFormat,
        components: row.components,
        rejectedReason: row.rejectedReason,
        isActive: row.isActive,
        lastSyncedAt: row.lastSyncedAt,
      })),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
