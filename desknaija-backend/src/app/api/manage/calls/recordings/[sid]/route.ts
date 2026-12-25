import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { releaseRecording } from "@/lib/services/call-center";

type Params = { params: Promise<{ sid: string }> };

/** Soft-release a recording - keeps the row and audit history. */
export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { sid } = await params;
  try {
    const row = await releaseRecording({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      recordingSid: sid,
    });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
