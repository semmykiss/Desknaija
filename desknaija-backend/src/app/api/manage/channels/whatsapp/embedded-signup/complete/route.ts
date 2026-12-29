import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { completeWhatsAppEmbeddedSignup } from "@/lib/services/whatsapp-signup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Connect the phone number selected from a pending Embedded Signup session. */
export async function POST(req: Request) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  try {
    const body = await readJson(req);
    const pendingId =
      body && typeof (body as { pendingId?: unknown }).pendingId === "string"
        ? (body as { pendingId: string }).pendingId
        : "";
    const phoneNumberId =
      body &&
      typeof (body as { phoneNumberId?: unknown }).phoneNumberId === "string"
        ? (body as { phoneNumberId: string }).phoneNumberId
        : "";
    if (!pendingId || !phoneNumberId) {
      return NextResponse.json(
        { error: "pendingId and phoneNumberId are required" },
        { status: 400 },
      );
    }
    const connection = await completeWhatsAppEmbeddedSignup(
      guard.actor,
      pendingId,
      phoneNumberId,
    );
    return NextResponse.json({ connection });
  } catch (e) {
    return errorResponse(e);
  }
}
