import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { phoneNumbers } from "@/lib/db/schema";
import { verifyTwilioRequest, dialTwiML, messageTwiML } from "@/lib/telephony/webhook";
import { normalizeE164 } from "@/lib/telephony/phone";
import { assertDialAllowed } from "@/lib/services/call-dialer";
import { recordCall, appendCallEvent } from "@/lib/services/call-center";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "@/lib/services/errors";

export const dynamic = "force-dynamic";

function xml(body: string) {
  return new NextResponse(body, {
    status: 200,
    headers: { "content-type": "application/xml" },
  });
}

/**
 * Twilio Voice SDK (browser softphone) TwiML endpoint.
 *
 * Configure this URL as the Voice URL of the Twilio TwiML App
 * (`/api/telephony/softphone?tenant=<slug>`). The browser calls
 * `device.connect({ params: { To, phoneNumberId } })`; Twilio signs the request
 * and we enforce the selected number's dial policy before bridging the call.
 */
export async function POST(req: Request) {
  const tenantId = await verifyTwilioRequest(req);
  if (!tenantId) return xml(messageTwiML("This call could not be authorized."));

  const raw = await req.text();
  const form = new URLSearchParams(raw);
  const callSid = form.get("CallSid") ?? "";
  const rawTo = form.get("To") ?? form.get("to") ?? "";
  const phoneNumberId = form.get("phoneNumberId") ?? "";
  const clientIdentity = form.get("From") ?? "browser-softphone";
  if (!callSid || !rawTo || !phoneNumberId) {
    return xml(messageTwiML("The softphone call is missing its destination."));
  }
  const to = normalizeE164(rawTo, "NG");
  if (!to) return xml(messageTwiML("That destination number is not valid."));

  const [number] = await db
    .select()
    .from(phoneNumbers)
    .where(
      and(
        eq(phoneNumbers.id, phoneNumberId),
        eq(phoneNumbers.tenantId, tenantId),
        eq(phoneNumbers.status, "active"),
      ),
    )
    .limit(1);
  if (!number || number.provider !== "twilio") {
    return xml(messageTwiML("Select an active Twilio caller ID for browser calling."));
  }

  try {
    await assertDialAllowed({
      tenantId,
      actorId: null,
      actorName: `Browser softphone (${clientIdentity})`.slice(0, 200),
      number,
    });
  } catch (e) {
    if (e instanceof ServiceError) {
      return xml(
        messageTwiML(
          e.status === 429
            ? "This caller ID has reached its dialing limit or spend cap."
            : "This call could not be placed right now.",
        ),
      );
    }
    throw e;
  }

  await recordCall({
    tenantId,
    callSid,
    direction: "outbound",
    fromNumber: number.e164,
    toNumber: to,
    status: "in-progress",
    phoneNumberId: number.id,
    metadata: {
      provider: "twilio",
      softphone: true,
      clientIdentity,
    },
  });
  await appendCallEvent({
    tenantId,
    callSid,
    type: "dialed",
    actorName: "Browser softphone",
    detail: "Outbound call placed from browser softphone via Twilio",
    metadata: { from: number.e164, to, provider: "twilio" },
  });
  await writeAudit({
    tenantId,
    actorName: "Browser softphone",
    action: "call.placed",
    entityType: "call_log",
    entityId: callSid,
    details: { to, from: number.e164, callSid, provider: "twilio", softphone: true },
  });
  return xml(dialTwiML(to, { callerId: number.e164 }));
}
