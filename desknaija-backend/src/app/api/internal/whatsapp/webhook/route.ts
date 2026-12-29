import { NextResponse } from "next/server";
import { errorResponse, readJson } from "@/lib/authz/http";
import { requireWorkerAuth } from "@/lib/channels/worker-auth";
import { processWhatsAppWebhookEvent } from "@/lib/channels/whatsapp-inbound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Worker-only: process one persisted WhatsApp webhook event idempotently. */
export async function POST(req: Request) {
  try {
    requireWorkerAuth(req);
    const body = await readJson(req);
    const eventId =
      body && typeof body.eventId === "string" ? body.eventId : null;
    if (!eventId) {
      return NextResponse.json(
        { error: "eventId is required" },
        { status: 400 },
      );
    }
    const result = await processWhatsAppWebhookEvent(eventId);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
