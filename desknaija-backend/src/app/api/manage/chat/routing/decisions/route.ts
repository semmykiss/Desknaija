import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { listRoutingDecisions } from "@/lib/services/chat-routing";

/** Recent routing decisions, newest first (who got which chat and why). */
export async function GET(req: Request) {
  const guard = await guardPermission("chat.view");
  if (!guard.ok) return guard.response;
  const limit =
    Number(new URL(req.url).searchParams.get("limit") ?? 100) || 100;
  try {
    return NextResponse.json({
      rows: await listRoutingDecisions(guard.actor.tenantId, limit),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
