import { NextResponse } from "next/server";
import { verifyTwilioRequest } from "@/lib/telephony/webhook";
import { updateCallStatus, appendCallEvent } from "@/lib/services/call-center";

export const dynamic = "force-dynamic";

const TERMINAL = new Set(["completed", "canceled", "cancelled", "failed", "busy", "no-answer"]);

/** Twilio status callback: update call status + duration (idempotent). */
export async function POST(req: Request) {
  const tenantId = await verifyTwilioRequest(req);
  if (!tenantId)
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  const raw = await req.text();
  const form = new URLSearchParams(raw);
  const callSid = form.get("CallSid") ?? "";
  if (!callSid)
    return NextResponse.json({ error: "Missing CallSid" }, { status: 400 });
  const status = (form.get("CallStatus") ?? "unknown").toLowerCase();
  const durationRaw = form.get("CallDuration");
  const duration = durationRaw !== null && durationRaw !== "" && Number.isFinite(Number(durationRaw))
    ? Number(durationRaw)
    : undefined;
  const row = await updateCallStatus({
    tenantId,
    callSid,
    status,
    ...(duration !== undefined ? { durationSeconds: duration } : {}),
    ...(TERMINAL.has(status) ? { endedAt: new Date() } : {}),
  });
  if (!row)
    return NextResponse.json(
      { ok: false, reason: "unknown_call" },
      { status: 200 },
    );
  await appendCallEvent({
    tenantId,
    callLogId: row.id,
    type: TERMINAL.has(status) ? "completed" : "status",
    detail:
      TERMINAL.has(status) && duration !== undefined
        ? `Call ${status} (${duration}s)`
        : `Call status: ${status}`,
    metadata: { status, durationSeconds: duration ?? null },
  });
  return NextResponse.json({ ok: true });
}
