import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { rotateInboundChannelSecret } from "@/lib/services/channels";

type Params = { params: Promise<{ id: string }> };

/** Replace the webhook secret of an inbound email channel; returns it once. */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      row: await rotateInboundChannelSecret(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
