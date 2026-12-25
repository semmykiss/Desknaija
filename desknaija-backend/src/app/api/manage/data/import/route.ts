import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import {
  importEntity,
  requireTransferEnabled,
} from "@/lib/services/data-transfer";
import {
  DATA_ENTITIES,
  IMPORT_MAX_FILE_BYTES,
  type DataEntity,
} from "@/lib/data-transfer";

function parseEntity(raw: unknown): DataEntity | null {
  return typeof raw === "string" &&
    (DATA_ENTITIES as readonly string[]).includes(raw)
    ? (raw as DataEntity)
    : null;
}

/** Upload a CSV file to create/update rows for one entity. */
export async function POST(req: Request) {
  const guard = await guardPermission("data.import");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  let entityRaw: unknown = new URL(req.url).searchParams.get("entity");
  let csvText = "";
  let filename: string | null = null;
  const contentType = req.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      if (form.get("entity")) entityRaw = form.get("entity");
      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "Choose a CSV file to import" },
          { status: 400 },
        );
      }
      if (file.size === 0)
        return NextResponse.json(
          { error: "The CSV file is empty" },
          { status: 400 },
        );
      if (file.size > IMPORT_MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: "CSV file is too large (max 2 MB)" },
          { status: 400 },
        );
      }
      filename = file.name || null;
      csvText = await file.text();
    } else if (
      contentType.includes("text/csv") ||
      contentType.includes("text/plain")
    ) {
      csvText = await req.text();
      if (csvText.length > IMPORT_MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: "CSV file is too large (max 2 MB)" },
          { status: 400 },
        );
      }
    } else {
      return NextResponse.json({ error: "Upload a CSV file" }, { status: 400 });
    }
  } catch {
    return NextResponse.json(
      { error: "Could not read the uploaded file" },
      { status: 400 },
    );
  }

  const entity = parseEntity(entityRaw);
  if (!entity)
    return NextResponse.json(
      { error: "Choose what to import (customers, tickets or kb_articles)" },
      { status: 400 },
    );
  if (csvText.length > IMPORT_MAX_FILE_BYTES) {
    return NextResponse.json(
      { error: "CSV file is too large (max 2 MB)" },
      { status: 400 },
    );
  }

  try {
    await requireTransferEnabled(actor.tenantId);
    const summary = await importEntity(actor, entity, csvText, filename);
    return NextResponse.json(summary, {
      status: summary.status === "failed" ? 422 : 200,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
