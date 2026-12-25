/**
 * Call center service - tenant-scoped, audited, soft-disable only.
 * Numbers, SIP trunks, IVR menus, call logs, recordings and call timelines are
 * unified with tickets and chat.
 */
import { db } from "@/lib/db";
import {
  phoneNumbers,
  ivrMenus,
  callLog,
  callRecordings,
  callEvents,
  voicemailMessages,
  sipTrunks,
  customers,
  tickets,
  messages,
  users,
  departments,
} from "@/lib/db/schema";
import { eq, and, desc, sql } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "./errors";
import { validateIvrMenu } from "@/lib/telephony/ivr";
import { getDefaultTicketStatusKey } from "./ticket-statuses";
import type { IvrRoute } from "@/lib/telephony/ivr";
import { normalizeE164 } from "@/lib/telephony/phone";
import { parseNumberDialPolicy } from "@/lib/telephony/policy";
import {
  validateSipTrunk,
  newSipWebhookSecret,
  type SipTrunkInput,
  type SipTransport,
} from "@/lib/telephony/sip";
import {
  encryptSecret,
  decryptSecret,
  encryptionConfigured,
} from "@/lib/crypto/secrets";
import { probeSipEndpoint, testSipBridge } from "@/lib/telephony/sip-bridge";

type TrunkRow = typeof sipTrunks.$inferSelect;
type CallRow = typeof callLog.$inferSelect;
type EventRow = typeof callEvents.$inferSelect;
type RecordingRow = typeof callRecordings.$inferSelect;

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

