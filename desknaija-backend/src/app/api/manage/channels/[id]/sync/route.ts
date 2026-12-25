import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { syncChannelConnection } from "@/lib/services/channels";

type Params = { params: Promise<{ id: string }> };

/** Manually pull the inbox delta for a channel (admin action). */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({
      ok: true,
      result: await syncChannelConnection(guard.actor, id),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
