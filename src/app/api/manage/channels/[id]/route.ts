import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  deactivateChannelConnection,
  getChannelConnection,
  updateChannelConnection,
} from "@/lib/services/channels";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({ row: await getChannelConnection(guard.actor, id) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json({ row: await updateChannelConnection(guard.actor, id, body) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Soft delete: channels are disabled, never hard-deleted (message history). */
export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({ row: await deactivateChannelConnection(guard.actor, id) });
  } catch (e) {
    return errorResponse(e);
  }
}
