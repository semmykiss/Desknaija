import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/authz/http";
import { receiveXWebhook, verifyXWebhook } from "@/lib/channels/social-ingest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1024 * 1024;

/** App-level X Account Activity webhook (CRC + signed event deliveries). */
export async function GET(req: Request) {
  try {
    const result = await verifyXWebhook(new URL(req.url).searchParams);
    return new NextResponse(result.body, {
      status: result.status,
      headers: { "content-type": `${result.contentType}; charset=utf-8` },
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  try {
    const declaredLength = Number(req.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    const results = await receiveXWebhook(
      rawBody,
      req.headers.get("x-twitter-webhooks-signature"),
    );
    return NextResponse.json({ ok: true, processed: results.length, results });
  } catch (e) {
    return errorResponse(e);
  }
}
