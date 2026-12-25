/**
 * Outbound dialing + in-call controls for the call center.
 *
 * Numbers can be served by Twilio (REST API from env credentials) or by a
 * generic SIP trunk. SIP media/signalling lives in an external SIP bridge
 * (FreeSWITCH/Asterisk/Kamailio); this service talks to that bridge over HTTP
 * and keeps the call log, timeline and audit trail in sync. No credentials are
 * ever returned to the caller or written to logs.
 */
import { db } from "@/lib/db";
import { callLog, phoneNumbers, tenants } from "@/lib/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { ServiceError } from "./errors";
import { writeAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/features";
import { normalizeE164 } from "@/lib/telephony/phone";
import {
  placeCall,
  endCall,
  twilioConfigFromEnv,
  TwilioApiError,
} from "@/lib/telephony/twilio";
import {
  placeCallViaSipBridge,
  hangupViaSipBridge,
  controlCallViaSipBridge,
  SipBridgeError,
  type SipBridgeCallAction,
} from "@/lib/telephony/sip-bridge";
import { sipWebhookUrl } from "@/lib/telephony/sip";
import { evaluateDialPolicy } from "@/lib/telephony/policy";
import { decryptSecret } from "@/lib/crypto/secrets";
import {
  recordCall,
  updateCallStatus,
  appendCallEvent,
  getCall,
  getSipTrunkRecord,
} from "./call-center";

export type CallProvider = "twilio" | "sip_trunk";

export type CallAction =
  | "hangup"
  | "hold"
  | "resume"
  | "mute"
  | "unmute"
  | "transfer"
  | "conference"
  | "dtmf";

const TERMINAL_STATUSES = new Set([
  "completed",
  "canceled",
  "cancelled",
  "failed",
  "busy",
  "no-answer",
]);

async function requireCallCenterTenant(tenantId: string) {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("callCenter", tenant.settings)) {
    throw new ServiceError(
      403,
      "Call center is not enabled for this workspace",
    );
  }
  return tenant;
}

function decryptBridgeSecret(stored: string | null): string {
  if (!stored) {
    throw new ServiceError(
      400,
      "This SIP trunk has no bridge token stored. Add one in Call center > SIP trunks.",
    );
  }
  try {
    return decryptSecret(stored);
  } catch {
    throw new ServiceError(
      503,
      "The stored SIP bridge token could not be decrypted with the configured APP_ENCRYPTION_KEY",
    );
  }
}

function decryptSipPassword(stored: string | null): string | null {
  if (!stored) return null;
  try {
    return decryptSecret(stored);
  } catch {
    throw new ServiceError(
      503,
      "The stored SIP password could not be decrypted with the configured APP_ENCRYPTION_KEY",
    );
  }
}

function bridgeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "SIP bridge request failed";
}

/**
 * Enforce per-number outbound rate limits and monthly spend caps.
 * Throws 429 with a clear message and writes an audit row when blocked.
 * Reused by Twilio browser-softphone outbound calls.
 */
export async function assertDialAllowed(params: {
  tenantId: string;
  actorId: string | null;
  actorName: string;
  number: typeof phoneNumbers.$inferSelect;
}) {
  const now = Date.now();
  const hourStart = new Date(now - 60 * 60 * 1000);
  const dayStart = new Date(now - 24 * 60 * 60 * 1000);
  const monthStart = new Date(now);
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const scoped = and(
    eq(callLog.tenantId, params.tenantId),
    eq(callLog.phoneNumberId, params.number.id),
    eq(callLog.direction, "outbound"),
  );
  const [[hour], [day], [month]] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(callLog)
      .where(and(scoped, gte(callLog.createdAt, hourStart))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(callLog)
      .where(and(scoped, gte(callLog.createdAt, dayStart))),
    db
      .select({
        seconds: sql<number>`coalesce(sum(coalesce(${callLog.durationSeconds}, 0)), 0)::int`,
      })
      .from(callLog)
      .where(and(scoped, gte(callLog.createdAt, monthStart))),
  ]);
  const decision = evaluateDialPolicy(
    {
      maxCallsPerHour: params.number.maxCallsPerHour ?? null,
      maxCallsPerDay: params.number.maxCallsPerDay ?? null,
      monthlySpendCapCents: params.number.monthlySpendCapCents ?? null,
      costPerMinuteCents: params.number.costPerMinuteCents ?? 0,
    },
    {
      callsLastHour: Number(hour?.count ?? 0),
      callsLastDay: Number(day?.count ?? 0),
      secondsThisMonth: Number(month?.seconds ?? 0),
    },
  );
  if (!decision.allowed) {
    await writeAudit({
      tenantId: params.tenantId,
      actorId: params.actorId,
      actorName: params.actorName,
      action: "call.blocked",
      entityType: "phone_number",
      entityId: params.number.id,
      details: {
        e164: params.number.e164,
        reason: decision.code,
        current: decision.current,
        limit: decision.limit,
      },
    });
    throw new ServiceError(429, decision.message);
  }
  return decision;
}

