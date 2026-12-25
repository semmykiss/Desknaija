import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import {
  requireTransferEnabled,
  exportEntity,
} from "@/lib/services/data-transfer";
import {
  DATA_ENTITIES,
  DATA_FORMATS,
  type DataEntity,
  type DataFormat,
} from "@/lib/data-transfer";

function parseEntity(raw: string | null): DataEntity | null {
  return raw && (DATA_ENTITIES as readonly string[]).includes(raw)
    ? (raw as DataEntity)
    : null;
}

function parseFormat(raw: string | null): DataFormat | null {
  return raw && (DATA_FORMATS as readonly string[]).includes(raw)
    ? (raw as DataFormat)
    : null;
}

/** Download a tenant-scoped CSV or JSON export of one entity. */
export async function GET(req: Request) {
  const guard = await guardPermission("data.export");
  if (!guard.ok) return guard.response;
  const sp = new URL(req.url).searchParams;
  const entity = parseEntity(sp.get("entity"));
  if (!entity)
    return NextResponse.json(
      { error: "Unknown export entity" },
      { status: 400 },
    );
  const format = parseFormat(sp.get("format") ?? "csv");
  if (!format)
    return NextResponse.json(
      { error: "Unsupported export format" },
      { status: 400 },
    );

  try {
    await requireTransferEnabled(guard.actor.tenantId);
    const filters = {
      status: sp.get("status") ?? undefined,
      priority: sp.get("priority") ?? undefined,
      type: sp.get("type") ?? undefined,
      channel: sp.get("channel") ?? undefined,
      departmentId: sp.get("departmentId") ?? undefined,
      assigneeId: sp.get("assigneeId") ?? undefined,
      search: sp.get("search") ?? undefined,
      sort: sp.get("sort") ?? undefined,
      published: sp.get("published") ?? undefined,
    };
    const result = await exportEntity(guard.actor, entity, format, filters);
    return new NextResponse(result.content, {
      status: 200,
      headers: {
        "Content-Type": result.mime,
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "X-Export-Rows": String(result.total),
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
