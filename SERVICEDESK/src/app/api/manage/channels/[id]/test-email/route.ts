import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { sendTestInboundEmail } from "@/lib/services/channels";

type Params = { params: Promise<{ id: string }> };

/**
 * Admin action: inject a sample inbound email through the real inbound pipeline
 * (creates/replies to a ticket, customer and audit entries) so a workspace can
 * verify an inbound email channel without an external provider.
 */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const result = await sendTestInboundEmail(guard.actor, id);
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    return errorResponse(e);
  }
}
