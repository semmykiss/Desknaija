import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { listRecordings } from "@/lib/services/call-center";

type Params = { params: Promise<{ callSid: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  const { callSid } = await params;
  try {
    return NextResponse.json({
      rows: await listRecordings(guard.actor.tenantId, callSid),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
