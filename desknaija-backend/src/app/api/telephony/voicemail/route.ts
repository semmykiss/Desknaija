import { NextResponse } from "next/server";
import { verifyTwilioRequest, messageTwiML } from "@/lib/telephony/webhook";
import { createVoicemail, transcribeVoicemail } from "@/lib/services/call-voicemail";
import { ServiceError } from "@/lib/services/errors";

export const dynamic = "force-dynamic";

function xml(body: string) {
  return new NextResponse(body, {
    status: 200,
    headers: { "content-type": "application/xml" },
  });
}

/**
 * Twilio `<Record>` action webhook for IVR voicemail routes.
 *
 * Creates the voicemail row (idempotent on RecordingSid) and triggers
 * speech-to-text in the background. Always answers with TwiML so the caller
 * hears a clean goodbye.
 */
export async function POST(req: Request) {
  const tenantId = await verifyTwilioRequest(req);
  if (!tenantId)
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  const raw = await req.text();
  const form = new URLSearchParams(raw);
  const callSid = form.get("CallSid") ?? "";
  const recordingSid = form.get("RecordingSid") ?? "";
  const recordingUrl = form.get("RecordingUrl") ?? null;
  const durationRaw = form.get("RecordingDuration");
  const duration =
    durationRaw !== null && durationRaw !== "" && Number.isFinite(Number(durationRaw))
      ? Number(durationRaw)
      : null;
  if (!callSid || !recordingSid)
    return NextResponse.json({ error: "Missing identifiers" }, { status: 400 });
  try {
    const result = await createVoicemail({
      tenantId,
      callSid,
      recordingSid,
      recordingUrl,
      durationSeconds: duration,
    });
    if (result.created && result.row) {
      const id = result.row.id;
      void transcribeVoicemail({ tenantId, id }).catch((e) => {
        console.error("Voicemail transcription error", e);
      });
    }
    return xml(
      messageTwiML("Thank you. Your message has been saved. Goodbye."),
    );
  } catch (e) {
    if (e instanceof ServiceError && e.status === 404) {
      return xml(messageTwiML("Thank you. Goodbye."));
    }
    console.error("Voicemail webhook error", e);
    return xml(messageTwiML("Thank you. Goodbye."));
  }
}
