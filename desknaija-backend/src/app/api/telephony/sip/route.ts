import { NextResponse } from "next/server";
import { resolveTenantId } from "@/lib/tenants";
import {
  getSipTrunkRecord,
  resolveNumberForWebhook,
  recordCall,
  updateCallStatus,
  appendCallEvent,
  recordConsent,
  attachRecording,
  getCall,
  getIvrMenuRecord,
  createTicketFromCall,
} from "@/lib/services/call-center";
import { verifySipWebhookSignature } from "@/lib/telephony/sip";
import { normalizeE164 } from "@/lib/telephony/phone";
import { resolveIvrRoute } from "@/lib/telephony/ivr";
import { db } from "@/lib/db";
import { callLog } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { ServiceError } from "@/lib/services/errors";
import { createVoicemail, transcribeVoicemail } from "@/lib/services/call-voicemail";

export const dynamic = "force-dynamic";

type SipPayload = {
  event?: unknown;
  type?: unknown;
  callId?: unknown;
  callSid?: unknown;
  id?: unknown;
  direction?: unknown;
  from?: unknown;
  to?: unknown;
  status?: unknown;
  duration?: unknown;
  durationSeconds?: unknown;
  duration_seconds?: unknown;
  digit?: unknown;
  digits?: unknown;
  consent?: unknown;
  recordingSid?: unknown;
  recordingId?: unknown;
  recording_id?: unknown;
  recordingUrl?: unknown;
  recordingDuration?: unknown;
  metadata?: unknown;
};

function text(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number") return String(value);
  return null;
}

function normalizePhone(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  return normalizeE164(raw, "NG") ?? raw;
}

