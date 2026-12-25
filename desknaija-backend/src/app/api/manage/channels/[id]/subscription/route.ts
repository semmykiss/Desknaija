import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import {
  renewChannelSubscription,
  subscribeChannelConnection,
  unsubscribeChannelConnection,
} from "@/lib/services/channels";

type Params = { params: Promise<{ id: string }> };

/** Create (POST), renew (PATCH) or remove (DELETE) the Graph change subscription. */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json(
      { row: await subscribeChannelConnection(guard.actor, id) },
      { status: 201 },
    );
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      row: await renewChannelSubscription(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      row: await unsubscribeChannelConnection(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
