/**
 * Voicemail service: ingest voicemail recordings, serve them through the
 * authenticated proxy, and run speech-to-text transcription.
 */
import { db } from "@/lib/db";
import {
  voicemailMessages,
  callLog,
  sipTrunks,
} from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "./errors";
import { normalizeE164 } from "@/lib/telephony/phone";
import { decryptSecret } from "@/lib/crypto/secrets";
import { twilioConfigFromEnv } from "@/lib/telephony/twilio";
import {
  fetchTwilioRecordingMedia,
  fetchBridgeRecordingMedia,
  readMediaBytes,
  type RecordingMedia,
} from "@/lib/telephony/recording-media";
import {
  resolveTranscriptionConfig,
  transcribeAudio,
  TranscriptionError,
  type TranscriptionConfig,
} from "@/lib/ai/transcription";
import { appendCallEvent } from "./call-center";

type VoicemailRow = typeof voicemailMessages.$inferSelect;

export function serializeVoicemail(
  row: VoicemailRow,
  extra: { callSid?: string | null } = {},
) {
  return {
    id: row.id,
    callLogId: row.callLogId,
    callSid: extra.callSid ?? null,
    phoneNumberId: row.phoneNumberId,
    trunkId: row.trunkId,
    fromNumber: row.fromNumber,
    durationSeconds: row.durationSeconds,
    recordingSid: row.recordingSid,
    hasRecording: Boolean(row.recordingSid),
    transcript: row.transcript,
    transcriptStatus: row.transcriptStatus,
    transcriptProvider: row.transcriptProvider,
    transcriptModel: row.transcriptModel,
    transcriptError: row.transcriptError,
    status: row.status,
    heardAt: row.heardAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findCallRow(tenantId: string, callSid: string) {
  const [call] = await db
    .select()
    .from(callLog)
    .where(and(eq(callLog.tenantId, tenantId), eq(callLog.callSid, callSid)))
    .limit(1);
  return call ?? null;
}

/** Create a voicemail for an existing call (idempotent by recordingSid). */
export async function createVoicemail(params: {
  tenantId: string;
  callSid: string;
  phoneNumberId?: string | null;
  trunkId?: string | null;
  fromNumber?: string | null;
  durationSeconds?: number | null;
  recordingSid?: string | null;
  recordingUrl?: string | null;
  transcript?: string | null;
}) {
  const call = await findCallRow(params.tenantId, params.callSid);
  if (!call) throw new ServiceError(404, "Call not found");
  const recordingSid = params.recordingSid?.trim().slice(0, 128) || null;
  if (recordingSid) {
    const [existing] = await db
      .select()
      .from(voicemailMessages)
      .where(
        and(
          eq(voicemailMessages.tenantId, params.tenantId),
          eq(voicemailMessages.recordingSid, recordingSid),
        ),
      )
      .limit(1);
    if (existing)
      return { row: existing, created: false, callSid: call.callSid };
  }

  const fromNumber =
    params.fromNumber?.trim()
      ? normalizeE164(params.fromNumber.trim(), "NG") ??
        params.fromNumber.trim()
      : (call.fromNumber ?? null);
  const [row] = await db
    .insert(voicemailMessages)
    .values({
      tenantId: params.tenantId,
      callLogId: call.id,
      phoneNumberId: params.phoneNumberId ?? call.phoneNumberId ?? null,
      trunkId: params.trunkId ?? call.trunkId ?? null,
      fromNumber,
      durationSeconds:
        typeof params.durationSeconds === "number" &&
        Number.isFinite(params.durationSeconds)
          ? Math.max(0, Math.round(params.durationSeconds))
          : null,
      recordingSid,
      recordingUrl: params.recordingUrl?.trim().slice(0, 2000) || null,
      transcript: params.transcript?.trim() || null,
      transcriptStatus: params.transcript?.trim() ? "completed" : "pending",
    })
    .returning();
  if (!row) return { row: null, created: false, callSid: call.callSid };

  await db
    .update(callLog)
    .set({
      metadata: {
        ...(call.metadata ?? {}),
        voicemailId: row.id,
        voicemail: true,
      },
      ...(call.disposition ? {} : { disposition: "voicemail" }),
      updatedAt: new Date(),
    })
    .where(eq(callLog.id, call.id));
  await appendCallEvent({
    tenantId: params.tenantId,
    callLogId: call.id,
    type: "voicemail",
    detail: `Voicemail left${
      row.durationSeconds !== null ? ` (${row.durationSeconds}s)` : ""
    }`,
    metadata: { voicemailId: row.id, recordingSid },
  });
  await writeAudit({
    tenantId: params.tenantId,
    action: "call.voicemail.left",
    entityType: "call_log",
    entityId: call.id,
    details: { callSid: call.callSid, voicemailId: row.id },
  });
  return { row, created: true, callSid: call.callSid };
}

export async function listVoicemails(
  tenantId: string,
  options: { status?: string; limit?: number } = {},
) {
  const conditions = [eq(voicemailMessages.tenantId, tenantId)];
  if (
    options.status === "new" ||
    options.status === "read" ||
    options.status === "archived"
  ) {
    conditions.push(eq(voicemailMessages.status, options.status));
  }
  const rows = await db
    .select({ vm: voicemailMessages, callSid: callLog.callSid })
    .from(voicemailMessages)
    .leftJoin(callLog, eq(voicemailMessages.callLogId, callLog.id))
    .where(and(...conditions))
    .orderBy(desc(voicemailMessages.createdAt))
    .limit(Math.min(200, Math.max(1, options.limit ?? 100)));
  return rows.map((r) =>
    serializeVoicemail(r.vm, { callSid: r.callSid ?? null }),
  );
}

export async function getVoicemailRecord(tenantId: string, id: string) {
  const [row] = await db
    .select()
    .from(voicemailMessages)
    .where(
      and(
        eq(voicemailMessages.id, id),
        eq(voicemailMessages.tenantId, tenantId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function getVoicemail(tenantId: string, id: string) {
  const row = await getVoicemailRecord(tenantId, id);
  if (!row) return null;
  const [call] = await db
    .select({ callSid: callLog.callSid })
    .from(callLog)
    .where(eq(callLog.id, row.callLogId))
    .limit(1);
  return serializeVoicemail(row, { callSid: call?.callSid ?? null });
}

export async function updateVoicemail(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  id: string;
  status: "new" | "read" | "archived";
}) {
  const existing = await getVoicemailRecord(params.tenantId, params.id);
  if (!existing) throw new ServiceError(404, "Voicemail not found");
  const now = new Date();
  const [row] = await db
    .update(voicemailMessages)
    .set({
      status: params.status,
      ...(params.status === "read"
        ? { heardAt: existing.heardAt ?? now }
        : {}),
      updatedAt: now,
    })
    .where(
      and(
        eq(voicemailMessages.id, params.id),
        eq(voicemailMessages.tenantId, params.tenantId),
      ),
    )
    .returning();
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action:
      params.status === "read"
        ? "call.voicemail.heard"
        : params.status === "archived"
          ? "call.voicemail.archived"
          : "call.voicemail.updated",
    entityType: "voicemail",
    entityId: row.id,
    details: { status: row.status },
  });
  const call = await db
    .select({ callSid: callLog.callSid })
    .from(callLog)
    .where(eq(callLog.id, row.callLogId))
    .limit(1);
  return serializeVoicemail(row, { callSid: call[0]?.callSid ?? null });
}

type MediaContext = {
  trunk: { gatewayUrl: string; gatewaySecret: string | null } | null;
  callSid: string;
};

async function loadMediaContext(
  tenantId: string,
  row: VoicemailRow,
): Promise<MediaContext> {
  const [call] = await db
    .select()
    .from(callLog)
    .where(eq(callLog.id, row.callLogId))
    .limit(1);
  const trunkId = row.trunkId ?? call?.trunkId ?? null;
  let trunk: MediaContext["trunk"] = null;
  if (trunkId) {
    const [t] = await db
      .select({
        gatewayUrl: sipTrunks.gatewayUrl,
        gatewaySecret: sipTrunks.gatewaySecret,
        tenantId: sipTrunks.tenantId,
      })
      .from(sipTrunks)
      .where(
        and(eq(sipTrunks.id, trunkId), eq(sipTrunks.tenantId, tenantId)),
      )
      .limit(1);
    if (t?.gatewayUrl)
      trunk = { gatewayUrl: t.gatewayUrl, gatewaySecret: t.gatewaySecret };
  }
  return { trunk, callSid: call?.callSid ?? "" };
}

/** Fetch the voicemail recording through the provider/bridge server-side. */
export async function fetchVoicemailMedia(
  tenantId: string,
  row: VoicemailRow,
): Promise<RecordingMedia> {
  if (!row.recordingSid)
    throw new ServiceError(404, "This voicemail has no recording saved");
  const ctx = await loadMediaContext(tenantId, row);
  if (ctx.trunk) {
    if (!ctx.trunk.gatewaySecret)
      throw new ServiceError(
        503,
        "The SIP trunk has no bridge token stored to fetch the voicemail recording",
      );
    let gatewaySecret: string;
    try {
      gatewaySecret = decryptSecret(ctx.trunk.gatewaySecret);
    } catch {
      throw new ServiceError(
        503,
        "The stored SIP bridge token could not be decrypted with the configured APP_ENCRYPTION_KEY",
      );
    }
    return fetchBridgeRecordingMedia({
      gatewayUrl: ctx.trunk.gatewayUrl,
      gatewaySecret,
      recordingSid: row.recordingSid,
      callId: ctx.callSid,
    });
  }
  const config = twilioConfigFromEnv();
  if (!config)
    throw new ServiceError(
      503,
      "Twilio credentials are not configured, so the voicemail recording cannot be fetched",
    );
  return fetchTwilioRecordingMedia(config, row.recordingSid);
}

/**
 * Transcribe a voicemail with the configured speech-to-text provider.
 * Marks the row `unavailable` when no provider is configured, or `failed`
 * when media fetch/transcription fails. Never throws for provider errors.
 */
export async function transcribeVoicemail(params: {
  tenantId: string;
  id: string;
  actorId?: string | null;
  actorName?: string | null;
  config?: TranscriptionConfig | null;
}) {
  const row = await getVoicemailRecord(params.tenantId, params.id);
  if (!row) throw new ServiceError(404, "Voicemail not found");
  const config =
    params.config === undefined ? resolveTranscriptionConfig() : params.config;

  const mark = async (patch: {
    transcriptStatus: "completed" | "unavailable" | "failed";
    transcript?: string | null;
    transcriptProvider?: string | null;
    transcriptModel?: string | null;
    transcriptError?: string | null;
  }) => {
    const [updated] = await db
      .update(voicemailMessages)
      .set({ ...patch, updatedAt: new Date() })
      .where(
        and(
          eq(voicemailMessages.id, row.id),
          eq(voicemailMessages.tenantId, params.tenantId),
        ),
      )
      .returning();
    return updated;
  };

  if (!config) {
    const updated = await mark({
      transcriptStatus: "unavailable",
      transcriptError:
        "Speech-to-text is not configured. Set TRANSCRIPTION_API_KEY and TRANSCRIPTION_MODEL, or TRANSCRIPTION_PROVIDER=mock for testing.",
    });
    return { row: updated, transcribed: false };
  }
  if (!row.recordingSid) {
    const updated = await mark({
      transcriptStatus: "failed",
      transcriptError: "This voicemail has no recording to transcribe",
    });
    return { row: updated, transcribed: false };
  }

  try {
    const media = await fetchVoicemailMedia(params.tenantId, row);
    const { bytes, contentType } = await readMediaBytes(media);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const audio = new Blob([buffer], {
      type: contentType.startsWith("audio/") ? contentType : "audio/mpeg",
    });
    const result = await transcribeAudio(config, {
      audio,
      filename: `voicemail-${row.id}.mp3`,
    });
    const updated = await mark({
      transcriptStatus: "completed",
      transcript: result.text,
      transcriptProvider: result.provider,
      transcriptModel: result.model,
      transcriptError: null,
    });
    await appendCallEvent({
      tenantId: params.tenantId,
      callLogId: row.callLogId,
      type: "voicemail.transcribed",
      actorId: params.actorId ?? null,
      actorName: params.actorName ?? "Transcription",
      detail: `Voicemail transcribed (${result.provider}/${result.model})`,
      metadata: { voicemailId: row.id, provider: result.provider },
    });
    await writeAudit({
      tenantId: params.tenantId,
      actorId: params.actorId ?? undefined,
      actorName: params.actorName ?? "Transcription",
      action: "call.voicemail.transcribed",
      entityType: "voicemail",
      entityId: row.id,
      details: { provider: result.provider, model: result.model },
    });
    return { row: updated, transcribed: true };
  } catch (e) {
    const message =
      e instanceof TranscriptionError || e instanceof ServiceError || e instanceof Error
        ? e.message
        : "Transcription failed";
    const updated = await mark({
      transcriptStatus: "failed",
      transcriptError: message.slice(0, 500),
    });
    await writeAudit({
      tenantId: params.tenantId,
      actorId: params.actorId ?? undefined,
      actorName: params.actorName ?? "Transcription",
      action: "call.voicemail.transcription_failed",
      entityType: "voicemail",
      entityId: row.id,
      details: { reason: message.slice(0, 200) },
    });
    return { row: updated, transcribed: false };
  }
}
