import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { listVoicemails } from "@/lib/services/call-voicemail";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  const url = new URL(req.url);
  try {
    const rows = await listVoicemails(guard.actor.tenantId, {
      status: url.searchParams.get("status") ?? undefined,
      limit: url.searchParams.get("limit")
        ? Number(url.searchParams.get("limit"))
        : undefined,
    });
    return NextResponse.json({ rows });
  } catch (e) {
    return errorResponse(e);
  }
}
