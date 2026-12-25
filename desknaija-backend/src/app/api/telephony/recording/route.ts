import { NextResponse } from "next/server";
import { verifyTwilioRequest } from "@/lib/telephony/webhook";
import {
  attachRecording,
  recordConsent,
  appendCallEvent,
} from "@/lib/services/call-center";

export const dynamic = "force-dynamic";

/**
 * Twilio recording webhook. A recording is stored ONLY when the caller has
 * explicitly consented (consent-first). Twilio can push a consent event via
 * `Consent=true` form field, or a separate consent webhook can call
 * recordConsent() before the recording URL is delivered.
 */
export async function POST(req: Request) {
  const tenantId = await verifyTwilioRequest(req);
  if (!tenantId)
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  const raw = await req.text();
  const form = new URLSearchParams(raw);
  const callSid = form.get("CallSid") ?? "";
  const recordingSid = form.get("RecordingSid") ?? "";
  if (!callSid || !recordingSid)
    return NextResponse.json({ error: "Missing identifiers" }, { status: 400 });

  // Consent may arrive inline with the recording webhook.
  const consent = form.get("Consent");
  if (consent !== null) {
    try {
      await recordConsent({ tenantId, callSid, consent: consent === "true" });
      await appendCallEvent({
        tenantId,
        callSid,
        type: "consent",
        detail:
          consent === "true"
            ? "Caller consented to recording"
            : "Caller declined recording",
      });
    } catch {
      // Unknown call: fall through so attachRecording returns a policy response.
    }
  }

  try {
    const saved = await attachRecording({
      tenantId,
      callSid,
      recordingSid,
      storageRef: form.get("RecordingUrl") ?? null,
      durationSeconds: form.get("RecordingDuration")
        ? Number(form.get("RecordingDuration"))
        : null,
    });
    if (!saved) return NextResponse.json({ ok: true, duplicate: true }); // idempotent retry
    await appendCallEvent({
      tenantId,
      callSid,
      type: "recording",
      detail: "Consented recording saved",
      metadata: { recordingSid },
    });
    return NextResponse.json({ ok: true, recordingSid: saved.recordingSid });
  } catch (e) {
    // Consent refusal is a policy decision - return 200 so Twilio stops retrying.
    const message = e instanceof Error ? e.message : "Recording refused";
    return NextResponse.json({ ok: false, reason: message }, { status: 200 });
  }
}
