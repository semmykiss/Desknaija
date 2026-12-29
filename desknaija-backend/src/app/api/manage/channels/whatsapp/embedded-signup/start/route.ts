import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import { startWhatsAppEmbeddedSignup } from "@/lib/services/whatsapp-signup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Begin the Meta Embedded Signup handshake for a WhatsApp business number. */
export async function POST() {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  try {
    const result = await startWhatsAppEmbeddedSignup(guard.actor);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