export type PlaceOutboundCallParams = {
  tenantId: string;
  actorId: string;
  actorName: string;
  to: string;
  phoneNumberId?: string | null;
  from?: string | null;
  twiml?: string;
};

/**
 * Place an outbound call using the selected saved number's provider.
 * - Twilio numbers use the env-configured Twilio account.
 * - SIP trunk numbers are originated through the trunk's HTTP SIP bridge.
 */
export async function placeOutboundCall(params: PlaceOutboundCallParams) {
  const tenant = await requireCallCenterTenant(params.tenantId);
  const to = normalizeE164(params.to, "NG");
  if (!to)
    throw new ServiceError(
      400,
      "Enter a valid destination phone number, e.g. 08012345678 or +2348012345678",
    );

  let number: typeof phoneNumbers.$inferSelect | null = null;
  if (params.phoneNumberId) {
    const [row] = await db
      .select()
      .from(phoneNumbers)
      .where(
        and(
          eq(phoneNumbers.id, params.phoneNumberId),
          eq(phoneNumbers.tenantId, params.tenantId),
          eq(phoneNumbers.status, "active"),
        ),
      )
      .limit(1);
    if (!row)
      throw new ServiceError(404, "Select an active caller ID number");
    number = row;
  } else if (params.from?.trim()) {
    const normalizedFrom = normalizeE164(params.from, "NG");
    if (!normalizedFrom)
      throw new ServiceError(400, "Enter a valid caller ID number");
    const [row] = await db
      .select()
      .from(phoneNumbers)
      .where(
        and(
          eq(phoneNumbers.tenantId, params.tenantId),
          eq(phoneNumbers.e164, normalizedFrom),
          eq(phoneNumbers.status, "active"),
        ),
      )
      .limit(1);
    if (row) number = row;
    else if (normalizeE164(params.from, "NG")) {
      // Legacy fallback: an unsaved caller ID can still be used with Twilio.
      number = null;
    }
  }

  const from = number?.e164 ?? normalizeE164(params.from ?? "", "NG");
  if (!from) {
    throw new ServiceError(
      400,
      "Select an active caller ID number before dialing",
    );
  }
  const provider: CallProvider =
    number?.provider === "sip_trunk" ? "sip_trunk" : "twilio";

  if (number) {
    await assertDialAllowed({
      tenantId: params.tenantId,
      actorId: params.actorId,
      actorName: params.actorName,
      number,
    });
  }

  if (provider === "sip_trunk") {
    if (!number?.sipTrunkId) {
      throw new ServiceError(
        400,
        "This number is set to SIP trunk but has no trunk assigned",
      );
    }
    const trunk = await getSipTrunkRecord(params.tenantId, number.sipTrunkId);
    if (!trunk || trunk.status !== "active") {
      throw new ServiceError(400, "The SIP trunk for this number is disabled");
    }
    if (!trunk.gatewayUrl) {
      throw new ServiceError(
        400,
        `SIP trunk "${trunk.name}" has no SIP bridge URL, so outbound calls cannot be originated from DeskNaija yet. Add an HTTP SIP bridge in SIP trunks (inbound webhook + routing already work without one).`,
      );
    }
    const gatewaySecret = decryptBridgeSecret(trunk.gatewaySecret);
    const sipPassword = decryptSipPassword(trunk.authPassword);
    const webhookUrl = sipWebhookUrl({
      tenantSlug: tenant.slug,
      trunkId: trunk.id,
    });
    let result: { callId: string; status: string };
    try {
      result = await placeCallViaSipBridge({
        gatewayUrl: trunk.gatewayUrl,
        gatewaySecret,
        trunkId: trunk.id,
        to,
        from,
        callerId: trunk.callerId ?? from,
        sip: {
          server: trunk.sipServer,
          port: trunk.sipPort,
          transport: trunk.transport,
          outboundProxy: trunk.outboundProxy,
          username: trunk.authUsername,
          password: sipPassword,
          codec: trunk.codec,
        },
        webhookUrl,
        metadata: {
          tenantId: params.tenantId,
          placedBy: params.actorId,
          phoneNumberId: number.id,
        },
      });
    } catch (error) {
      if (error instanceof SipBridgeError)
        throw new ServiceError(502, bridgeErrorMessage(error));
      throw error;
    }
    const status = result.status || "queued";
    await recordCall({
      tenantId: params.tenantId,
      callSid: result.callId,
      direction: "outbound",
      fromNumber: from,
      toNumber: to,
      status,
      phoneNumberId: number.id,
      trunkId: trunk.id,
      handledBy: params.actorId,
      metadata: {
        provider: "sip_trunk",
        trunkId: trunk.id,
        trunkName: trunk.name,
        placedBy: params.actorId,
        bridgeStatus: result.status,
      },
    });
    await appendCallEvent({
      tenantId: params.tenantId,
      callSid: result.callId,
      type: "dialed",
      actorId: params.actorId,
      actorName: params.actorName,
      detail: `Outbound call placed via SIP trunk "${trunk.name}"`,
      metadata: { from, to, provider: "sip_trunk" },
    });
    await writeAudit({
      tenantId: params.tenantId,
      actorId: params.actorId,
      actorName: params.actorName,
      action: "call.placed",
      entityType: "call_log",
      entityId: result.callId,
      details: { to, from, callSid: result.callId, provider, trunkId: trunk.id },
    });
    return {
      callSid: result.callId,
      status,
      provider,
      from,
      to,
      trunkId: trunk.id,
    };
  }

  const config = twilioConfigFromEnv();
  if (!config) {
    throw new ServiceError(
      503,
      "Twilio credentials are not configured. Add a SIP trunk and a SIP bridge to place calls without Twilio.",
    );
  }
  let result: { sid: string; status: string };
  try {
    result = await placeCall(config, {
      to,
      from,
      twiml:
        params.twiml ??
        "<Response><Say>Connecting your call.</Say></Response>",
    });
  } catch (error) {
    if (error instanceof TwilioApiError)
      throw new ServiceError(502, error.message);
    throw error;
  }
  await recordCall({
    tenantId: params.tenantId,
    callSid: result.sid,
    direction: "outbound",
    fromNumber: from,
    toNumber: to,
    status: result.status,
    phoneNumberId: number?.id ?? null,
    handledBy: params.actorId,
    metadata: {
      provider: "twilio",
      placedBy: params.actorId,
    },
  });
  await appendCallEvent({
    tenantId: params.tenantId,
    callSid: result.sid,
    type: "dialed",
    actorId: params.actorId,
    actorName: params.actorName,
    detail: "Outbound call placed via Twilio",
    metadata: { from, to, provider: "twilio" },
  });
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.placed",
    entityType: "call_log",
    entityId: result.sid,
    details: { to, from, callSid: result.sid, provider },
  });
  return {
    callSid: result.sid,
    status: result.status,
    provider,
    from,
    to,
  };
}

