import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { setWhatsAppTemplateActive } from "@/lib/services/whatsapp-templates";

type Params = { params: Promise<{ id: string }> };

/** Enable/disable a cached WhatsApp template in the composer. */
export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body || typeof (body as { isActive?: unknown }).isActive !== "boolean") {
    return NextResponse.json(
      { error: "isActive boolean is required" },
      { status: 400 },
    );
  }
  try {
    const row = await setWhatsAppTemplateActive(
      guard.actor,
      id,
      (body as { isActive: boolean }).isActive,
    );
    return NextResponse.json({
      template: {
        id: row.id,
        connectionId: row.connectionId,
        name: row.name,
        language: row.language,
        category: row.category,
        status: row.status,
        components: row.components,
        isActive: row.isActive,
        lastSyncedAt: row.lastSyncedAt,
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
