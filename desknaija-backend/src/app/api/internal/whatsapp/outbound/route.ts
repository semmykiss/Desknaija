import { NextResponse } from "next/server";
import { errorResponse, readJson } from "@/lib/authz/http";
import { requireWorkerAuth } from "@/lib/channels/worker-auth";
import { processWhatsAppOutboundMessage } from "@/lib/channels/whatsapp-outbound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Worker-only: send one queued WhatsApp text reply through the Cloud API. */
export async function POST(req: Request) {
  try {
    requireWorkerAuth(req);
    const body = await readJson(req);
    const messageId =
      body && typeof body.messageId === "string" ? body.messageId : null;
    if (!messageId) {
      return NextResponse.json(
        { error: "messageId is required" },
        { status: 400 },
      );
    }
    const result = await processWhatsAppOutboundMessage(messageId);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
