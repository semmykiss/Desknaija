import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/authz/http";
import {
  extractInboundSecret,
  parseInboundBody,
} from "@/lib/channels/email-inbound";
import { receiveInboundSms } from "@/lib/channels/sms-ingest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ connectionId: string }> };

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Public inbound-SMS webhook for one connection (generic SMS gateway).
 *
 *   POST /api/inbound/sms/<connectionId>
 *   x-inbound-secret: <per-connection API key / webhook secret>   (or ?secret=)
 *
 * Authenticates the connection's encrypted secret in constant time, checks
 * the tenant's sms flag and channel status, normalises the provider payload
 * and runs it through the shared ingestion pipeline.
 * Safe to retry: duplicates are acknowledged without creating a second ticket.
 */
export async function POST(req: Request, { params }: Params) {
  const { connectionId } = await params;
  try {
    const declaredLength = Number(req.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    const raw = await req.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    // Parse leniently: authentication and flag/status checks happen before the
    // payload is validated, so unauthenticated callers always get 401.
    const payload = parseInboundBody(raw);
    const result = await receiveInboundSms(
      connectionId,
      extractInboundSecret(req),
      payload,
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return errorResponse(e);
  }
}
