/**
 * Call center service (Phase 3) — tenant-scoped, audited, soft-disable only.
 * Numbers, IVR menus and call logs are unified with tickets and chat.
 */
import { db } from "@/lib/db";
import {
  phoneNumbers,
  ivrMenus,
  callLog,
  callRecordings,
  customers,
  tickets,
  messages,
  users,
} from "@/lib/db/schema";
import { eq, and, desc, sql, inArray } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "./errors";
import { validateIvrMenu } from "@/lib/telephony/ivr";
import type { IvrRoute } from "@/lib/telephony/ivr";

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

function serializeNumber(row: typeof phoneNumbers.$inferSelect) {
  return {
    id: row.id,
    e164: row.e164,
    friendlyName: row.friendlyName,
    twilioSid: row.twilioSid,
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

function serializeCall(row: typeof callLog.$inferSelect) {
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
    ivrMenuId: row.ivrMenuId,
    ivrPath: row.ivrPath ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Phone numbers
// ---------------------------------------------------------------------------

const E164_RE = /^\+[1-9]\d{6,14}$/;

export async function listPhoneNumbers(tenantId: string) {
  const rows = await db.select().from(phoneNumbers).where(eq(phoneNumbers.tenantId, tenantId)).orderBy(desc(phoneNumbers.createdAt));
  return rows.map(serializeNumber);
}

export async function createPhoneNumber(params: {
  tenantId: string;
  actorId: string;
  actorName: string;
  e164: string;
  friendlyName?: string | null;
  twilioSid?: string | null;
  ivrMenuId?: string | null;
}) {
  if (!E164_RE.test(params.e164)) throw new ServiceError(400, "Enter a valid E.164 phone number (e.g. +2348012345678)");
  const [row] = await db
    .insert(phoneNumbers)
    .values({
      tenantId: params.tenantId,
      e164: params.e164,
      friendlyName: params.friendlyName?.trim() || null,
      twilioSid: params.twilioSid?.trim() || null,
      ivrMenuId: params.ivrMenuId || null,
      createdBy: params.actorId,
    })
    .returning();
  await writeAudit({
    tenantId: params.tenantId, actorId: params.actorId, actorName: params.actorName,
    action: "call.number.created", entityType: "phone_number", entityId: row.id,
    details: { e164: row.e164 },
  });
  return serializeNumber(row);
}

export async function updatePhoneNumber(params: {
  tenantId: string; actorId: string; actorName: string; id: string;
  patch: { friendlyName?: string | null; ivrMenuId?: string | null; status?: string };
}) {
  const [row] = await db
    .update(phoneNumbers)
    .set({
      ...(params.patch.friendlyName !== undefined ? { friendlyName: params.patch.friendlyName?.trim() || null } : {}),
      ...(params.patch.ivrMenuId !== undefined ? { ivrMenuId: params.patch.ivrMenuId || null } : {}),
      ...(params.patch.status !== undefined ? { status: params.patch.status } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(phoneNumbers.id, params.id), eq(phoneNumbers.tenantId, params.tenantId)))
    .returning();
  if (!row) throw new ServiceError(404, "Phone number not found");
  await writeAudit({
    tenantId: params.tenantId, actorId: params.actorId, actorName: params.actorName,
    action: params.patch.status === "disabled" ? "call.number.disabled" : "call.number.updated",
    entityType: "phone_number", entityId: row.id, details: { e164: row.e164 },
  });
  return serializeNumber(row);
}

// ---------------------------------------------------------------------------
// IVR menus
// ---------------------------------------------------------------------------

export async function listIvrMenus(tenantId: string) {
  const rows = await db.select().from(ivrMenus).where(eq(ivrMenus.tenantId, tenantId)).orderBy(desc(ivrMenus.createdAt));
  return rows.map(serializeMenu);
}

export async function createIvrMenu(params: {
  tenantId: string; actorId: string; actorName: string;
  name: string; greeting: string;
  routes: Record<string, IvrRoute>; fallback: IvrRoute;
}) {
  const error = validateIvrMenu(params.routes, params.fallback);
  if (error) throw new ServiceError(400, error);
  const [row] = await db
    .insert(ivrMenus)
    .values({
      tenantId: params.tenantId, name: params.name.trim(), greeting: params.greeting.trim(),
      routes: params.routes, fallback: params.fallback, createdBy: params.actorId,
    })
    .returning();
  await writeAudit({
    tenantId: params.tenantId, actorId: params.actorId, actorName: params.actorName,
    action: "call.ivr.created", entityType: "ivr_menu", entityId: row.id, details: { name: row.name },
  });
  return serializeMenu(row);
}

export async function updateIvrMenu(params: {
  tenantId: string; actorId: string; actorName: string; id: string;
  patch: { name?: string; greeting?: string; routes?: Record<string, IvrRoute>; fallback?: IvrRoute; status?: string };
}) {
  const [existing] = await db.select().from(ivrMenus)
    .where(and(eq(ivrMenus.id, params.id), eq(ivrMenus.tenantId, params.tenantId))).limit(1);
  if (!existing) throw new ServiceError(404, "IVR menu not found");
  const nextRoutes = params.patch.routes ?? (existing.routes as Record<string, IvrRoute>);
  const nextFallback = params.patch.fallback ?? (existing.fallback as IvrRoute);
  const error = validateIvrMenu(nextRoutes, nextFallback);
  if (error) throw new ServiceError(400, error);
  const [row] = await db
    .update(ivrMenus)
    .set({
      name: params.patch.name?.trim() ?? existing.name,
      greeting: params.patch.greeting?.trim() ?? existing.greeting,
      routes: nextRoutes, fallback: nextFallback,
      status: params.patch.status ?? existing.status,
      updatedAt: new Date(),
    })
    .where(eq(ivrMenus.id, params.id)).returning();
  await writeAudit({
    tenantId: params.tenantId, actorId: params.actorId, actorName: params.actorName,
    action: params.patch.status === "disabled" ? "call.ivr.disabled" : "call.ivr.updated",
    entityType: "ivr_menu", entityId: row.id, details: { name: row.name },
  });
  return serializeMenu(row);
}

// ---------------------------------------------------------------------------
// Call logs (webhook ingestion, idempotent by callSid)
// ---------------------------------------------------------------------------

/** Resolve a phone number by tenant + E.164 (or default active number). */
export async function resolveNumberForWebhook(tenantId: string, to: string | null) {
  if (to) {
    const [row] = await db.select().from(phoneNumbers)
      .where(and(eq(phoneNumbers.tenantId, tenantId), eq(phoneNumbers.e164, to), eq(phoneNumbers.status, "active")))
      .limit(1);
    return row ?? null;
  }
  const [row] = await db.select().from(phoneNumbers)
    .where(and(eq(phoneNumbers.tenantId, tenantId), eq(phoneNumbers.status, "active"))).limit(1);
  return row ?? null;
}

/** Upsert a call log. Idempotent by (tenant, callSid) — safe for Twilio retries. */
export async function recordCall(params: {
  tenantId: string; callSid: string;
  direction: "inbound" | "outbound";
  fromNumber?: string | null; toNumber?: string | null;
  status?: string; phoneNumberId?: string | null; ivrMenuId?: string | null;
  metadata?: Record<string, unknown>;
}) {
  const [existing] = await db.select().from(callLog)
    .where(and(eq(callLog.tenantId, params.tenantId), eq(callLog.callSid, params.callSid))).limit(1);
  if (existing) {
    const [row] = await db.update(callLog)
      .set({ status: params.status ?? existing.status, updatedAt: new Date() })
      .where(eq(callLog.id, existing.id)).returning();
    return { row, created: false };
  }
  const [row] = await db.insert(callLog).values({
    tenantId: params.tenantId,
    callSid: params.callSid,
    direction: params.direction,
    fromNumber: params.fromNumber ?? null,
    toNumber: params.toNumber ?? null,
    status: params.status ?? "queued",
    phoneNumberId: params.phoneNumberId ?? null,
    ivrMenuId: params.ivrMenuId ?? null,
    metadata: params.metadata ?? {},
  }).returning();
  return { row, created: true };
}

/** Record explicit consent to recording (consent-first, audited). */
export async function recordConsent(params: {
  tenantId: string; callSid: string; consent: boolean;
}) {
  const [row] = await db
    .update(callLog)
    .set({ recordingConsent: params.consent, consentAt: params.consent ? new Date() : null, updatedAt: new Date() })
    .where(and(eq(callLog.tenantId, params.tenantId), eq(callLog.callSid, params.callSid)))
    .returning();
  if (!row) throw new ServiceError(404, "Call not found");
  await writeAudit({
    tenantId: params.tenantId, action: params.consent ? "call.consent.given" : "call.consent.declined",
    entityType: "call_log", entityId: row.id, details: { callSid: row.callSid },
  });
  return serializeCall(row);
}

/** Attach a recording only when consent exists — otherwise refuse. */
export async function attachRecording(params: {
  tenantId: string; callSid: string; recordingSid: string;
  storageRef?: string | null; durationSeconds?: number | null;
}) {
  const [call] = await db.select().from(callLog)
    .where(and(eq(callLog.tenantId, params.tenantId), eq(callLog.callSid, params.callSid))).limit(1);
  if (!call) throw new ServiceError(404, "Call not found");
  if (!call.recordingConsent) {
    throw new ServiceError(403, "Recording refused: caller has not consented");
  }
  const [row] = await db.insert(callRecordings).values({
    tenantId: params.tenantId, callLogId: call.id, recordingSid: params.recordingSid,
    storageRef: params.storageRef ?? null, durationSeconds: params.durationSeconds ?? null,
  }).onConflictDoNothing().returning();
  if (!row) return null; // duplicate webhook
  await writeAudit({
    tenantId: params.tenantId, action: "call.recording.saved", entityType: "call_recording",
    entityId: row.id, details: { callSid: params.callSid, recordingSid: params.recordingSid },
  });
  return { id: row.id, recordingSid: row.recordingSid, status: row.status };
}

/** Soft-release a recording (status = deleted); row + audit history remain. */
export async function releaseRecording(params: {
  tenantId: string; actorId: string; actorName: string; recordingSid: string;
}) {
  const [row] = await db
    .update(callRecordings)
    .set({ status: "deleted", storageRef: null })
    .where(and(eq(callRecordings.tenantId, params.tenantId), eq(callRecordings.recordingSid, params.recordingSid)))
    .returning();
  if (!row) throw new ServiceError(404, "Recording not found");
  await writeAudit({
    tenantId: params.tenantId, actorId: params.actorId, actorName: params.actorName,
    action: "call.recording.released", entityType: "call_recording", entityId: row.id,
    details: { recordingSid: row.recordingSid },
  });
  return { id: row.id, status: row.status };
}

// ---------------------------------------------------------------------------
// Call → ticket unification
// ---------------------------------------------------------------------------

/** Create a ticket from a call log (find-or-create customer, next number, audit). */
export async function createTicketFromCall(params: {
  tenantId: string; callSid: string; actorId: string; actorName: string;
  subject?: string; body?: string;
}) {
  const [call] = await db.select().from(callLog)
    .where(and(eq(callLog.tenantId, params.tenantId), eq(callLog.callSid, params.callSid))).limit(1);
  if (!call) throw new ServiceError(404, "Call not found");
  if (call.ticketId) throw new ServiceError(409, "Call already converted to a ticket");

  // Find or create customer by phone.
  let customerId = call.customerId ?? null;
  if (!customerId && call.fromNumber) {
    const [existing] = await db.select().from(customers)
      .where(and(eq(customers.tenantId, params.tenantId), eq(customers.phone, call.fromNumber))).limit(1);
    if (existing) customerId = existing.id;
    else {
      const [created] = await db.insert(customers).values({
        tenantId: params.tenantId, name: `Caller ${call.fromNumber}`, phone: call.fromNumber,
        metadata: { source: "call", callSid: call.callSid },
      }).returning();
      customerId = created.id;
    }
  }

  const [{ nextNumber = 1 } = {}] = await db
    .select({ nextNumber: sql<number>`coalesce(max(${tickets.number}), 0) + 1` })
    .from(tickets).where(eq(tickets.tenantId, params.tenantId));

  const { getDefaultDepartment } = await import("./rbac");
  const defaultDept = await getDefaultDepartment(params.tenantId);

  const transcript = (call.ivrPath ?? []).join(" › ");
  const [ticket] = await db.insert(tickets).values({
    tenantId: params.tenantId,
    number: nextNumber,
    subject: params.subject?.trim() || `Call from ${call.fromNumber ?? "unknown"}`,
    status: "open", priority: "medium", type: "question", channel: "call",
    customerId, assigneeId: null, departmentId: defaultDept?.id ?? null,
    tags: ["call-converted"],
    metadata: { source: "call", callSid: call.callSid, ivrPath: call.ivrPath ?? [] },
  }).returning();

  await db.insert(messages).values({
    tenantId: params.tenantId, ticketId: ticket.id,
    authorType: "system", authorId: params.actorId, authorName: params.actorName,
    body: params.body?.trim() || `Converted from call ${call.callSid}.${transcript ? ` IVR path: ${transcript}` : ""}`,
    isInternal: true,
  });
  await db.update(callLog).set({ ticketId: ticket.id, customerId, updatedAt: new Date() }).where(eq(callLog.id, call.id));

  await writeAudit({
    tenantId: params.tenantId, actorId: params.actorId, actorName: params.actorName,
    action: "call.ticket.created", entityType: "ticket", entityId: ticket.id,
    details: { callSid: call.callSid, number: ticket.number },
  });
  return ticket;
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------

export async function listCalls(params: { tenantId: string; limit?: number; status?: string }) {
  const conditions = [eq(callLog.tenantId, params.tenantId)];
  if (params.status) conditions.push(eq(callLog.status, params.status));
  const rows = await db.select().from(callLog)
    .where(and(...conditions)).orderBy(desc(callLog.createdAt)).limit(params.limit ?? 100);
  return rows.map(serializeCall);
}

export async function getCall(tenantId: string, callSid: string) {
  const [row] = await db.select().from(callLog)
    .where(and(eq(callLog.tenantId, tenantId), eq(callLog.callSid, callSid))).limit(1);
  return row ? serializeCall(row) : null;
}

export async function listRecordings(tenantId: string, callSid?: string) {
  const query = db.select().from(callRecordings).where(eq(callRecordings.tenantId, tenantId));
  const rows = callSid
    ? await db.select().from(callRecordings).innerJoin(callLog, eq(callRecordings.callLogId, callLog.id))
        .where(and(eq(callRecordings.tenantId, tenantId), eq(callLog.callSid, callSid)))
        .then((r) => r.map((x) => x.call_recordings))
    : await query;
  return rows.map((r) => ({
    id: r.id, recordingSid: r.recordingSid, durationSeconds: r.durationSeconds,
    status: r.status, createdAt: r.createdAt.toISOString(),
  }));
}

/** Count active numbers/menu/calls for the dashboard card. */
export async function getCallCenterStats(tenantId: string) {
  const [[n], [m], [c]] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(phoneNumbers)
      .where(and(eq(phoneNumbers.tenantId, tenantId), eq(phoneNumbers.status, "active"))),
    db.select({ count: sql<number>`count(*)::int` }).from(ivrMenus)
      .where(and(eq(ivrMenus.tenantId, tenantId), eq(ivrMenus.status, "active"))),
    db.select({ count: sql<number>`count(*)::int` }).from(callLog).where(eq(callLog.tenantId, tenantId)),
  ]);
  return { numbers: Number(n?.count ?? 0), menus: Number(m?.count ?? 0), calls: Number(c?.count ?? 0) };
}
