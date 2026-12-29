import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/authz/http";
import { verifyWhatsAppChallenge } from "@/lib/channels/whatsapp-webhook";
import { receiveWhatsAppWebhook } from "@/lib/channels/whatsapp-inbound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Meta may batch up to 1000 changes; allow headroom while bounding memory. */
const MAX_BODY_BYTES = 5 * 1024 * 1024;

/**
 * Meta Cloud API webhook endpoint (official Graph API only).
 *
 * GET  verification handshake: echoes `hub.challenge` only when
 *      `hub.mode=subscribe` and `hub.verify_token` matches
 *      `WHATSAPP_VERIFY_TOKEN`.
 * POST inbound messages/statuses: verifies `X-Hub-Signature-256` over the raw
 *      body with the Meta app secret, persists the raw delivery in the
 *      durable inbox, and returns 200 immediately. Processing happens
 *      asynchronously in the worker, so Redis downtime never loses events.
 */
export async function GET(req: Request) {
  try {
    const result = verifyWhatsAppChallenge(new URL(req.url).searchParams);
    return new NextResponse(result.body, {
      status: result.status,
      headers: {
        "content-type": `${result.contentType}; charset=utf-8`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  try {
    const declaredLength = Number(req.headers.get("content-length") ?? "");
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_BODY_BYTES
    ) {
      return NextResponse.json(
        { error: "Payload too large" },
        { status: 413 },
      );
    }
    // Signature must be computed over the exact bytes Meta sent, so read the
    // raw text body before any JSON parsing or normalisation.
    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "Payload too large" },
        { status: 413 },
      );
    }
    const receipt = await receiveWhatsAppWebhook(
      rawBody,
      req.headers.get("x-hub-signature-256"),
    );
    return NextResponse.json(receipt);
  } catch (e) {
    return errorResponse(e);
  }
}
