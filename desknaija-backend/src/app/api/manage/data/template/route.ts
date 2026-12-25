import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import {
  getImportTemplate,
  requireTransferEnabled,
} from "@/lib/services/data-transfer";
import { DATA_ENTITIES, type DataEntity } from "@/lib/data-transfer";

/** Download the CSV header template for an import entity. */
export async function GET(req: Request) {
  const guard = await guardPermission("data.import");
  if (!guard.ok) return guard.response;
  const raw = new URL(req.url).searchParams.get("entity");
  if (!raw || !(DATA_ENTITIES as readonly string[]).includes(raw)) {
    return NextResponse.json(
      { error: "Unknown import entity" },
      { status: 400 },
    );
  }
  try {
    await requireTransferEnabled(guard.actor.tenantId);
    const template = getImportTemplate(raw as DataEntity);
    return new NextResponse(template.content, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${template.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