function serializeNumber(row: typeof phoneNumbers.$inferSelect) {
  return {
    id: row.id,
    e164: row.e164,
    friendlyName: row.friendlyName,
    twilioSid: row.twilioSid,
    provider: row.provider,
    sipTrunkId: row.sipTrunkId,
    maxCallsPerHour: row.maxCallsPerHour,
    maxCallsPerDay: row.maxCallsPerDay,
    monthlySpendCapCents: row.monthlySpendCapCents,
    costPerMinuteCents: row.costPerMinuteCents,
    status: row.status,
    ivrMenuId: row.ivrMenuId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeMenu(row: typeof ivrMenus.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    greeting: row.greeting,
    routes: row.routes ?? {},
    fallback: row.fallback ?? { type: "hangup" },
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeCall(row: CallRow) {
  return {
    id: row.id,
    callSid: row.callSid,
    direction: row.direction,
    fromNumber: row.fromNumber,
    toNumber: row.toNumber,
    status: row.status,
    durationSeconds: row.durationSeconds,
    recordingConsent: row.recordingConsent,
    consentAt: row.consentAt?.toISOString() ?? null,
    ticketId: row.ticketId,
    conversationId: row.conversationId,
    customerId: row.customerId,
    phoneNumberId: row.phoneNumberId,
    trunkId: row.trunkId,
    ivrMenuId: row.ivrMenuId,
    handledBy: row.handledBy,
    disposition: row.disposition,
    notes: row.notes,
    ivrPath: row.ivrPath ?? [],
    metadata: row.metadata ?? {},
    endedAt: row.endedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeEvent(row: EventRow) {
  return {
    id: row.id,
    callLogId: row.callLogId,
    type: row.type,
    actorId: row.actorId,
    actorName: row.actorName,
    detail: row.detail,
    metadata: row.metadata ?? {},
    createdAt: row.createdAt.toISOString(),
  };
}

function serializeRecording(row: RecordingRow) {
  return {
    id: row.id,
    recordingSid: row.recordingSid,
    storageRef: row.status === "available" ? row.storageRef : null,
    durationSeconds: row.durationSeconds,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

function serializeTrunk(
  row: TrunkRow,
  options: { revealWebhookSecret?: boolean } = {},
) {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    country: row.country,
    sipServer: row.sipServer,
    sipPort: row.sipPort,
    transport: row.transport,
    outboundProxy: row.outboundProxy,
    authUsername: row.authUsername,
    hasAuthPassword: Boolean(row.authPassword),
    callerId: row.callerId,
    didNumbers: row.didNumbers ?? [],
    codec: row.codec,
    gatewayUrl: row.gatewayUrl,
    hasGatewaySecret: Boolean(row.gatewaySecret),
    hasWebhookSecret: Boolean(row.webhookSecret),
    webhookSecret: options.revealWebhookSecret ? row.webhookSecret : null,
    status: row.status,
    settings: row.settings ?? {},
    lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
    lastTestOk: row.lastTestOk,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(
    error instanceof Error &&
      /duplicate key|unique constraint|unique/i.test(error.message),
  );
}

// ---------------------------------------------------------------------------
// SIP trunks (generic SIP trunk, Nigeria-first)
// ---------------------------------------------------------------------------

export async function listSipTrunks(
  tenantId: string,
  options: { includeSecrets?: boolean } = {},
) {
  const rows = await db
    .select()
    .from(sipTrunks)
    .where(eq(sipTrunks.tenantId, tenantId))
    .orderBy(desc(sipTrunks.createdAt));
  return rows.map((row) =>
    serializeTrunk(row, { revealWebhookSecret: options.includeSecrets }),
  );
}

/** Raw row for server-side routing/webhook verification. Never return directly. */
export async function getSipTrunkRecord(tenantId: string, id: string) {
  const [row] = await db
    .select()
    .from(sipTrunks)
    .where(and(eq(sipTrunks.id, id), eq(sipTrunks.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

export async function createSipTrunk(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  input: SipTrunkInput;
}) {
  const validation = validateSipTrunk(params.input);
  if (!validation.ok) throw new ServiceError(400, validation.error);
  const value = validation.value;

  const plainAuthPassword = params.input.authPassword?.trim() || null;
  const plainGatewaySecret = params.input.gatewaySecret?.trim() || null;
  if (value.gatewayUrl && !plainGatewaySecret) {
    throw new ServiceError(
      400,
      "A bridge token is required when a SIP bridge URL is set",
    );
  }
  if (
    (plainAuthPassword || plainGatewaySecret) &&
    !encryptionConfigured()
  ) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so SIP trunk credentials cannot be stored safely",
    );
  }

  let row: TrunkRow;
  try {
    [row] = await db
      .insert(sipTrunks)
      .values({
        tenantId: params.tenantId,
        name: value.name,
        provider: "generic_sip",
        country: value.country,
        sipServer: value.sipServer,
        sipPort: value.sipPort,
        transport: value.transport,
        outboundProxy: value.outboundProxy,
        authUsername: value.authUsername,
        authPassword: plainAuthPassword
          ? encryptSecret(plainAuthPassword)
          : null,
        callerId: value.callerId,
        didNumbers: value.didNumbers,
        codec: value.codec,
        gatewayUrl: value.gatewayUrl,
        gatewaySecret: plainGatewaySecret
          ? encryptSecret(plainGatewaySecret)
          : null,
        webhookSecret: newSipWebhookSecret(),
        status: "active",
        createdBy: params.actorId,
      })
      .returning();
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ServiceError(409, "A SIP trunk with that name already exists");
    throw error;
  }

  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.trunk.created",
    entityType: "sip_trunk",
    entityId: row.id,
    details: {
      name: row.name,
      sipServer: row.sipServer,
      country: row.country,
      hasBridge: Boolean(row.gatewayUrl),
    },
  });
  return serializeTrunk(row, { revealWebhookSecret: true });
}

export type UpdateSipTrunkPatch = Partial<SipTrunkInput> & {
  status?: "active" | "disabled";
  clearAuthPassword?: boolean;
  clearGatewaySecret?: boolean;
};

export async function updateSipTrunk(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  id: string;
  patch: UpdateSipTrunkPatch;
}) {
  const existing = await getSipTrunkRecord(params.tenantId, params.id);
  if (!existing) throw new ServiceError(404, "SIP trunk not found");
  const patch = params.patch;

  const mergedInput: SipTrunkInput = {
    name: patch.name ?? existing.name,
    country: patch.country ?? existing.country,
    sipServer: patch.sipServer ?? existing.sipServer,
    sipPort: patch.sipPort ?? existing.sipPort,
    transport: (patch.transport ?? existing.transport) as SipTransport,
    outboundProxy:
      patch.outboundProxy !== undefined
        ? patch.outboundProxy
        : existing.outboundProxy,
    authUsername:
      patch.authUsername !== undefined
        ? patch.authUsername
        : existing.authUsername,
    callerId: patch.callerId !== undefined ? patch.callerId : existing.callerId,
    didNumbers: patch.didNumbers ?? existing.didNumbers ?? [],
    codec: patch.codec ?? existing.codec,
    gatewayUrl:
      patch.gatewayUrl !== undefined ? patch.gatewayUrl : existing.gatewayUrl,
  };
  const validation = validateSipTrunk(mergedInput);
  if (!validation.ok) throw new ServiceError(400, validation.error);
  const value = validation.value;

  let authPassword = existing.authPassword;
  if (patch.clearAuthPassword) authPassword = null;
  else if (patch.authPassword?.trim()) {
    if (!encryptionConfigured())
      throw new ServiceError(
        503,
        "APP_ENCRYPTION_KEY is not configured, so SIP trunk credentials cannot be stored safely",
      );
    authPassword = encryptSecret(patch.authPassword.trim());
  }

  let gatewaySecret = existing.gatewaySecret;
  if (
    patch.clearGatewaySecret ||
    (patch.gatewayUrl !== undefined && !value.gatewayUrl)
  ) {
    gatewaySecret = null;
  } else if (patch.gatewaySecret?.trim()) {
    if (!encryptionConfigured())
      throw new ServiceError(
        503,
        "APP_ENCRYPTION_KEY is not configured, so SIP trunk credentials cannot be stored safely",
      );
    gatewaySecret = encryptSecret(patch.gatewaySecret.trim());
  }
  if (value.gatewayUrl && !gatewaySecret) {
    throw new ServiceError(
      400,
      "A bridge token is required when a SIP bridge URL is set",
    );
  }

  const connectionChanged =
    existing.sipServer !== value.sipServer ||
    existing.sipPort !== value.sipPort ||
    existing.transport !== value.transport ||
    existing.outboundProxy !== value.outboundProxy ||
    existing.gatewayUrl !== value.gatewayUrl ||
    existing.gatewaySecret !== gatewaySecret;

  let row: TrunkRow;
  try {
    [row] = await db
      .update(sipTrunks)
      .set({
        name: value.name,
        country: value.country,
        sipServer: value.sipServer,
        sipPort: value.sipPort,
        transport: value.transport,
        outboundProxy: value.outboundProxy,
        authUsername: value.authUsername,
        authPassword,
        callerId: value.callerId,
        didNumbers: value.didNumbers,
        codec: value.codec,
        gatewayUrl: value.gatewayUrl,
        gatewaySecret,
        status: patch.status ?? existing.status,
        ...(connectionChanged
          ? { lastTestedAt: null, lastTestOk: null, lastError: null }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(sipTrunks.id, params.id),
          eq(sipTrunks.tenantId, params.tenantId),
        ),
      )
      .returning();
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ServiceError(409, "A SIP trunk with that name already exists");
    throw error;
  }
  if (!row) throw new ServiceError(404, "SIP trunk not found");

  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action:
      patch.status === "disabled"
        ? "call.trunk.disabled"
        : "call.trunk.updated",
    entityType: "sip_trunk",
    entityId: row.id,
    details: { name: row.name, status: row.status },
  });
  return serializeTrunk(row, { revealWebhookSecret: true });
}

export async function rotateSipTrunkWebhookSecret(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  id: string;
}) {
  const [row] = await db
    .update(sipTrunks)
    .set({ webhookSecret: newSipWebhookSecret(), updatedAt: new Date() })
    .where(
      and(
        eq(sipTrunks.id, params.id),
        eq(sipTrunks.tenantId, params.tenantId),
      ),
    )
    .returning();
  if (!row) throw new ServiceError(404, "SIP trunk not found");
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.trunk.webhook_secret_rotated",
    entityType: "sip_trunk",
    entityId: row.id,
    details: { name: row.name },
  });
  return serializeTrunk(row, { revealWebhookSecret: true });
}

/**
 * Probe the SIP signalling endpoint and (when configured) the HTTP SIP bridge.
 * Records the outcome on the trunk without ever exposing stored credentials.
 */
export async function testSipTrunk(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  id: string;
}) {
  const row = await getSipTrunkRecord(params.tenantId, params.id);
  if (!row) throw new ServiceError(404, "SIP trunk not found");

  const sip = await probeSipEndpoint({
    host: row.sipServer,
    port: row.sipPort,
    transport: row.transport,
  });

  let bridge: { ok: boolean; message: string; latencyMs: number } | null = null;
  if (row.gatewayUrl) {
    let plainSecret = "";
    try {
      plainSecret = row.gatewaySecret ? decryptSecret(row.gatewaySecret) : "";
    } catch {
      bridge = {
        ok: false,
        message:
          "Stored bridge token could not be decrypted - re-enter it to test the bridge",
        latencyMs: 0,
      };
    }
    if (!bridge) {
      if (!plainSecret) {
        bridge = {
          ok: false,
          message: "No bridge token is stored for this trunk",
          latencyMs: 0,
        };
      } else {
        bridge = await testSipBridge({
          gatewayUrl: row.gatewayUrl,
          gatewaySecret: plainSecret,
        });
      }
    }
  }

  const ok = sip.ok && (!row.gatewayUrl || Boolean(bridge?.ok));
  const failures = [sip, bridge].filter((c) => c && !c.ok);
  const message = ok
    ? [
        sip.message,
        bridge ? bridge.message : "No SIP bridge configured (inbound webhook only)",
      ].join(" ")
    : failures.map((c) => c!.message).join(" ");

  const [updated] = await db
    .update(sipTrunks)
    .set({
      lastTestedAt: new Date(),
      lastTestOk: ok,
      lastError: ok ? null : message,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(sipTrunks.id, row.id),
        eq(sipTrunks.tenantId, params.tenantId),
      ),
    )
    .returning();

  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.trunk.tested",
    entityType: "sip_trunk",
    entityId: row.id,
    details: {
      ok,
      sipOk: sip.ok,
      bridgeOk: bridge ? bridge.ok : null,
    },
  });

  return {
    ok,
    message,
    latencyMs: sip.latencyMs + (bridge?.latencyMs ?? 0),
    checks: { sip, bridge },
    row: updated
      ? serializeTrunk(updated, { revealWebhookSecret: true })
      : serializeTrunk(row, { revealWebhookSecret: true }),
  };
}

