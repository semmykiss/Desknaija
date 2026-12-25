import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  getScimToken,
  revokeScimToken,
  updateScimToken,
} from "@/lib/services/scim-tokens";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("scim.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({ row: await getScimToken(guard.actor, id) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("scim.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json({
      row: await updateScimToken(guard.actor, id, body),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Soft revoke: the token row and its audit trail remain; credentials stop working immediately. */
export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("scim.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({ row: await revokeScimToken(guard.actor, id) });
  } catch (e) {
    return errorResponse(e);
  }
}
