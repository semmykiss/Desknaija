import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  deleteCustomModuleRecord,
  updateCustomModuleRecord,
} from "@/lib/services/custom-modules";

/** Update a record in a custom module. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; recordId: string }> },
) {
  const guard = await guardPermission("record.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id, recordId } = await params;
  try {
    const record = await updateCustomModuleRecord(
      guard.actor,
      id,
      recordId,
      body,
    );
    return NextResponse.json({ record });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Delete a record from a custom module. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string; recordId: string }> },
) {
  const guard = await guardPermission("record.manage");
  if (!guard.ok) return guard.response;
  const { id, recordId } = await params;
  try {
    await deleteCustomModuleRecord(guard.actor, id, recordId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