// ---------------------------------------------------------------------------
// Phone numbers
// ---------------------------------------------------------------------------

async function requireActiveTrunk(tenantId: string, trunkId: string) {
  const [trunk] = await db
    .select()
    .from(sipTrunks)
    .where(
      and(eq(sipTrunks.id, trunkId), eq(sipTrunks.tenantId, tenantId)),
    )
    .limit(1);
  if (!trunk) throw new ServiceError(400, "Select a valid SIP trunk");
  if (trunk.status !== "active")
    throw new ServiceError(400, "The selected SIP trunk is disabled");
  return trunk;
}

async function requireIvrMenu(tenantId: string, menuId: string) {
  const [menu] = await db
    .select({ id: ivrMenus.id })
    .from(ivrMenus)
    .where(and(eq(ivrMenus.id, menuId), eq(ivrMenus.tenantId, tenantId)))
    .limit(1);
  if (!menu) throw new ServiceError(400, "Select a valid IVR menu");
}

export async function listPhoneNumbers(tenantId: string) {
  const rows = await db
    .select()
    .from(phoneNumbers)
    .where(eq(phoneNumbers.tenantId, tenantId))
    .orderBy(desc(phoneNumbers.createdAt));
  return rows.map(serializeNumber);
}

export async function createPhoneNumber(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  e164: string;
  friendlyName?: string | null;
  twilioSid?: string | null;
  provider?: "twilio" | "sip_trunk";
  sipTrunkId?: string | null;
  ivrMenuId?: string | null;
  maxCallsPerHour?: unknown;
  maxCallsPerDay?: unknown;
  monthlySpendCapCents?: unknown;
  costPerMinuteCents?: unknown;
}) {
  const e164 = normalizeE164(params.e164, "NG");
  if (!e164)
    throw new ServiceError(
      400,
      "Enter a valid phone number (e.g. +2348012345678 or 08012345678)",
    );
  const parsedPolicy = parseNumberDialPolicy({
    maxCallsPerHour: params.maxCallsPerHour,
    maxCallsPerDay: params.maxCallsPerDay,
    monthlySpendCapCents: params.monthlySpendCapCents,
    costPerMinuteCents: params.costPerMinuteCents,
  });
  if (!parsedPolicy.ok) throw new ServiceError(400, parsedPolicy.error);
  const policy = parsedPolicy.value;
  const provider = params.provider ?? "twilio";
  let sipTrunkId: string | null = null;
  if (provider === "sip_trunk") {
    if (!params.sipTrunkId)
      throw new ServiceError(400, "Select a SIP trunk for this number");
    await requireActiveTrunk(params.tenantId, params.sipTrunkId);
    sipTrunkId = params.sipTrunkId;
  }
  if (params.ivrMenuId)
    await requireIvrMenu(params.tenantId, params.ivrMenuId);

  let row: typeof phoneNumbers.$inferSelect;
  try {
    [row] = await db
      .insert(phoneNumbers)
      .values({
        tenantId: params.tenantId,
        e164,
        friendlyName: params.friendlyName?.trim() || null,
        twilioSid:
          provider === "twilio" ? params.twilioSid?.trim() || null : null,
        provider,
        sipTrunkId,
        ivrMenuId: params.ivrMenuId || null,
        maxCallsPerHour: policy.maxCallsPerHour ?? null,
        maxCallsPerDay: policy.maxCallsPerDay ?? null,
        monthlySpendCapCents: policy.monthlySpendCapCents ?? null,
        costPerMinuteCents: policy.costPerMinuteCents ?? 0,
        createdBy: params.actorId,
      })
      .returning();
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ServiceError(409, "That phone number already exists");
    throw error;
  }
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.number.created",
    entityType: "phone_number",
    entityId: row.id,
    details: { e164: row.e164, provider: row.provider },
  });
  return serializeNumber(row);
}

