import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { placeCall, twilioConfigFromEnv, TwilioApiError } from "@/lib/telephony/twilio";
import { recordCall } from "@/lib/services/call-center";
import { writeAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

const bodySchema = z.object({
  to: z.string().min(7).max(30),
  from: z.string().min(7).max(30),
  twiml: z.string().max(4000).optional(),
});

/** Place an outbound call through Twilio and log it. No SDK, server-only credentials. */
export async function POST(req: Request) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, guard.actor.tenantId)).limit(1);
  if (!tenant || !isFeatureEnabled("callCenter", tenant.settings)) {
    return NextResponse.json({ error: "Call center is not enabled for this workspace" }, { status: 403 });
  }
  const config = twilioConfigFromEnv();
  if (!config) return NextResponse.json({ error: "Twilio credentials are not configured" }, { status: 503 });

  const body = await readJson(req);
  if (!body) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });

  try {
    const result = await placeCall(config, {
      to: parsed.data.to, from: parsed.data.from,
      twiml: parsed.data.twiml ?? "<Response><Say>Connecting your call.</Say></Response>",
    });
    const numberMatch = await import("@/lib/services/call-center").then((m) =>
      m.resolveNumberForWebhook(guard.actor.tenantId, parsed.data.from)
    );
    await recordCall({
      tenantId: guard.actor.tenantId, callSid: result.sid, direction: "outbound",
      fromNumber: parsed.data.from, toNumber: parsed.data.to, status: result.status,
      phoneNumberId: numberMatch?.id ?? null, metadata: { placedBy: guard.actor.userId },
    });
    await writeAudit({
      tenantId: guard.actor.tenantId, actorId: guard.actor.userId, actorName: guard.actor.name,
      action: "call.placed", entityType: "call_log", entityId: result.sid,
      details: { to: parsed.data.to, from: parsed.data.from, callSid: result.sid },
    });
    return NextResponse.json({ callSid: result.sid, status: result.status }, { status: 201 });
  } catch (e) {
    if (e instanceof TwilioApiError) return NextResponse.json({ error: e.message }, { status: 502 });
    return errorResponse(e);
  }
}
