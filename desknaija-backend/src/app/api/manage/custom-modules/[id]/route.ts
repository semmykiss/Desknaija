import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  deleteCustomModule,
  updateCustomModule,
} from "@/lib/services/custom-modules";

/** Update a custom module definition. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const module = await updateCustomModule(guard.actor, id, body);
    return NextResponse.json({ module });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Delete a custom module and its records. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("customize.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    await deleteCustomModule(guard.actor, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