export async function updatePhoneNumber(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  id: string;
  patch: {
    e164?: string;
    friendlyName?: string | null;
    ivrMenuId?: string | null;
    status?: string;
    provider?: "twilio" | "sip_trunk";
    sipTrunkId?: string | null;
    twilioSid?: string | null;
    maxCallsPerHour?: unknown;
    maxCallsPerDay?: unknown;
    monthlySpendCapCents?: unknown;
    costPerMinuteCents?: unknown;
  };
}) {
  const [existing] = await db
    .select()
    .from(phoneNumbers)
    .where(
      and(
        eq(phoneNumbers.id, params.id),
        eq(phoneNumbers.tenantId, params.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Phone number not found");

  const patch = params.patch;
  const parsedPolicy = parseNumberDialPolicy({
    maxCallsPerHour: patch.maxCallsPerHour,
    maxCallsPerDay: patch.maxCallsPerDay,
    monthlySpendCapCents: patch.monthlySpendCapCents,
    costPerMinuteCents: patch.costPerMinuteCents,
  });
  if (!parsedPolicy.ok) throw new ServiceError(400, parsedPolicy.error);
  const provider = patch.provider ?? existing.provider;
  let sipTrunkId = existing.sipTrunkId;
  if (provider === "sip_trunk") {
    sipTrunkId =
      patch.sipTrunkId !== undefined ? patch.sipTrunkId : existing.sipTrunkId;
    if (!sipTrunkId)
      throw new ServiceError(400, "Select a SIP trunk for this number");
    if (sipTrunkId !== existing.sipTrunkId || provider !== existing.provider)
      await requireActiveTrunk(params.tenantId, sipTrunkId);
  } else {
    sipTrunkId = null;
  }
  if (patch.ivrMenuId)
    await requireIvrMenu(params.tenantId, patch.ivrMenuId);
  let e164 = existing.e164;
  if (patch.e164 !== undefined) {
    const normalized = normalizeE164(patch.e164, "NG");
    if (!normalized)
      throw new ServiceError(
        400,
        "Enter a valid phone number (e.g. +2348012345678 or 08012345678)",
      );
    e164 = normalized;
  }

  let row: typeof phoneNumbers.$inferSelect;
  try {
    [row] = await db
      .update(phoneNumbers)
      .set({
        e164,
        provider,
        sipTrunkId,
        ...(patch.friendlyName !== undefined
          ? { friendlyName: patch.friendlyName?.trim() || null }
          : {}),
        ...(patch.ivrMenuId !== undefined
          ? { ivrMenuId: patch.ivrMenuId || null }
          : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.twilioSid !== undefined
          ? { twilioSid: patch.twilioSid?.trim() || null }
          : {}),
        ...parsedPolicy.value,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(phoneNumbers.id, params.id),
          eq(phoneNumbers.tenantId, params.tenantId),
        ),
      )
      .returning();
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ServiceError(409, "That phone number already exists");
    throw error;
  }
  if (!row) throw new ServiceError(404, "Phone number not found");
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action:
      patch.status === "disabled"
        ? "call.number.disabled"
        : "call.number.updated",
    entityType: "phone_number",
    entityId: row.id,
    details: { e164: row.e164, provider: row.provider },
  });
  return serializeNumber(row);
}

// ---------------------------------------------------------------------------
// IVR menus
// ---------------------------------------------------------------------------

function normalizeIvrRoute(route: IvrRoute): IvrRoute {
  const label = route.label?.trim();
  const base: IvrRoute = {
    type: route.type,
    ...(label ? { label } : {}),
  };
  if (route.type === "department" || route.type === "menu") {
    return { ...base, target: route.target?.trim() };
  }
  if (route.type === "forward") {
    const raw = route.target?.trim() ?? "";
    const target = /^sips?:/i.test(raw)
      ? raw
      : normalizeE164(raw, "NG") ?? raw;
    return { ...base, target };
  }
  if (route.type === "voicemail" || route.type === "client") return base;
  return base;
}

function normalizeIvrMenu(
  routes: Record<string, IvrRoute>,
  fallback: IvrRoute,
) {
  const normalizedRoutes: Record<string, IvrRoute> = {};
  for (const [key, route] of Object.entries(routes)) {
    normalizedRoutes[key] = normalizeIvrRoute(route);
  }
  return { routes: normalizedRoutes, fallback: normalizeIvrRoute(fallback) };
}

async function assertIvrTargets(
  tenantId: string,
  routes: Record<string, IvrRoute>,
  fallback: IvrRoute,
) {
  for (const route of [...Object.values(routes), fallback]) {
    if (route.type === "department" && route.target) {
      const [dept] = await db
        .select({ id: departments.id })
        .from(departments)
        .where(
          and(
            eq(departments.id, route.target),
            eq(departments.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!dept)
        throw new ServiceError(400, "A department route points to an unknown department");
    }
    if (route.type === "menu" && route.target) {
      const [menu] = await db
        .select({ id: ivrMenus.id })
        .from(ivrMenus)
        .where(
          and(eq(ivrMenus.id, route.target), eq(ivrMenus.tenantId, tenantId)),
        )
        .limit(1);
      if (!menu)
        throw new ServiceError(400, "A menu route points to an unknown IVR menu");
    }
  }
}

export async function listIvrMenus(tenantId: string) {
  const rows = await db
    .select()
    .from(ivrMenus)
    .where(eq(ivrMenus.tenantId, tenantId))
    .orderBy(desc(ivrMenus.createdAt));
  return rows.map(serializeMenu);
}

/** Raw IVR menu row for webhook routing. */
export async function getIvrMenuRecord(tenantId: string, id: string) {
  const [row] = await db
    .select()
    .from(ivrMenus)
    .where(and(eq(ivrMenus.id, id), eq(ivrMenus.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

export async function createIvrMenu(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  name: string;
  greeting: string;
  routes: Record<string, IvrRoute>;
  fallback: IvrRoute;
}) {
  const normalized = normalizeIvrMenu(params.routes, params.fallback);
  const error = validateIvrMenu(normalized.routes, normalized.fallback);
  if (error) throw new ServiceError(400, error);
  await assertIvrTargets(
    params.tenantId,
    normalized.routes,
    normalized.fallback,
  );
  const [row] = await db
    .insert(ivrMenus)
    .values({
      tenantId: params.tenantId,
      name: params.name.trim(),
      greeting: params.greeting.trim(),
      routes: normalized.routes,
      fallback: normalized.fallback,
      createdBy: params.actorId,
    })
    .returning();
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.ivr.created",
    entityType: "ivr_menu",
    entityId: row.id,
    details: { name: row.name },
  });
  return serializeMenu(row);
}

export async function updateIvrMenu(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  id: string;
  patch: {
    name?: string;
    greeting?: string;
    routes?: Record<string, IvrRoute>;
    fallback?: IvrRoute;
    status?: string;
  };
}) {
  const [existing] = await db
    .select()
    .from(ivrMenus)
    .where(
      and(eq(ivrMenus.id, params.id), eq(ivrMenus.tenantId, params.tenantId)),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "IVR menu not found");
  const nextRoutesInput =
    params.patch.routes ?? (existing.routes as Record<string, IvrRoute>);
  const nextFallbackInput =
    params.patch.fallback ?? (existing.fallback as IvrRoute);
  const normalized = normalizeIvrMenu(nextRoutesInput, nextFallbackInput);
  const error = validateIvrMenu(normalized.routes, normalized.fallback);
  if (error) throw new ServiceError(400, error);
  await assertIvrTargets(
    params.tenantId,
    normalized.routes,
    normalized.fallback,
  );
  const [row] = await db
    .update(ivrMenus)
    .set({
      name: params.patch.name?.trim() ?? existing.name,
      greeting: params.patch.greeting?.trim() ?? existing.greeting,
      routes: normalized.routes,
      fallback: normalized.fallback,
      status: params.patch.status ?? existing.status,
      updatedAt: new Date(),
    })
    .where(eq(ivrMenus.id, params.id))
    .returning();
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action:
      params.patch.status === "disabled"
        ? "call.ivr.disabled"
        : "call.ivr.updated",
    entityType: "ivr_menu",
    entityId: row.id,
    details: { name: row.name },
  });
  return serializeMenu(row);
}

// ---------------------------------------------------------------------------
// Call logs (webhook ingestion, idempotent by callSid)
// ---------------------------------------------------------------------------

/** Resolve a phone number by tenant + E.164 (or default active number). */
export async function resolveNumberForWebhook(
  tenantId: string,
  to: string | null,
) {
  if (to) {
    const [row] = await db
      .select()
      .from(phoneNumbers)
      .where(
        and(
          eq(phoneNumbers.tenantId, tenantId),
          eq(phoneNumbers.e164, to),
          eq(phoneNumbers.status, "active"),
        ),
      )
      .limit(1);
    return row ?? null;
  }
  const [row] = await db
    .select()
    .from(phoneNumbers)
    .where(
      and(
        eq(phoneNumbers.tenantId, tenantId),
        eq(phoneNumbers.status, "active"),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Upsert a call log. Idempotent by (tenant, callSid) - safe for Twilio and SIP
 * bridge retries. Later events may fill in links and metadata that were not
 * known on the first event.
 */
export async function recordCall(params: {
  tenantId: string;
  callSid: string;
  direction: "inbound" | "outbound";
  fromNumber?: string | null;
  toNumber?: string | null;
  status?: string;
  phoneNumberId?: string | null;
  trunkId?: string | null;
  handledBy?: string | null;
  ivrMenuId?: string | null;
  metadata?: Record<string, unknown>;
}) {
  const [existing] = await db
    .select()
    .from(callLog)
    .where(
      and(
        eq(callLog.tenantId, params.tenantId),
        eq(callLog.callSid, params.callSid),
      ),
    )
    .limit(1);
  if (existing) {
    const [row] = await db
      .update(callLog)
      .set({
        status: params.status ?? existing.status,
        ...(params.phoneNumberId && !existing.phoneNumberId
          ? { phoneNumberId: params.phoneNumberId }
          : {}),
        ...(params.trunkId && !existing.trunkId
          ? { trunkId: params.trunkId }
          : {}),
        ...(params.handledBy && !existing.handledBy
          ? { handledBy: params.handledBy }
          : {}),
        ...(params.ivrMenuId && !existing.ivrMenuId
          ? { ivrMenuId: params.ivrMenuId }
          : {}),
        metadata: {
          ...(existing.metadata ?? {}),
          ...(params.metadata ?? {}),
        },
        updatedAt: new Date(),
      })
      .where(eq(callLog.id, existing.id))
      .returning();
    return { row, created: false };
  }
  const [row] = await db
    .insert(callLog)
    .values({
      tenantId: params.tenantId,
      callSid: params.callSid,
      direction: params.direction,
      fromNumber: params.fromNumber ?? null,
      toNumber: params.toNumber ?? null,
      status: params.status ?? "queued",
      phoneNumberId: params.phoneNumberId ?? null,
      trunkId: params.trunkId ?? null,
      handledBy: params.handledBy ?? null,
      ivrMenuId: params.ivrMenuId ?? null,
      metadata: params.metadata ?? {},
    })
    .returning();
  return { row, created: true };
}

/** Update call status/duration/end time from provider webhooks or actions. */
export async function updateCallStatus(params: {
  tenantId: string;
  callSid: string;
  status: string;
  durationSeconds?: number | null;
  endedAt?: Date | null;
  metadata?: Record<string, unknown>;
}) {
  const [existing] = await db
    .select()
    .from(callLog)
    .where(
      and(
        eq(callLog.tenantId, params.tenantId),
        eq(callLog.callSid, params.callSid),
      ),
    )
    .limit(1);
  if (!existing) return null;
  const [row] = await db
    .update(callLog)
    .set({
      status: params.status,
      ...(params.durationSeconds !== undefined
        ? { durationSeconds: params.durationSeconds }
        : {}),
      ...(params.endedAt !== undefined ? { endedAt: params.endedAt } : {}),
      ...(params.metadata
        ? { metadata: { ...(existing.metadata ?? {}), ...params.metadata } }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(callLog.id, existing.id))
    .returning();
  return row;
}

/** Append a timeline event to a call. Returns null when the call is unknown. */
export async function appendCallEvent(params: {
  tenantId: string;
  callLogId?: string;
  callSid?: string;
  type: string;
  actorId?: string | null;
  actorName?: string | null;
  detail?: string | null;
  metadata?: Record<string, unknown>;
}) {
  let callLogId = params.callLogId ?? null;
  if (!callLogId && params.callSid) {
    const [call] = await db
      .select({ id: callLog.id })
      .from(callLog)
      .where(
        and(
          eq(callLog.tenantId, params.tenantId),
          eq(callLog.callSid, params.callSid),
        ),
      )
      .limit(1);
    callLogId = call?.id ?? null;
  }
  if (!callLogId) return null;
  const [row] = await db
    .insert(callEvents)
    .values({
      tenantId: params.tenantId,
      callLogId,
      type: params.type,
      actorId: params.actorId ?? null,
      actorName: params.actorName ?? null,
      detail: params.detail ?? null,
      metadata: params.metadata ?? {},
    })
    .returning();
  return serializeEvent(row);
}

/** Record explicit consent to recording (consent-first, audited). */
export async function recordConsent(params: {
  tenantId: string;
  callSid: string;
  consent: boolean;
}) {
  const [row] = await db
    .update(callLog)
    .set({
      recordingConsent: params.consent,
      consentAt: params.consent ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(callLog.tenantId, params.tenantId),
        eq(callLog.callSid, params.callSid),
      ),
    )
    .returning();
  if (!row) throw new ServiceError(404, "Call not found");
  await writeAudit({
    tenantId: params.tenantId,
    action: params.consent ? "call.consent.given" : "call.consent.declined",
    entityType: "call_log",
    entityId: row.id,
    details: { callSid: row.callSid },
  });
  return serializeCall(row);
}

/** Attach a recording only when consent exists - otherwise refuse. */
export async function attachRecording(params: {
  tenantId: string;
  callSid: string;
  recordingSid: string;
  storageRef?: string | null;
  durationSeconds?: number | null;
}) {
  const [call] = await db
    .select()
    .from(callLog)
    .where(
      and(
        eq(callLog.tenantId, params.tenantId),
        eq(callLog.callSid, params.callSid),
      ),
    )
    .limit(1);
  if (!call) throw new ServiceError(404, "Call not found");
  if (!call.recordingConsent) {
    throw new ServiceError(403, "Recording refused: caller has not consented");
  }
  const [row] = await db
    .insert(callRecordings)
    .values({
      tenantId: params.tenantId,
      callLogId: call.id,
      recordingSid: params.recordingSid,
      storageRef: params.storageRef ?? null,
      durationSeconds: params.durationSeconds ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) return null; // duplicate webhook
  await writeAudit({
    tenantId: params.tenantId,
    action: "call.recording.saved",
    entityType: "call_recording",
    entityId: row.id,
    details: { callSid: params.callSid, recordingSid: params.recordingSid },
  });
  return { id: row.id, recordingSid: row.recordingSid, status: row.status };
}

/** Soft-release a recording (status = deleted); row + audit history remain. */
export async function releaseRecording(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  recordingSid: string;
}) {
  const [row] = await db
    .update(callRecordings)
    .set({ status: "deleted", storageRef: null })
    .where(
      and(
        eq(callRecordings.tenantId, params.tenantId),
        eq(callRecordings.recordingSid, params.recordingSid),
      ),
    )
    .returning();
  if (!row) throw new ServiceError(404, "Recording not found");
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.recording.released",
    entityType: "call_recording",
    entityId: row.id,
    details: { recordingSid: row.recordingSid },
  });
  return { id: row.id, status: row.status };
}

// ---------------------------------------------------------------------------
// Call timeline / notes / dispositions
// ---------------------------------------------------------------------------

export async function updateCall(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  callSid: string;
  patch: {
    disposition?: string | null;
    notes?: string | null;
    handledBy?: string | null;
  };
}) {
  const [existing] = await db
    .select()
    .from(callLog)
    .where(
      and(
        eq(callLog.tenantId, params.tenantId),
        eq(callLog.callSid, params.callSid),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Call not found");
  const patch = params.patch;
  if (patch.handledBy) {
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(eq(users.id, patch.handledBy), eq(users.tenantId, params.tenantId)),
      )
      .limit(1);
    if (!user) throw new ServiceError(400, "Select a valid team member");
  }
  const [row] = await db
    .update(callLog)
    .set({
      ...(patch.disposition !== undefined
        ? { disposition: patch.disposition?.trim() || null }
        : {}),
      ...(patch.notes !== undefined
        ? { notes: patch.notes?.trim() || null }
        : {}),
      ...(patch.handledBy !== undefined
        ? { handledBy: patch.handledBy || null }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(callLog.id, existing.id))
    .returning();
  const changed = [
    patch.disposition !== undefined ? "disposition" : null,
    patch.notes !== undefined ? "notes" : null,
    patch.handledBy !== undefined ? "owner" : null,
  ].filter(Boolean);
  await appendCallEvent({
    tenantId: params.tenantId,
    callLogId: row.id,
    type: "call.updated",
    actorId: params.actorId,
    actorName: params.actorName,
    detail: `Updated ${changed.join(", ") || "call details"}`,
    metadata: {
      disposition: row.disposition,
      handledBy: row.handledBy,
    },
  });
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.updated",
    entityType: "call_log",
    entityId: row.id,
    details: { callSid: row.callSid, changed },
  });
  return serializeCall(row);
}

// ---------------------------------------------------------------------------
// Call -> ticket unification
// ---------------------------------------------------------------------------

/** Create a ticket from a call log (find-or-create customer, next number, audit). */
export async function createTicketFromCall(params: {
  tenantId: string;
  callSid: string;
  actorId: string | null;
  actorName: string;
  subject?: string;
  body?: string;
  departmentId?: string | null;
}) {
  const [call] = await db
    .select()
    .from(callLog)
    .where(
      and(
        eq(callLog.tenantId, params.tenantId),
        eq(callLog.callSid, params.callSid),
      ),
    )
    .limit(1);
  if (!call) throw new ServiceError(404, "Call not found");
  if (call.ticketId)
    throw new ServiceError(409, "Call already converted to a ticket");

  // Find or create customer by phone.
  let customerId = call.customerId ?? null;
  if (!customerId && call.fromNumber) {
    const [existing] = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, params.tenantId),
          eq(customers.phone, call.fromNumber),
        ),
      )
      .limit(1);
    if (existing) customerId = existing.id;
    else {
      const [created] = await db
        .insert(customers)
        .values({
          tenantId: params.tenantId,
          name: `Caller ${call.fromNumber}`,
          phone: call.fromNumber,
          metadata: { source: "call", callSid: call.callSid },
        })
        .returning();
      customerId = created.id;
    }
  }

  const [{ nextNumber = 1 } = {}] = await db
    .select({
      nextNumber: sql<number>`coalesce(max(${tickets.number}), 0) + 1`,
    })
    .from(tickets)
    .where(eq(tickets.tenantId, params.tenantId));

  const { getDefaultDepartment } = await import("./rbac");
  const defaultDept = await getDefaultDepartment(params.tenantId);

  const transcript = (call.ivrPath ?? []).join(" > ");
  const [ticket] = await db
    .insert(tickets)
    .values({
      tenantId: params.tenantId,
      number: nextNumber,
      subject:
        params.subject?.trim() || `Call from ${call.fromNumber ?? "unknown"}`,
      status: await getDefaultTicketStatusKey(params.tenantId),
      priority: "medium",
      type: "question",
      channel: "call",
      customerId,
      assigneeId: null,
      departmentId: params.departmentId ?? defaultDept?.id ?? null,
      tags: ["call-converted"],
      metadata: {
        source: "call",
        callSid: call.callSid,
        ivrPath: call.ivrPath ?? [],
      },
    })
    .returning();

  await db.insert(messages).values({
    tenantId: params.tenantId,
    ticketId: ticket.id,
    authorType: "system",
    authorId: params.actorId ?? undefined,
    authorName: params.actorName,
    body:
      params.body?.trim() ||
      `Converted from call ${call.callSid}.${transcript ? ` IVR path: ${transcript}` : ""}`,
    isInternal: true,
  });
  await db
    .update(callLog)
    .set({ ticketId: ticket.id, customerId, updatedAt: new Date() })
    .where(eq(callLog.id, call.id));

  await appendCallEvent({
    tenantId: params.tenantId,
    callLogId: call.id,
    type: "ticket.created",
    actorId: params.actorId,
    actorName: params.actorName,
    detail: `Ticket #${ticket.number} created`,
    metadata: { ticketId: ticket.id, ticketNumber: ticket.number },
  });
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: "call.ticket.created",
    entityType: "ticket",
    entityId: ticket.id,
    details: { callSid: call.callSid, number: ticket.number },
  });
  return ticket;
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------

