import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { listCalls, getCallCenterStats } from "@/lib/services/call-center";

export async function GET(req: Request) {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  const { searchParams } = new URL(req.url);
  const limit = Math.min(200, Math.max(1, Number(searchParams.get("limit") ?? 100)));
  const status = searchParams.get("status") ?? undefined;
  try {
    const [rows, stats] = await Promise.all([
      listCalls({ tenantId: guard.actor.tenantId, limit, status }),
      getCallCenterStats(guard.actor.tenantId),
    ]);
    return NextResponse.json({ rows, stats });
  } catch (e) {
    return errorResponse(e);
  }
}
