import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { getCall } from "@/lib/services/call-center";

type Params = { params: Promise<{ callSid: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  const { callSid } = await params;
  try {
    const row = await getCall(guard.actor.tenantId, callSid);
    if (!row) return NextResponse.json({ error: "Call not found" }, { status: 404 });
    return NextResponse.json({ row });
  } catch (e) {
    return errorResponse(e);
  }
}