export async function listCalls(params: {
  tenantId: string;
  limit?: number;
  status?: string;
  direction?: string;
  trunkId?: string;
}) {
  const conditions = [eq(callLog.tenantId, params.tenantId)];
  if (params.status) conditions.push(eq(callLog.status, params.status));
  if (params.direction === "inbound" || params.direction === "outbound")
    conditions.push(eq(callLog.direction, params.direction));
  if (params.trunkId) conditions.push(eq(callLog.trunkId, params.trunkId));
  const rows = await db
    .select()
    .from(callLog)
    .where(and(...conditions))
    .orderBy(desc(callLog.createdAt))
    .limit(params.limit ?? 100);
  return rows.map(serializeCall);
}

export async function getCall(tenantId: string, callSid: string) {
  const [row] = await db
    .select()
    .from(callLog)
    .where(and(eq(callLog.tenantId, tenantId), eq(callLog.callSid, callSid)))
    .limit(1);
  return row ? serializeCall(row) : null;
}

export async function listCallEvents(tenantId: string, callLogId: string) {
  const rows = await db
    .select()
    .from(callEvents)
    .where(
      and(
        eq(callEvents.tenantId, tenantId),
        eq(callEvents.callLogId, callLogId),
      ),
    )
    .orderBy(desc(callEvents.createdAt));
  return rows.map(serializeEvent);
}