function normalizeEvent(value: unknown): string {
  return (text(value) ?? "").toLowerCase().replace(/^call[._-]/, "");
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

function menuPayload(row: {
  id: string;
  name: string;
  greeting: string;
  routes: unknown;
  fallback: unknown;
}) {
  return {
    id: row.id,
    name: row.name,
    greeting: row.greeting,
    routes: row.routes ?? {},
    fallback: row.fallback ?? { type: "hangup" },
  };
}

/**
 * Generic SIP trunk inbound webhook.
 *
 * The SIP bridge / PBX signs the raw request body with the trunk's webhook
 * secret: `x-desknaija-signature: sha256=<hex hmac-sha256(secret, body)>`.
 * URL: `/api/telephony/sip?tenant=<slug>&trunk=<trunkId>`.
 *
 * Supported `event` values (the `call.` prefix is optional):
 *   inbound   - create/update an inbound call and return its IVR greeting
 *   answered  - mark the call in progress
 *   status    - update call status
 *   dtmf      - resolve a keypress against the IVR and return the action
 *   completed - mark the call completed with duration
 *   consent   - record the caller's explicit recording consent
 *   recording - attach a recording (refused unless consent was captured)
 *   voicemail - save a voicemail recording and trigger transcription
 *
 * Responses are JSON. DTMF responses carry `{ action, ... }` where action is
 * `gather` (with `menu`), `forward` (with `target`), `ticket` (with ticket ids),
 * `voicemail` (prompt + record instructions), `client` (ring browser
 * softphones) or `hangup` (with `message`), so the bridge can execute the next
 * leg.
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const slug = url.searchParams.get("tenant") ?? "";
  const trunkId = url.searchParams.get("trunk") ?? "";
  if (!slug || !trunkId)
    return NextResponse.json(
      { error: "Missing tenant or trunk parameter" },
      { status: 400 },
    );
  const tenantId = await resolveTenantId(slug);
  if (!tenantId)
    return NextResponse.json({ error: "Unknown workspace" }, { status: 404 });
  const trunk = await getSipTrunkRecord(tenantId, trunkId);
  if (!trunk)
    return NextResponse.json({ error: "SIP trunk not found" }, { status: 404 });
  if (trunk.status !== "active")
    return NextResponse.json({ error: "SIP trunk is disabled" }, { status: 403 });

  const raw = await req.text();
  const signature =
    req.headers.get("x-desknaija-signature") ??
    req.headers.get("x-sip-signature");
  if (
    !trunk.webhookSecret ||
    !verifySipWebhookSignature({
      secret: trunk.webhookSecret,
      body: raw,
      signature,
    })
  ) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  }

  let payload: SipPayload;
  try {
    payload = JSON.parse(raw) as SipPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const event = normalizeEvent(payload.event ?? payload.type);
  const callSid = text(payload.callId ?? payload.callSid ?? payload.id);
  if (!callSid)
    return NextResponse.json({ error: "Missing callId" }, { status: 400 });
  if (callSid.length > 64)
    return NextResponse.json(
      { error: "callId must be 64 characters or fewer" },
      { status: 400 },
    );
  const metadata =
    payload.metadata &&
    typeof payload.metadata === "object" &&
    !Array.isArray(payload.metadata)
      ? (payload.metadata as Record<string, unknown>)
      : {};

  try {
    switch (event) {
      case "inbound":
      case "incoming": {
        const fromNumber = normalizePhone(payload.from);
        const toNumber = normalizePhone(payload.to);
        const direction =
          text(payload.direction) === "outbound" ? "outbound" : "inbound";
        const number =
          direction === "inbound"
            ? await resolveNumberForWebhook(tenantId, toNumber)
            : null;
        const { row, created } = await recordCall({
          tenantId,
          callSid,
          direction,
          fromNumber,
          toNumber,
          status: "ringing",
          phoneNumberId: number?.id ?? null,
          trunkId: trunk.id,
          ivrMenuId: number?.ivrMenuId ?? null,
          metadata: {
            ...metadata,
            provider: "sip_trunk",
            trunkId: trunk.id,
            trunkName: trunk.name,
          },
        });
        if (created) {
          await appendCallEvent({
            tenantId,
            callLogId: row.id,
            type: direction === "inbound" ? "inbound" : "outbound",
            detail:
              direction === "inbound"
                ? `Inbound call via SIP trunk "${trunk.name}"`
                : `Outbound call via SIP trunk "${trunk.name}"`,
            metadata: { from: fromNumber, to: toNumber },
          });
        }
        const menu = row.ivrMenuId
          ? await getIvrMenuRecord(tenantId, row.ivrMenuId)
          : null;
        const activeMenu = menu && menu.status === "active" ? menu : null;
        return NextResponse.json({
          ok: true,
          callSid,
          created,
          action: activeMenu ? "gather" : "answer",
          ivrMenuId: activeMenu?.id ?? null,
          greeting: activeMenu?.greeting ?? null,
          menu: activeMenu ? menuPayload(activeMenu) : null,
          message: activeMenu
            ? null
            : "Welcome. Our agents will be with you shortly.",
        });
      }

      case "answered": {
        const row = await updateCallStatus({
          tenantId,
          callSid,
          status: "in-progress",
          metadata: { answeredAt: new Date().toISOString() },
        });
        if (!row)
          return NextResponse.json({ ok: false, reason: "unknown_call" });
        await appendCallEvent({
          tenantId,
          callLogId: row.id,
          type: "answered",
          detail: "Call answered",
        });
        return NextResponse.json({ ok: true, callSid, status: "in-progress" });
      }

      case "status": {
        const status = (text(payload.status) ?? "in-progress").toLowerCase();
        const row = await updateCallStatus({ tenantId, callSid, status });
        if (!row)
          return NextResponse.json({ ok: false, reason: "unknown_call" });
        await appendCallEvent({
          tenantId,
          callLogId: row.id,
          type: "status",
          detail: `Call status: ${status}`,
        });
        return NextResponse.json({ ok: true, callSid, status });
      }

      case "completed":
      case "complete":
      case "ended":
      case "hangup": {
        const duration = numberOrNull(
          payload.duration ??
            payload.durationSeconds ??
            payload.duration_seconds,
        );
        const endedAt = new Date();
        let row = await updateCallStatus({
          tenantId,
          callSid,
          status: "completed",
          durationSeconds: duration ?? undefined,
          endedAt,
        });
        if (!row) {
          const created = await recordCall({
            tenantId,
            callSid,
            direction:
              text(payload.direction) === "outbound" ? "outbound" : "inbound",
            fromNumber: normalizePhone(payload.from),
            toNumber: normalizePhone(payload.to),
            status: "completed",
            trunkId: trunk.id,
            metadata: {
              ...metadata,
              provider: "sip_trunk",
              trunkId: trunk.id,
              trunkName: trunk.name,
            },
          });
          row = await updateCallStatus({
            tenantId,
            callSid,
            status: "completed",
            durationSeconds: duration ?? undefined,
            endedAt,
          });
          if (created.created) {
            await appendCallEvent({
              tenantId,
              callLogId: created.row.id,
              type: "inbound",
              detail: `Call received via SIP trunk "${trunk.name}"`,
            });
          }
        }
        if (!row)
          return NextResponse.json({ ok: false, reason: "unknown_call" });
        await appendCallEvent({
          tenantId,
          callLogId: row.id,
          type: "completed",
          detail:
            duration !== null
              ? `Call ended (${duration}s)`
              : "Call ended",
          metadata: { durationSeconds: duration },
        });
        return NextResponse.json({
          ok: true,
          callSid,
          status: "completed",
          durationSeconds: duration,
        });
      }

      case "consent": {
        const consent = payload.consent === true || payload.consent === "true";
        let row;
        try {
          row = await recordConsent({ tenantId, callSid, consent });
        } catch (e) {
          if (e instanceof ServiceError && e.status === 404)
            return NextResponse.json({ ok: false, reason: "unknown_call" });
          throw e;
        }
        await appendCallEvent({
          tenantId,
          callLogId: row.id,
          type: "consent",
          detail: consent
            ? "Caller consented to recording"
            : "Caller declined recording",
        });
        return NextResponse.json({ ok: true, callSid, consent });
      }

      case "recording":
      case "recorded": {
        if (payload.consent !== undefined) {
          const consent =
            payload.consent === true || payload.consent === "true";
          try {
            await recordConsent({ tenantId, callSid, consent });
          } catch (e) {
            if (e instanceof ServiceError && e.status === 404)
              return NextResponse.json({ ok: false, reason: "unknown_call" });
            throw e;
          }
        }
        const recordingSid = text(
          payload.recordingSid ?? payload.recordingId ?? payload.recording_id,
        );
        if (!recordingSid)
          return NextResponse.json(
            { error: "Missing recordingSid" },
            { status: 400 },
          );
        try {
          const saved = await attachRecording({
            tenantId,
            callSid,
            recordingSid,
            storageRef: text(payload.recordingUrl),
            durationSeconds: numberOrNull(
              payload.recordingDuration ?? payload.duration,
            ),
          });
          if (!saved)
            return NextResponse.json({ ok: true, duplicate: true });
          await appendCallEvent({
            tenantId,
            callSid,
            type: "recording",
            detail: "Consented recording saved",
            metadata: { recordingSid },
          });
          return NextResponse.json({
            ok: true,
            callSid,
            recordingSid: saved.recordingSid,
          });
        } catch (e) {
          if (e instanceof ServiceError)
            return NextResponse.json({ ok: false, reason: e.message });
          throw e;
        }
      }

      case "voicemail": {
        const recordingSid = text(
          payload.recordingSid ?? payload.recordingId ?? payload.recording_id,
        );
        if (!recordingSid)
          return NextResponse.json(
            { error: "Missing recordingSid" },
            { status: 400 },
          );
        const call = await getCall(tenantId, callSid);
        if (!call)
          return NextResponse.json({ ok: false, reason: "unknown_call" });
        try {
          const result = await createVoicemail({
            tenantId,
            callSid,
            trunkId: trunk.id,
            phoneNumberId: call.phoneNumberId,
            fromNumber:
              normalizePhone(payload.from) ?? call.fromNumber ?? null,
            durationSeconds: numberOrNull(
              payload.recordingDuration ??
                payload.durationSeconds ??
                payload.duration,
            ),
            recordingSid,
            recordingUrl: text(payload.recordingUrl),
          });
          if (!result.row)
            return NextResponse.json({ ok: false, reason: "unknown_call" });
          if (result.created) {
            const id = result.row.id;
            void transcribeVoicemail({ tenantId, id }).catch((e) => {
              console.error("Voicemail transcription error", e);
            });
          }
          return NextResponse.json({
            ok: true,
            callSid,
            voicemailId: result.row.id,
            duplicate: !result.created,
            transcriptStatus: result.row.transcriptStatus,
          });
        } catch (e) {
          if (e instanceof ServiceError)
            return NextResponse.json(
              { ok: false, reason: e.message },
              { status: e.status },
            );
          throw e;
        }
      }

      case "dtmf":
      case "digit":
      case "digits": {
        const digits = text(payload.digits ?? payload.digit) ?? "";
        if (!/^[0-9*#]{1,16}$/.test(digits))
          return NextResponse.json(
            { error: "Missing or invalid DTMF digits" },
            { status: 400 },
          );
        const call = await getCall(tenantId, callSid);
        if (!call)
          return NextResponse.json(
            { ok: false, reason: "unknown_call" },
            { status: 404 },
          );
        if (!call.ivrMenuId) {
          await appendCallEvent({
            tenantId,
            callSid,
            type: "dtmf",
            detail: `Caller pressed ${digits} (no IVR menu)`,
          });
          return NextResponse.json({
            ok: true,
            callSid,
            action: "hangup",
            message: "Goodbye.",
          });
        }
        const menu = await getIvrMenuRecord(tenantId, call.ivrMenuId);
        if (!menu || menu.status !== "active") {
          await appendCallEvent({
            tenantId,
            callSid,
            type: "dtmf",
            detail: `Caller pressed ${digits} (menu unavailable)`,
          });
          return NextResponse.json({
            ok: true,
            callSid,
            action: "hangup",
            message: "Our menu is temporarily unavailable. Goodbye.",
          });
        }
        const decision = resolveIvrRoute(
          {
            id: menu.id,
            greeting: menu.greeting,
            routes: menu.routes,
            fallback: menu.fallback,
            status: menu.status,
          },
          digits,
        );
        const newPath = [...(call.ivrPath ?? []), decision.matchedKey ?? "fallback"];
        await db
          .update(callLog)
          .set({
            ivrPath: newPath,
            metadata: { ...(call.metadata ?? {}), lastDigits: digits },
            updatedAt: new Date(),
          })
          .where(eq(callLog.id, call.id));
        await appendCallEvent({
          tenantId,
          callSid,
          type: "dtmf",
          detail: `Caller pressed ${digits}`,
          metadata: {
            matchedKey: decision.matchedKey,
            routeType: decision.route.type,
            usedFallback: decision.usedFallback,
          },
        });

        const route = decision.route;
        if (route.type === "hangup") {
          return NextResponse.json({
            ok: true,
            callSid,
            action: "hangup",
            ivrPath: newPath,
            message: "Goodbye.",
          });
        }
        if (route.type === "forward") {
          return NextResponse.json({
            ok: true,
            callSid,
            action: "forward",
            target: route.target,
            callerId: trunk.callerId,
            ivrPath: newPath,
            message: route.label ?? "Connecting your call.",
          });
        }
        if (route.type === "voicemail") {
          await db
            .update(callLog)
            .set({
              metadata: { ...(call.metadata ?? {}), voicemail: true },
              updatedAt: new Date(),
            })
            .where(eq(callLog.id, call.id));
          return NextResponse.json({
            ok: true,
            callSid,
            action: "voicemail",
            ivrPath: newPath,
            maxLengthSeconds: 120,
            message:
              route.label ??
              "Please leave a message after the tone. Hang up when you are finished.",
          });
        }
        if (route.type === "client") {
          return NextResponse.json({
            ok: true,
            callSid,
            action: "client",
            ivrPath: newPath,
            message: route.label ?? "Connecting you to an available agent.",
          });
        }
        if (route.type === "menu" && route.target) {
          const nextMenu = await getIvrMenuRecord(tenantId, route.target);
          if (nextMenu && nextMenu.status === "active") {
            await db
              .update(callLog)
              .set({ ivrMenuId: nextMenu.id, updatedAt: new Date() })
              .where(eq(callLog.id, call.id));
            return NextResponse.json({
              ok: true,
              callSid,
              action: "gather",
              ivrPath: newPath,
              ivrMenuId: nextMenu.id,
              greeting: nextMenu.greeting,
              menu: menuPayload(nextMenu),
            });
          }
          return NextResponse.json({
            ok: true,
            callSid,
            action: "hangup",
            ivrPath: newPath,
            message: "That option is unavailable. Goodbye.",
          });
        }
        if (route.type === "ticket" || route.type === "department") {
          let ticketId = call.ticketId;
          let ticketNumber: number | null = null;
          if (!ticketId) {
            try {
              const ticket = await createTicketFromCall({
                tenantId,
                callSid,
                actorId: null,
                actorName: "IVR",
                subject: `IVR call from ${call.fromNumber ?? "unknown"}`,
                body: `Call routed via IVR (${route.type}). Selected option ${decision.matchedKey ?? "fallback"}.`,
                departmentId:
                  route.type === "department" ? (route.target ?? null) : null,
              });
              ticketId = ticket.id;
              ticketNumber = ticket.number;
            } catch (e) {
              if (e instanceof ServiceError && e.status === 409) {
                const refreshed = await getCall(tenantId, callSid);
                ticketId = refreshed?.ticketId ?? null;
              } else {
                throw e;
              }
            }
          }
          return NextResponse.json({
            ok: true,
            callSid,
            action: "ticket",
            ticketId,
            ticketNumber,
            ivrPath: newPath,
            message:
              route.label ??
              "Your request has been logged. An agent will contact you.",
          });
        }
        return NextResponse.json({
          ok: true,
          callSid,
          action: "hangup",
          ivrPath: newPath,
          message: "Goodbye.",
        });
      }

      default:
        return NextResponse.json(
          {
            error: `Unsupported event "${event || "(missing)"}"`,
            supported: [
              "inbound",
              "answered",
              "status",
              "dtmf",
              "completed",
              "consent",
              "recording",
              "voicemail",
            ],
          },
          { status: 400 },
        );
    }
  } catch (e) {
    if (e instanceof ServiceError)
      return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("SIP webhook error", e);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
