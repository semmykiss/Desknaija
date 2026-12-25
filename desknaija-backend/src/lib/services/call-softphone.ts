/**
 * Browser WebRTC softphone sessions.
 *
 * - Twilio numbers: returns a short-lived Twilio Voice SDK access token. All
 *   agents in the workspace share one client identity so inbound calls routed
 *   to browser ring every online agent.
 * - Generic SIP trunks: asks the trunk's HTTP SIP bridge for temporary
 *   SIP-over-WebSocket credentials (`POST {gatewayUrl}/webrtc/session`), which
 *   the browser uses with SIP.js. Credentials are never persisted.
 */
import { db } from "@/lib/db";
import { phoneNumbers, tenants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { ServiceError } from "./errors";
import { writeAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/features";
import { twilioConfigFromEnv } from "@/lib/telephony/twilio";
import {
  createTwilioAccessToken,
  twilioClientIdentity,
  twilioSoftphoneConfigFromEnv,
} from "@/lib/telephony/twilio-token";
import {
  createSipBridgeWebRtcSession,
  SipBridgeError,
} from "@/lib/telephony/sip-bridge";
import { sipWebhookUrl } from "@/lib/telephony/sip";
import { decryptSecret } from "@/lib/crypto/secrets";
import { getSipTrunkRecord } from "./call-center";

export async function createSoftphoneSession(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  phoneNumberId: string;
}) {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, params.tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("callCenter", tenant.settings)) {
    throw new ServiceError(
      403,
      "Call center is not enabled for this workspace",
    );
  }
  const [number] = await db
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
  if (!number)
    throw new ServiceError(404, "Select an active caller ID number");

  if (number.provider === "sip_trunk") {
    if (!number.sipTrunkId)
      throw new ServiceError(
        400,
        "This number is set to SIP trunk but has no trunk assigned",
      );
    const trunk = await getSipTrunkRecord(params.tenantId, number.sipTrunkId);
    if (!trunk || trunk.status !== "active")
      throw new ServiceError(400, "The SIP trunk for this number is disabled");
    if (!trunk.gatewayUrl)
      throw new ServiceError(
        400,
        `SIP trunk "${trunk.name}" has no SIP bridge URL. Add an HTTP SIP bridge that exposes WebRTC sessions to use the browser softphone.`,
      );
    if (!trunk.gatewaySecret)
      throw new ServiceError(
        400,
        "The SIP trunk has no bridge token stored. Add one in Call center > SIP trunks.",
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
    const identity = `agent-${params.actorId.slice(0, 8)}-${tenant.slug}`
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "-")
      .slice(0, 64);
    let session;
    try {
      session = await createSipBridgeWebRtcSession({
        gatewayUrl: trunk.gatewayUrl,
        gatewaySecret,
        trunkId: trunk.id,
        userId: params.actorId,
        numberE164: number.e164,
        callerId: trunk.callerId ?? number.e164,
        identity,
        webhookUrl: sipWebhookUrl({
          tenantSlug: tenant.slug,
          trunkId: trunk.id,
        }),
      });
    } catch (error) {
      if (error instanceof SipBridgeError)
        throw new ServiceError(
          error.status >= 400 && error.status < 600 ? error.status : 502,
          error.message,
        );
      throw error;
    }
    await writeAudit({
      tenantId: params.tenantId,
      actorId: params.actorId,
      actorName: params.actorName,
      action: "call.softphone.session",
      entityType: "phone_number",
      entityId: number.id,
      details: { provider: "sip_trunk", trunkId: trunk.id, identity },
    });
    return {
      provider: "sip_trunk" as const,
      transport: "sipjs" as const,
      callerId: number.e164,
      canDial: true,
      canReceive: true,
      identity,
      wsUrl: session.wsUrl,
      sipUri: session.sipUri,
      username: session.username,
      password: session.password,
      displayName: session.displayName ?? params.actorName,
      iceServers: session.iceServers,
      expiresAt: session.expiresAt,
      configurationHint: null as string | null,
    };
  }

  const base = twilioConfigFromEnv();
  const config = twilioSoftphoneConfigFromEnv(process.env, base);
  if (!config) {
    throw new ServiceError(
      503,
      "Twilio credentials are not configured, so the browser softphone cannot register with Twilio. Add a SIP trunk and bridge to use SIP WebRTC instead.",
    );
  }
  const identity = twilioClientIdentity(config.identityPrefix, tenant.slug);
  const access = createTwilioAccessToken({
    accountSid: config.accountSid,
    authToken: config.authToken,
    identity,
    ttlSeconds: 3600,
    twimlAppSid: config.twimlAppSid,
  });
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.softphone.session",
    entityType: "phone_number",
    entityId: number.id,
    details: { provider: "twilio", identity },
  });
  return {
    provider: "twilio" as const,
    transport: "twilio-voice" as const,
    token: access.token,
    callerId: number.e164,
    canDial: Boolean(config.twimlAppSid),
    canReceive: true,
    identity,
    expiresAt: new Date(access.expiresAt).toISOString(),
    iceServers: [] as { urls: string | string[] }[],
    configurationHint: config.twimlAppSid
      ? null
      : "Browser calling can receive calls, but outbound dialing needs TWILIO_TWIML_APP_SID plus a TwiML App pointing to /api/telephony/softphone?tenant=" +
        tenant.slug,
  };
}
