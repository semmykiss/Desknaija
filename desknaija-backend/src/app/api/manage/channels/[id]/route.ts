import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  deactivateChannelConnection,
  deleteChannelConnection,
  getChannelConnection,
  updateChannelConnection,
} from "@/lib/services/channels";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      row: await getChannelConnection(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    return NextResponse.json({
      row: await updateChannelConnection(guard.actor, id, body),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/**
 * DELETE without a query parameter soft-disables a channel (history kept).
 * `?permanent=1` removes the connection and its channel messages for good.
 */
export async function DELETE(req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const permanent = new URL(req.url).searchParams.get("permanent");
  try {
    if (permanent === "1" || permanent === "true") {
      return NextResponse.json({
        ok: true,
        result: await deleteChannelConnection(guard.actor, id),
      });
    }
    return NextResponse.json({
      row: await deactivateChannelConnection(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
