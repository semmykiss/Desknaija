import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { sendTestSocialMessage } from "@/lib/services/channels";

type Params = { params: Promise<{ id: string }> };

/** Admin action: inject a sample social message through the real webhook pipeline. */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const result = await sendTestSocialMessage(guard.actor, id);
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    return errorResponse(e);
  }
}
