import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import { testSipTrunk } from "@/lib/services/call-center";

type Params = { params: Promise<{ id: string }> };

/** Probe SIP signalling (DNS/TCP/TLS) and the optional HTTP SIP bridge. */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const result = await testSipTrunk({
      tenantId: guard.actor.tenantId,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
      id,
    });
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
