import { NextResponse } from "next/server";
import { verifyTwilioRequest, messageTwiML } from "@/lib/telephony/webhook";
import { recordConsent, appendCallEvent } from "@/lib/services/call-center";

export const dynamic = "force-dynamic";

/**
 * Twilio consent prompt webhook. Plays an explicit "press 1 to consent"
 * prompt; records the caller's choice before any recording is enabled.
 */
export async function POST(req: Request) {
  const tenantId = await verifyTwilioRequest(req);
  if (!tenantId)
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  const raw = await req.text();
  const form = new URLSearchParams(raw);
  const callSid = form.get("CallSid") ?? "";
  const digits = form.get("Digits") ?? "";
  if (!callSid)
    return NextResponse.json({ error: "Missing CallSid" }, { status: 400 });

  if (!digits) {
    const action = new URL(req.url).toString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?><Response><Gather numDigits="1" action="${action.replace(/&/g, "&amp;")}" method="POST"><Say voice="Polly.Ayo">This call may be recorded for quality and training. Press 1 to consent, or press 2 to decline.</Say></Gather><Hangup/></Response>`;
    return new NextResponse(xml, {
      status: 200,
      headers: { "content-type": "application/xml" },
    });
  }

  await recordConsent({ tenantId, callSid, consent: digits === "1" });
  await appendCallEvent({
    tenantId,
    callSid,
    type: "consent",
    detail:
      digits === "1"
        ? "Caller consented to recording"
        : "Caller declined recording",
  });
  return new NextResponse(
    messageTwiML(
      digits === "1"
        ? "Thank you. Recording is enabled."
        : "No recording will be made.",
    ),
    { status: 200, headers: { "content-type": "application/xml" } },
  );
}
