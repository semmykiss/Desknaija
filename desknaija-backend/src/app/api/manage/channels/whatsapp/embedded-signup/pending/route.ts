import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { listPendingWhatsAppSignups } from "@/lib/services/whatsapp-signup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Pending Embedded Signup sessions awaiting a phone-number selection. */
export async function GET() {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  try {
    const pending = await listPendingWhatsAppSignups(guard.actor);
    return NextResponse.json({ pending });
  } catch (e) {
    return errorResponse(e);
  }
}
