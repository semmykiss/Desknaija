/**
 * WhatsApp marketing consent (Phase 5).
 *
 * A whole-message STOP / UNSUBSCRIBE / OPT OUT inbound records an opt-out for
 * that (tenant, business-number connection, contact). While opted out,
 * business-initiated messages are blocked: approved template sends, the
 * after-hours auto-reply and the bot triage menu. Replies the customer
 * triggers by writing in (free-form staff replies inside Meta's 24-hour
 * window) remain allowed.
 *
 * Pure helpers are exported for unit tests; DB functions are tenant-scoped.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { whatsappConsents } from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { ServiceError } from "@/lib/services/errors";

/** Whole-message opt-out phrases (case-insensitive, trimmed). */
export const WHATSAPP_OPT_OUT_PHRASES = [
  "stop",
  "unsubscribe",
  "opt out",
  "opt-out",
  "optout",
] as const;

/** True when the entire message is an opt-out phrase. Pure. */
export function isWhatsAppOptOutMessage(body: string): boolean {
  const normalised = body.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalised) return false;
  return (WHATSAPP_OPT_OUT_PHRASES as readonly string[]).includes(
    normalised,
  );
}

export type WhatsAppConsentRow = typeof whatsappConsents.$inferSelect;

/**
 * Idempotently record an opt-out for a contact on one business number.
 * Returns the consent row. A repeat STOP just refreshes the timestamp.
 */
export async function recordWhatsAppOptOut(args: {
  tenantId: string;
  connectionId: string;
  waId: string;
  messageId?: string | null;
  now?: Date;
}): Promise<WhatsAppConsentRow> {
  const now = args.now ?? new Date();
  const waId = args.waId.replace(/[^0-9]/g, "").slice(0, 50);
  const [row] = await db
    .insert(whatsappConsents)
    .values({
      tenantId: args.tenantId,
      connectionId: args.connectionId,
      waId,
      optedOutAt: now,
      optedOutMessageId: args.messageId?.slice(0, 512) ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        whatsappConsents.tenantId,
        whatsappConsents.connectionId,
        whatsappConsents.waId,
      ],
      set: {
        optedOutAt: now,
        optedOutMessageId: args.messageId?.slice(0, 512) ?? null,
        restoredAt: null,
        restoredBy: null,
        updatedAt: now,
      },
    })
    .returning();
  await writeAudit({
    tenantId: args.tenantId,
    actorName: "WhatsApp customer",
    action: "whatsapp.consent_opt_out",
    entityType: "whatsapp_consent",
    entityId: row.id,
    details: {
      connectionId: args.connectionId,
      waId,
      messageId: args.messageId?.slice(0, 200) ?? null,
    },
  });
  return row;
}

/** True when the contact has an active opt-out on this business number. */
export async function isWhatsAppContactOptedOut(args: {
  tenantId: string;
  connectionId: string;
  waId: string;
}): Promise<boolean> {
  const waId = args.waId.replace(/[^0-9]/g, "").slice(0, 50);
  if (!waId) return false;
  const [row] = await db
    .select({ optedOutAt: whatsappConsents.optedOutAt })
    .from(whatsappConsents)
    .where(
      and(
        eq(whatsappConsents.tenantId, args.tenantId),
        eq(whatsappConsents.connectionId, args.connectionId),
        eq(whatsappConsents.waId, waId),
      ),
    )
    .limit(1);
  return Boolean(row?.optedOutAt);
}

/** Throw 409 when a business-initiated send is blocked by consent. */
export function assertWhatsAppConsentAllowsBusinessInitiated(
  optedOut: boolean,
): void {
  if (optedOut) {
    throw new ServiceError(
      409,
      "This customer has opted out of WhatsApp messages (STOP). Business-initiated messages are blocked; they can still write in to you.",
    );
  }
}

export type WhatsAppConsentSummary = {
  id: string;
  connectionId: string;
  waId: string;
  optedOut: boolean;
  optedOutAt: string | null;
  restoredAt: string | null;
};

/** Tenant-scoped consent list for admins (newest activity first). */
export async function listWhatsAppConsents(
  tenantId: string,
  opts: { optedOutOnly?: boolean; limit?: number } = {},
): Promise<WhatsAppConsentSummary[]> {
  const filters = [eq(whatsappConsents.tenantId, tenantId)];
  if (opts.optedOutOnly) {
    filters.push(sql`${whatsappConsents.optedOutAt} is not null`);
  }
  const rows = await db
    .select()
    .from(whatsappConsents)
    .where(and(...filters))
    .orderBy(sql`${whatsappConsents.updatedAt} desc`)
    .limit(Math.min(opts.limit ?? 200, 500));
  return rows.map((row) => ({
    id: row.id,
    connectionId: row.connectionId,
    waId: row.waId,
    optedOut: Boolean(row.optedOutAt),
    optedOutAt: row.optedOutAt ? row.optedOutAt.toISOString() : null,
    restoredAt: row.restoredAt ? row.restoredAt.toISOString() : null,
  }));
}

/**
 * Admin restore: clear an opt-out after the customer re-consented through
 * another channel. Tenant-scoped; audits the restoring admin.
 */
export async function restoreWhatsAppConsent(args: {
  tenantId: string;
  actorId: string;
  actorName: string;
  consentId: string;
  now?: Date;
}): Promise<WhatsAppConsentSummary> {
  const now = args.now ?? new Date();
  const [row] = await db
    .update(whatsappConsents)
    .set({
      optedOutAt: null,
      optedOutMessageId: null,
      restoredAt: now,
      restoredBy: args.actorId,
      updatedAt: now,
    })
    .where(
      and(
        eq(whatsappConsents.id, args.consentId),
        eq(whatsappConsents.tenantId, args.tenantId),
      ),
    )
    .returning();
  if (!row) throw new ServiceError(404, "WhatsApp consent record not found");
  await writeAudit({
    tenantId: args.tenantId,
    actorId: args.actorId,
    actorName: args.actorName,
    action: "whatsapp.consent_restored",
    entityType: "whatsapp_consent",
    entityId: row.id,
    details: { waId: row.waId, connectionId: row.connectionId },
  });
  return {
    id: row.id,
    connectionId: row.connectionId,
    waId: row.waId,
    optedOut: false,
    optedOutAt: null,
    restoredAt: now.toISOString(),
  };
}