function actionDetail(
  action: Exclude<CallAction, "hangup">,
  target?: string,
  digits?: string,
): string {
  switch (action) {
    case "hold":
      return "Call held";
    case "resume":
      return "Call resumed";
    case "mute":
      return "Call muted";
    case "unmute":
      return "Call unmuted";
    case "transfer":
      return `Transferred to ${target}`;
    case "conference":
      return `Conference started with ${target}`;
    case "dtmf":
      return `Sent DTMF tones ${digits}`;
  }
}

/**
 * End or control an in-progress call. Hangup works for Twilio and SIP trunk
 * calls; hold/resume/mute/unmute/transfer/conference/dtmf require a SIP trunk
 * with a bridge and are forwarded to the bridge.
 */
export async function performCallAction(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  callSid: string;
  action: CallAction;
  target?: string | null;
  digits?: string | null;
}) {
  await requireCallCenterTenant(params.tenantId);
  const call = await getCall(params.tenantId, params.callSid);
  if (!call) throw new ServiceError(404, "Call not found");
  if (TERMINAL_STATUSES.has(call.status)) {
    throw new ServiceError(409, "This call has already ended");
  }

  if (params.action === "hangup") {
    if (call.trunkId) {
      const trunk = await getSipTrunkRecord(params.tenantId, call.trunkId);
      if (!trunk?.gatewayUrl) {
        throw new ServiceError(
          400,
          "This call's SIP trunk has no bridge configured, so DeskNaija cannot hang it up",
        );
      }
      const gatewaySecret = decryptBridgeSecret(trunk.gatewaySecret);
      const ok = await hangupViaSipBridge({
        gatewayUrl: trunk.gatewayUrl,
        gatewaySecret,
        callId: call.callSid,
      });
      if (!ok) {
        throw new ServiceError(
          502,
          "The SIP bridge did not accept the hangup request",
        );
      }
    } else {
      const config = twilioConfigFromEnv();
      if (!config) {
        throw new ServiceError(
          503,
          "Twilio credentials are not configured, so this call cannot be ended from DeskNaija",
        );
      }
      try {
        await endCall(config, call.callSid);
      } catch (error) {
        if (error instanceof TwilioApiError)
          throw new ServiceError(502, error.message);
        throw error;
      }
    }
    await updateCallStatus({
      tenantId: params.tenantId,
      callSid: call.callSid,
      status: "completed",
      endedAt: new Date(),
    });
    await appendCallEvent({
      tenantId: params.tenantId,
      callSid: call.callSid,
      type: "ended",
      actorId: params.actorId,
      actorName: params.actorName,
      detail: "Call ended by agent",
    });
    await writeAudit({
      tenantId: params.tenantId,
      actorId: params.actorId,
      actorName: params.actorName,
      action: "call.ended",
      entityType: "call_log",
      entityId: call.callSid,
      details: { callSid: call.callSid },
    });
    return {
      ok: true,
      action: "hangup",
      callSid: call.callSid,
      status: "completed",
      row: await getCall(params.tenantId, call.callSid),
    };
  }

  if (!call.trunkId) {
    throw new ServiceError(
      400,
      "Hold, mute, transfer, conference and DTMF controls require a call on a SIP trunk with a bridge",
    );
  }
  const trunk = await getSipTrunkRecord(params.tenantId, call.trunkId);
  if (!trunk?.gatewayUrl) {
    throw new ServiceError(
      400,
      "This call's SIP trunk has no bridge configured for in-call controls",
    );
  }

  let target: string | undefined;
  if (params.action === "transfer" || params.action === "conference") {
    const raw = params.target?.trim() ?? "";
    if (!raw)
      throw new ServiceError(
        400,
        params.action === "transfer"
          ? "Enter a phone number or sip: address to transfer to"
          : "Enter a phone number or sip: address to conference in",
      );
    if (/^sips?:/i.test(raw)) target = raw;
    else {
      const normalized = normalizeE164(raw, "NG");
      if (!normalized)
        throw new ServiceError(
          400,
          "Enter a valid phone number (e.g. 08012345678) or sip: address",
        );
      target = normalized;
    }
  }
  let digits: string | undefined;
  if (params.action === "dtmf") {
    digits = params.digits?.trim() ?? "";
    if (!/^[0-9*#]{1,32}$/.test(digits))
      throw new ServiceError(
        400,
        "DTMF digits must contain 1-32 characters from 0-9, * and #",
      );
  }

  const gatewaySecret = decryptBridgeSecret(trunk.gatewaySecret);
  let result: { ok: true; status: string };
  try {
    result = await controlCallViaSipBridge({
      gatewayUrl: trunk.gatewayUrl,
      gatewaySecret,
      callId: call.callSid,
      action: params.action as SipBridgeCallAction,
      ...(target ? { target } : {}),
      ...(digits ? { digits } : {}),
    });
  } catch (error) {
    if (error instanceof SipBridgeError)
      throw new ServiceError(502, bridgeErrorMessage(error));
    throw error;
  }

  const metadata: Record<string, unknown> = {};
  if (params.action === "hold") metadata.held = true;
  if (params.action === "resume") metadata.held = false;
  if (params.action === "mute") metadata.muted = true;
  if (params.action === "unmute") metadata.muted = false;
  if (params.action === "transfer") metadata.transferTo = target;
  if (params.action === "conference") metadata.conferenceWith = target;
  if (params.action === "dtmf") metadata.lastDtmf = digits;
  await updateCallStatus({
    tenantId: params.tenantId,
    callSid: call.callSid,
    status: call.status,
    metadata,
  });
  const detail = actionDetail(params.action, target, digits);
  await appendCallEvent({
    tenantId: params.tenantId,
    callSid: call.callSid,
    type: `call.${params.action}`,
    actorId: params.actorId,
    actorName: params.actorName,
    detail,
    metadata: {
      ...(target ? { target } : {}),
      ...(digits ? { digits } : {}),
      bridgeStatus: result.status,
    },
  });
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: `call.action.${params.action}`,
    entityType: "call_log",
    entityId: call.callSid,
    details: {
      callSid: call.callSid,
      action: params.action,
      ...(target ? { target } : {}),
    },
  });
  return {
    ok: true,
    action: params.action,
    callSid: call.callSid,
    status: result.status,
    row: await getCall(params.tenantId, call.callSid),
  };
}