/** Call log row plus its timeline and recordings (for the detail dialog). */
export async function getCallDetail(tenantId: string, callSid: string) {
  const [row] = await db
    .select()
    .from(callLog)
    .where(and(eq(callLog.tenantId, tenantId), eq(callLog.callSid, callSid)))
    .limit(1);
  if (!row) return null;
  const [events, recordings, voicemailRows] = await Promise.all([
    listCallEvents(tenantId, row.id),
    db
      .select()
      .from(callRecordings)
      .where(
        and(
          eq(callRecordings.tenantId, tenantId),
          eq(callRecordings.callLogId, row.id),
        ),
      )
      .orderBy(desc(callRecordings.createdAt)),
    db
      .select()
      .from(voicemailMessages)
      .where(
        and(
          eq(voicemailMessages.tenantId, tenantId),
          eq(voicemailMessages.callLogId, row.id),
        ),
      )
      .limit(1),
  ]);
  const voicemail = voicemailRows[0]
    ? {
        id: voicemailRows[0].id,
        fromNumber: voicemailRows[0].fromNumber,
        durationSeconds: voicemailRows[0].durationSeconds,
        transcript: voicemailRows[0].transcript,
        transcriptStatus: voicemailRows[0].transcriptStatus,
        status: voicemailRows[0].status,
        hasRecording: Boolean(voicemailRows[0].recordingSid),
      }
    : null;
  return {
    ...serializeCall(row),
    events,
    recordings: recordings.map(serializeRecording),
    voicemail,
  };
}

