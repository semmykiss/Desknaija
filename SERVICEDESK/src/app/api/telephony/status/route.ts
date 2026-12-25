import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { callLog } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { verifyTwilioRequest } from "@/lib/telephony/webhook";

export const dynamic = "force-dynamic";

/** Twilio status callback: update call status + duration (idempotent). */
export async function POST(req: Request) {
  const tenantId = await verifyTwilioRequest(req);
  if (!tenantId) return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  const raw = await req.text();
  const form = new URLSearchParams(raw);
  const callSid = form.get("CallSid") ?? "";
  if (!callSid) return NextResponse.json({ error: "Missing CallSid" }, { status: 400 });
  const [row] = await db.update(callLog)
    .set({
      status: form.get("CallStatus") ?? "unknown",
      ...(form.get("CallDuration") ? { durationSeconds: Number(form.get("CallDuration")) } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(callLog.tenantId, tenantId), eq(callLog.callSid, callSid)))
    .returning();
  if (!row) return NextResponse.json({ ok: false, reason: "unknown_call" }, { status: 200 });
  return NextResponse.json({ ok: true });
}
