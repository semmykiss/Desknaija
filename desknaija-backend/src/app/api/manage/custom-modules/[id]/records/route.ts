import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  createCustomModuleRecord,
  listCustomModuleRecords,
} from "@/lib/services/custom-modules";

/** List records in a custom module. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("record.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 100);
  try {
    const data = await listCustomModuleRecords(
      guard.actor,
      id,
      Number.isFinite(limit) ? limit : 100,
    );
    return NextResponse.json(data);
  } catch (e) {
    return errorResponse(e);
  }
}

/** Create a record in a custom module. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("record.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const record = await createCustomModuleRecord(guard.actor, id, body);
    return NextResponse.json({ record }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