export async function listRecordings(tenantId: string, callSid?: string) {
  const rows = callSid
    ? await db
        .select({ recording: callRecordings })
        .from(callRecordings)
        .innerJoin(callLog, eq(callRecordings.callLogId, callLog.id))
        .where(
          and(
            eq(callRecordings.tenantId, tenantId),
            eq(callLog.callSid, callSid),
          ),
        )
        .then((r) => r.map((x) => x.recording))
    : await db
        .select()
        .from(callRecordings)
        .where(eq(callRecordings.tenantId, tenantId));
  return rows.map(serializeRecording);
}

/** Counts for the call center dashboard cards. */
export async function getCallCenterStats(tenantId: string) {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const [
    [n],
    [m],
    [t],
    [all],
    [live],
    [inbound],
    [outbound],
    [today],
    [vms],
    [newVms],
  ] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(phoneNumbers)
        .where(
          and(
            eq(phoneNumbers.tenantId, tenantId),
            eq(phoneNumbers.status, "active"),
          ),
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(ivrMenus)
        .where(
          and(eq(ivrMenus.tenantId, tenantId), eq(ivrMenus.status, "active")),
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(sipTrunks)
        .where(
          and(eq(sipTrunks.tenantId, tenantId), eq(sipTrunks.status, "active")),
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(callLog)
        .where(eq(callLog.tenantId, tenantId)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(callLog)
        .where(
          and(
            eq(callLog.tenantId, tenantId),
            sql`${callLog.status} in ('queued','initiated','ringing','in-progress','answered')`,
          ),
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(callLog)
        .where(
          and(
            eq(callLog.tenantId, tenantId),
            eq(callLog.direction, "inbound"),
          ),
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(callLog)
        .where(
          and(
            eq(callLog.tenantId, tenantId),
            eq(callLog.direction, "outbound"),
          ),
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(callLog)
        .where(
          and(
            eq(callLog.tenantId, tenantId),
            sql`${callLog.createdAt} >= ${startOfDay.toISOString()}::timestamptz`,
          ),
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(voicemailMessages)
        .where(
          and(
            eq(voicemailMessages.tenantId, tenantId),
            sql`${voicemailMessages.status} <> 'archived'`,
          ),
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(voicemailMessages)
        .where(
          and(
            eq(voicemailMessages.tenantId, tenantId),
            eq(voicemailMessages.status, "new"),
          ),
        ),
    ]);
  return {
    numbers: Number(n?.count ?? 0),
    menus: Number(m?.count ?? 0),
    calls: Number(all?.count ?? 0),
    trunks: Number(t?.count ?? 0),
    activeCalls: Number(live?.count ?? 0),
    inbound: Number(inbound?.count ?? 0),
    outbound: Number(outbound?.count ?? 0),
    today: Number(today?.count ?? 0),
    voicemails: Number(vms?.count ?? 0),
    newVoicemails: Number(newVms?.count ?? 0),
  };
}
