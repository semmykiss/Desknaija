import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { callLog, callRecordings, sipTrunks } from "@/lib/db/schema";
import { guardPermission } from "@/lib/authz/http";
import { decryptSecret } from "@/lib/crypto/secrets";
import { twilioConfigFromEnv } from "@/lib/telephony/twilio";
import {
  fetchBridgeRecordingMedia,
  fetchTwilioRecordingMedia,
  recordingResponseHeaders,
  RecordingMediaError,
} from "@/lib/telephony/recording-media";
import { ServiceError } from "@/lib/services/errors";

type Params = { params: Promise<{ sid: string }> };
type MediaTrunk = { gatewayUrl: string; gatewaySecret: string | null };

/**
 * Stream a consented call recording through the authenticated API.
 * Twilio recordings use server-side Basic auth; SIP recordings are fetched
 * from the trunk's bridge with its bearer token. Provider URLs/credentials
 * never reach the browser.
 */
export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  const { sid } = await params;
  try {
    const [row] = await db
      .select({
        recording: callRecordings,
        callSid: callLog.callSid,
        trunkId: sipTrunks.id,
        gatewayUrl: sipTrunks.gatewayUrl,
        gatewaySecret: sipTrunks.gatewaySecret,
      })
      .from(callRecordings)
      .innerJoin(
        callLog,
        and(
          eq(callLog.id, callRecordings.callLogId),
          eq(callLog.tenantId, guard.actor.tenantId),
        ),
      )
      .leftJoin(
        sipTrunks,
        and(
          eq(sipTrunks.id, callLog.trunkId),
          eq(sipTrunks.tenantId, guard.actor.tenantId),
        ),
      )
      .where(
        and(
          eq(callRecordings.tenantId, guard.actor.tenantId),
          eq(callRecordings.recordingSid, sid),
        ),
      )
      .limit(1);
    if (!row)
      return NextResponse.json(
        { error: "Recording not found" },
        { status: 404 },
      );
    if (row.recording.status !== "available")
      return NextResponse.json(
        { error: "This recording has been released" },
        { status: 410 },
      );

    let media;
    if (row.trunkId && row.gatewayUrl) {
      const trunk: MediaTrunk = {
        gatewayUrl: row.gatewayUrl,
        gatewaySecret: row.gatewaySecret,
      };
      if (!trunk.gatewaySecret)
        throw new ServiceError(
          503,
          "The SIP trunk has no bridge token stored to fetch the recording",
        );
      let gatewaySecret: string;
      try {
        gatewaySecret = decryptSecret(trunk.gatewaySecret);
      } catch {
        throw new ServiceError(
          503,
          "The stored SIP bridge token could not be decrypted with the configured APP_ENCRYPTION_KEY",
        );
      }
      media = await fetchBridgeRecordingMedia({
        gatewayUrl: trunk.gatewayUrl,
        gatewaySecret,
        recordingSid: row.recording.recordingSid,
        callId: row.callSid,
      });
    } else {
      const config = twilioConfigFromEnv();
      if (!config)
        throw new ServiceError(
          503,
          "Twilio credentials are not configured, so the recording cannot be fetched",
        );
      media = await fetchTwilioRecordingMedia(
        config,
        row.recording.recordingSid,
      );
    }
    return new NextResponse(media.body, {
      status: 200,
      headers: recordingResponseHeaders(
        media,
        `recording-${row.recording.recordingSid}.mp3`,
      ),
    });
  } catch (e) {
    if (e instanceof ServiceError)
      return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof RecordingMediaError)
      return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("Recording media error", e);
    return NextResponse.json(
      { error: "Could not load recording audio" },
      { status: 502 },
    );
  }
}
