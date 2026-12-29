/**
 * WhatsApp Cloud inbound ingestion (Phase 2).
 *
 * Webhook deliveries are stored first by the route, then this module routes
 * each change by `metadata.phone_number_id` to exactly one tenant connection
 * and turns inbound messages into tickets/replies on the existing DeskNaija
 * tables. Duplicate provider message ids are absorbed by the message ledger
 * and the shared channel_messages unique key, so Meta retries are safe.
 *
 * The orchestration function takes injected dependencies so duplicate,
 * tenant-isolation and ticket-creation behaviour can be unit tested without
 * a database or network.
 */
import { and, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  channelMessages,
  customers,
  tenants,
  tickets,
  whatsappMediaJobs,
  whatsappMessages,
  whatsappStatusUpdates,
  whatsappWebhookEvents,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/features";
import { addCustomerMessage } from "@/lib/services/tickets";
import { resolveStatusStage } from "@/lib/services/ticket-statuses";
import { ServiceError } from "@/lib/services/errors";
import {
  firstPhoneNumberId,
  inspectWhatsAppWebhook,
  parseWhatsAppWebhook,
  sha256Hex,
  verifyWhatsAppSignature,
  getWhatsAppWebhookConfig,
  type ParsedWhatsAppWebhook,
  type WhatsAppInboundMessage,
  type WhatsAppStatusUpdate,
  type WhatsAppWebhookChange,
} from "./whatsapp-webhook";

/* -------------------------------------------------------------------------- */
/* Orchestration types                                                        */
/* -------------------------------------------------------------------------- */

export type WhatsAppInboundConnection = {
  id: string;
  tenantId: string;
  phoneNumberId: string;
  whatsappEnabled: boolean;
};

export type WhatsAppIngestSummary = {
  /** Valid inbound messages seen in the payload. */
  messages: number;
  processed: number;
  created: number;
  replies: number;
  duplicates: number;
  skipped: number;
  failed: number;
  statusUpdates: number;
  statusesApplied: number;
  statusesDuplicate: number;
  statusesIgnored: number;
  /** Phase 5: whole-message STOP/UNSUBSCRIBE/OPT OUT messages recorded. */
  consentOptOuts: number;
  reasons: Record<string, number>;
};

export type WhatsAppStatusApplyResult = "applied" | "duplicate" | "ignored";

export type WhatsAppIngestDeps = {
  resolveConnection(
    phoneNumberId: string,
  ): Promise<WhatsAppInboundConnection | null>;
  /** Returns false when this provider message id was already processed. */
  claimInboundMessage(args: {
    tenantId: string;
    connectionId: string;
    eventId: string | null;
    message: WhatsAppInboundMessage;
  }): Promise<boolean>;
  completeInboundMessage(args: {
    tenantId: string;
    connectionId: string;
    message: WhatsAppInboundMessage;
    ticketId: string | null;
    status: "processed" | "failed";
    error?: string | null;
    internalMessageId?: string | null;
  }): Promise<void>;
  /** Idempotently record one Meta delivery status transition. */
  recordStatusUpdate?(args: {
    tenantId: string;
    connectionId: string;
    eventId: string | null;
    status: WhatsAppStatusUpdate;
  }): Promise<WhatsAppStatusApplyResult>;
  /** Durably enqueue a private download/storage job for inbound media. */
  enqueueInboundMedia?(args: {
    tenantId: string;
    connectionId: string;
    eventId: string | null;
    ticketId: string;
    messageId: string | null;
    whatsappMessageRowId: string | null;
    message: WhatsAppInboundMessage;
  }): Promise<void>;
  findActiveTicketForContact(args: {
    tenantId: string;
    connectionId: string;
    waId: string;
  }): Promise<{ id: string } | null>;
  findOrCreateCustomer(args: {
    tenantId: string;
    waId: string;
    customerName: string | null;
  }): Promise<{ id: string; name: string }>;
  createTicket(args: {
    tenantId: string;
    connectionId: string;
    phoneNumberId: string;
    waId: string;
    subject: string;
    body: string;
    customerId: string;
    authorName: string;
  }): Promise<{
    id: string;
    number: number;
    created?: boolean;
    messageId?: string | null;
  }>;
  addCustomerReply(args: {
    tenantId: string;
    ticketId: string;
    body: string;
    authorName: string;
  }): Promise<{ id?: string | null } | void>;
  /**
   * Phase 5: record marketing consent. Returns true when the whole message
   * was an opt-out phrase (STOP/UNSUBSCRIBE/OPT OUT); the orchestrator then
   * skips ticket creation and the bot for that message.
   */
  recordConsentOptOut?(args: {
    tenantId: string;
    connectionId: string;
    waId: string;
    body: string;
  }): Promise<boolean>;
  /**
   * Phase 5: run bot triage for one inbound message after the ticket message
   * was persisted. Must never throw (failures are logged, not retried).
   */
  botInbound?(args: {
    tenantId: string;
    connectionId: string;
    ticketId: string;
    waId: string;
    body: string;
    isNewTicket: boolean;
  }): Promise<void>;
};

function emptySummary(): WhatsAppIngestSummary {
  return {
    messages: 0,
    processed: 0,
    created: 0,
    replies: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
    statusUpdates: 0,
    statusesApplied: 0,
    statusesDuplicate: 0,
    statusesIgnored: 0,
    consentOptOuts: 0,
    reasons: {},
  };
}

function extractMessageId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as { id?: unknown; messageId?: unknown };
  if (typeof rec.messageId === "string" && rec.messageId) return rec.messageId;
  if (typeof rec.id === "string" && rec.id) return rec.id;
  return null;
}

function bump(summary: WhatsAppIngestSummary, reason: string): void {
  summary.reasons[reason] = (summary.reasons[reason] ?? 0) + 1;
}

export function whatsappSubject(
  body: string,
  customerName: string | null,
): string {
  const clean = body.replace(/\s+/g, " ").trim();
  if (clean) return clean.length > 120 ? `${clean.slice(0, 117)}...` : clean;
  return `WhatsApp message from ${customerName?.trim() || "customer"}`.slice(
    0,
    300,
  );
}

export function whatsappMessageError(error: unknown): string {
  const message =
    error instanceof Error ? error.message : "WhatsApp message ingest failed";
  return message.slice(0, 500);
}

/**
 * Ingest every change in a parsed webhook payload. Pure orchestration:
 * all database/network work goes through `deps`.
 */
export async function ingestWhatsAppWebhookPayload(
  payload: ParsedWhatsAppWebhook,
  deps: WhatsAppIngestDeps,
  opts: { eventId?: string | null } = {},
): Promise<WhatsAppIngestSummary> {
  const summary = emptySummary();
  const eventId = opts.eventId ?? null;

  for (const change of payload.changes) {
    const hasMessages = change.messages.length > 0;
    const hasStatuses = change.statuses.length > 0;
    if (!hasMessages && !hasStatuses) continue;
    summary.statusUpdates += change.statuses.length;
    summary.messages += change.messages.length;

    const phoneNumberId = change.phoneNumberId;
    if (!phoneNumberId) {
      summary.skipped += change.messages.length;
      summary.statusesIgnored += change.statuses.length;
      if (hasMessages || hasStatuses) bump(summary, "missing_phone_number_id");
      continue;
    }

    let connection: WhatsAppInboundConnection | null = null;
    try {
      connection = await deps.resolveConnection(phoneNumberId);
    } catch {
      connection = null;
    }
    if (!connection) {
      summary.skipped += change.messages.length;
      summary.statusesIgnored += change.statuses.length;
      bump(summary, "unknown_connection");
      continue;
    }
    if (!connection.whatsappEnabled) {
      summary.skipped += change.messages.length;
      summary.statusesIgnored += change.statuses.length;
      bump(summary, "feature_disabled");
      continue;
    }

    // Delivery status transitions (sent/delivered/read/failed). Tenant and
    // connection are resolved from the signed payload's phone_number_id, so a
    // status can only ever touch that tenant's own outbound ledger row.
    for (const status of change.statuses) {
      if (!deps.recordStatusUpdate) {
        summary.statusesIgnored += 1;
        continue;
      }
      try {
        const result = await deps.recordStatusUpdate({
          tenantId: connection.tenantId,
          connectionId: connection.id,
          eventId,
          status,
        });
        if (result === "applied") summary.statusesApplied += 1;
        else if (result === "duplicate") summary.statusesDuplicate += 1;
        else summary.statusesIgnored += 1;
      } catch {
        summary.statusesIgnored += 1;
        bump(summary, "status_failed");
      }
    }

    const enqueueMedia = async (
      message: WhatsAppInboundMessage,
      ticketId: string,
      internalMessageId: string | null,
    ): Promise<void> => {
      if (!message.media || !deps.enqueueInboundMedia) return;
      try {
        await deps.enqueueInboundMedia({
          tenantId: connection.tenantId,
          connectionId: connection.id,
          eventId,
          ticketId,
          messageId: internalMessageId,
          whatsappMessageRowId: null,
          message,
        });
      } catch {
        // The ticket message itself was already persisted; record the failure
        // reason rather than duplicating the customer reply on retry.
        bump(summary, "media_enqueue_failed");
      }
    };

    for (const message of change.messages) {
      let claimed = false;
      try {
        claimed = await deps.claimInboundMessage({
          tenantId: connection.tenantId,
          connectionId: connection.id,
          eventId,
          message,
        });
      } catch (error) {
        summary.failed += 1;
        bump(summary, "claim_failed");
        await deps
          .completeInboundMessage({
            tenantId: connection.tenantId,
            connectionId: connection.id,
            message,
            ticketId: null,
            status: "failed",
            error: whatsappMessageError(error),
          })
          .catch(() => {});
        continue;
      }
      if (!claimed) {
        summary.duplicates += 1;
        bump(summary, "duplicate");
        continue;
      }

      // Phase 5: consent opt-out (STOP/UNSUBSCRIBE/OPT OUT) is recorded but
      // never creates a ticket or triggers the bot. When an active ticket
      // exists the message is still attached so staff can see the opt-out.
      if (deps.recordConsentOptOut) {
        let optedOut = false;
        try {
          optedOut = await deps.recordConsentOptOut({
            tenantId: connection.tenantId,
            connectionId: connection.id,
            waId: message.from,
            body: message.body,
          });
        } catch {
          optedOut = false;
        }
        if (optedOut) {
          summary.consentOptOuts += 1;
          summary.processed += 1;
          bump(summary, "consent_opt_out");
          try {
            const active = await deps.findActiveTicketForContact({
              tenantId: connection.tenantId,
              connectionId: connection.id,
              waId: message.from,
            });
            if (active) {
              const reply = await deps.addCustomerReply({
                tenantId: connection.tenantId,
                ticketId: active.id,
                body: message.body,
                authorName: message.customerName?.trim() || `+${message.from}`,
              });
              const replyMessageId = extractMessageId(reply);
              await deps.completeInboundMessage({
                tenantId: connection.tenantId,
                connectionId: connection.id,
                message,
                ticketId: active.id,
                status: "processed",
                internalMessageId: replyMessageId,
              });
              await enqueueMedia(message, active.id, replyMessageId);
            } else {
              await deps.completeInboundMessage({
                tenantId: connection.tenantId,
                connectionId: connection.id,
                message,
                ticketId: null,
                status: "processed",
              });
            }
          } catch {
            // The consent row is already recorded; never fail the delivery.
          }
          continue;
        }
      }

      const runBot = async (ticketId: string, isNewTicket: boolean) => {
        if (!deps.botInbound) return;
        try {
          await deps.botInbound({
            tenantId: connection.tenantId,
            connectionId: connection.id,
            ticketId,
            waId: message.from,
            body: message.body,
            isNewTicket,
          });
        } catch {
          // Bot triage failures must never lose or retry the message.
        }
      };

      try {
        const authorName =
          message.customerName?.trim() || `+${message.from}`;
        const active = await deps.findActiveTicketForContact({
          tenantId: connection.tenantId,
          connectionId: connection.id,
          waId: message.from,
        });

        if (active) {
          const reply = await deps.addCustomerReply({
            tenantId: connection.tenantId,
            ticketId: active.id,
            body: message.body,
            authorName,
          });
          const replyMessageId = extractMessageId(reply);
          await deps.completeInboundMessage({
            tenantId: connection.tenantId,
            connectionId: connection.id,
            message,
            ticketId: active.id,
            status: "processed",
            internalMessageId: replyMessageId,
          });
          await enqueueMedia(message, active.id, replyMessageId);
          await runBot(active.id, false);
          summary.replies += 1;
        } else {
          const customer = await deps.findOrCreateCustomer({
            tenantId: connection.tenantId,
            waId: message.from,
            customerName: message.customerName,
          });
          const replyName = customer.name || authorName;
          const ticket = await deps.createTicket({
            tenantId: connection.tenantId,
            connectionId: connection.id,
            phoneNumberId,
            waId: message.from,
            subject: whatsappSubject(message.body, customer.name),
            body: message.body,
            customerId: customer.id,
            authorName: replyName,
          });
          if (ticket.created === false) {
            // Another worker/retry won the active-conversation claim between
            // the lookup and insert; attach this message to the winner.
            const reply = await deps.addCustomerReply({
              tenantId: connection.tenantId,
              ticketId: ticket.id,
              body: message.body,
              authorName: replyName,
            });
            const replyMessageId = extractMessageId(reply);
            await deps.completeInboundMessage({
              tenantId: connection.tenantId,
              connectionId: connection.id,
              message,
              ticketId: ticket.id,
              status: "processed",
              internalMessageId: replyMessageId,
            });
            await enqueueMedia(message, ticket.id, replyMessageId);
            await runBot(ticket.id, false);
            summary.replies += 1;
          } else {
            const ticketMessageId = ticket.messageId ?? null;
            await deps.completeInboundMessage({
              tenantId: connection.tenantId,
              connectionId: connection.id,
              message,
              ticketId: ticket.id,
              status: "processed",
              internalMessageId: ticketMessageId,
            });
            await enqueueMedia(message, ticket.id, ticketMessageId);
            await runBot(ticket.id, true);
            summary.created += 1;
          }
        }
        summary.processed += 1;
      } catch (error) {
        summary.failed += 1;
        bump(summary, "error");
        await deps
          .completeInboundMessage({
            tenantId: connection.tenantId,
            connectionId: connection.id,
            message,
            ticketId: null,
            status: "failed",
            error: whatsappMessageError(error),
          })
          .catch(() => {});
      }
    }
  }

  return summary;
}

/* -------------------------------------------------------------------------- */
/* Webhook receipt (fast 200 path)                                            */
/* -------------------------------------------------------------------------- */

export type WhatsAppWebhookReceipt = {
  ok: true;
  eventId: string;
  status: string;
  payloadSha256: string;
  messageCount: number;
  statusCount: number;
  /** True when an identical raw delivery was already persisted. */
  duplicate: boolean;
};

/**
 * Authenticate a raw Meta POST, persist it in the webhook inbox, and return
 * immediately. Signature is checked against the raw body *before* parsing;
 * the worker's outbox sweeper hands the row to the BullMQ inbound queue.
 *
 * Meta retries an unacknowledged delivery with the exact same raw body, so
 * `payload_sha256` is unique: a retry returns the existing inbox row instead
 * of inserting a duplicate. Message-level dedupe still applies on top.
 */
export async function receiveWhatsAppWebhook(
  rawBody: string,
  signatureHeader: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<WhatsAppWebhookReceipt> {
  const config = getWhatsAppWebhookConfig(env);
  if (!config.appSecret) {
    throw new ServiceError(503, "WhatsApp app secret is not configured");
  }
  if (!verifyWhatsAppSignature(rawBody, signatureHeader, config.appSecret)) {
    throw new ServiceError(401, "Invalid WhatsApp webhook signature");
  }
  const parsed = inspectWhatsAppWebhook(rawBody);
  const payloadSha256 = sha256Hex(rawBody);
  const now = new Date();
  const inserted = await db
    .insert(whatsappWebhookEvents)
    .values({
      object: parsed.object?.slice(0, 40) ?? null,
      field: parsed.field?.slice(0, 80) ?? null,
      phoneNumberId: firstPhoneNumberId(parsed),
      payloadSha256,
      rawBody,
      status: "pending",
      receivedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: whatsappWebhookEvents.payloadSha256 })
    .returning({
      id: whatsappWebhookEvents.id,
      status: whatsappWebhookEvents.status,
    });
  if (inserted.length) {
    return {
      ok: true,
      eventId: inserted[0].id,
      status: inserted[0].status,
      payloadSha256,
      messageCount: parsed.messageCount,
      statusCount: parsed.statusCount,
      duplicate: false,
    };
  }

  const [existing] = await db
    .select({
      id: whatsappWebhookEvents.id,
      status: whatsappWebhookEvents.status,
    })
    .from(whatsappWebhookEvents)
    .where(eq(whatsappWebhookEvents.payloadSha256, payloadSha256))
    .limit(1);
  if (!existing) {
    throw new ServiceError(500, "WhatsApp webhook delivery could not be stored");
  }
  return {
    ok: true,
    eventId: existing.id,
    status: existing.status,
    payloadSha256,
    messageCount: parsed.messageCount,
    statusCount: parsed.statusCount,
    duplicate: true,
  };
}

/* -------------------------------------------------------------------------- */
/* Production database dependencies                                           */
/* -------------------------------------------------------------------------- */

function normalizeDigits(value: string): string {
  return value.replace(/[^0-9]/g, "");
}

async function activeTicket(
  tenantId: string,
  ticketId: string | null,
): Promise<{ id: string } | null> {
  if (!ticketId) return null;
  const [ticket] = await db
    .select({ id: tickets.id, status: tickets.status })
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, tenantId)))
    .limit(1);
  if (!ticket) return null;
  const stage = await resolveStatusStage(tenantId, ticket.status);
  if (stage === "resolved" || stage === "closed") return null;
  return { id: ticket.id };
}

export const dbWhatsAppIngestDeps: WhatsAppIngestDeps = {
  async resolveConnection(phoneNumberId) {
    const id = phoneNumberId.trim();
    if (!id) return null;
    const rows = await db
      .select({
        id: channelConnections.id,
        tenantId: channelConnections.tenantId,
        config: channelConnections.config,
        settings: tenants.settings,
      })
      .from(channelConnections)
      .innerJoin(tenants, eq(tenants.id, channelConnections.tenantId))
      .where(
        and(
          eq(channelConnections.type, "whatsapp"),
          ne(channelConnections.status, "disabled"),
          sql`${channelConnections.config}->>'phoneNumberId' = ${id}`,
        ),
      )
      .limit(2);
    // One provider phone number id must map to exactly one tenant connection;
    // ambiguous configuration fails closed rather than guessing a tenant.
    if (rows.length !== 1) return null;
    const row = rows[0];
    return {
      id: row.id,
      tenantId: row.tenantId,
      phoneNumberId: id,
      whatsappEnabled: isFeatureEnabled("whatsapp", row.settings),
    };
  },

  async claimInboundMessage({ tenantId, connectionId, eventId, message }) {
    const [ledger] = await db
      .select({ id: channelMessages.id, status: channelMessages.status })
      .from(channelMessages)
      .where(
        and(
          eq(channelMessages.tenantId, tenantId),
          eq(channelMessages.connectionId, connectionId),
          eq(channelMessages.externalId, message.id),
        ),
      )
      .limit(1);
    if (ledger?.status === "processed") return false;

    const inserted = await db
      .insert(whatsappMessages)
      .values({
        tenantId,
        connectionId,
        webhookEventId: eventId,
        externalId: message.id,
        direction: "inbound",
        messageType: message.type.slice(0, 30),
        fromWaId: message.from.slice(0, 50),
        bsuid: message.bsuid?.slice(0, 120) ?? null,
        body: message.body,
        status: "received",
        replyToExternalId: message.replyToExternalId?.slice(0, 512) ?? null,
        waTimestamp: message.timestamp,
        raw: message.raw,
      })
      .onConflictDoNothing()
      .returning({ id: whatsappMessages.id });
    if (inserted.length) return true;

    const [existing] = await db
      .select({ status: whatsappMessages.status })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.tenantId, tenantId),
          eq(whatsappMessages.connectionId, connectionId),
          eq(whatsappMessages.externalId, message.id),
        ),
      )
      .limit(1);
    if (!existing) return false;
    if (existing.status === "processed") return false;
    await db
      .update(whatsappMessages)
      .set({ status: "received", error: null, updatedAt: new Date() })
      .where(
        and(
          eq(whatsappMessages.tenantId, tenantId),
          eq(whatsappMessages.connectionId, connectionId),
          eq(whatsappMessages.externalId, message.id),
        ),
      );
    return true;
  },

  async completeInboundMessage({
    tenantId,
    connectionId,
    message,
    ticketId,
    status,
    error,
    internalMessageId,
  }) {
    const now = new Date();
    await db
      .update(whatsappMessages)
      .set({
        ticketId,
        status,
        error: error ?? null,
        ...(internalMessageId ? { messageId: internalMessageId } : {}),
        updatedAt: now,
      })
      .where(
        and(
          eq(whatsappMessages.tenantId, tenantId),
          eq(whatsappMessages.connectionId, connectionId),
          eq(whatsappMessages.externalId, message.id),
        ),
      );
    await db
      .insert(channelMessages)
      .values({
        tenantId,
        connectionId,
        externalId: message.id,
        conversationId: message.replyToExternalId?.slice(0, 512) ?? null,
        direction: "inbound",
        ticketId,
        fromAddress: message.from.slice(0, 320),
        subject: message.body.slice(0, 400),
        status,
        error: error ?? null,
        receivedAt: message.timestamp ?? now,
      })
      .onConflictDoUpdate({
        target: [channelMessages.connectionId, channelMessages.externalId],
        set: { ticketId, status, error: error ?? null },
      });
  },

  /**
   * Record one Meta delivery-status transition idempotently. Only statuses
   * for an outbound message owned by the SAME tenant + connection are
   * accepted; unknown/forged ids are ignored and never create rows.
   */
  async recordStatusUpdate({ tenantId, connectionId, eventId, status }) {
    const normalized = status.status.trim().toLowerCase();
    if (!["sent", "delivered", "read", "failed"].includes(normalized)) {
      return "ignored";
    }
    const [message] = await db
      .select({ id: whatsappMessages.id, status: whatsappMessages.status })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.tenantId, tenantId),
          eq(whatsappMessages.connectionId, connectionId),
          eq(whatsappMessages.direction, "outbound"),
          eq(whatsappMessages.externalId, status.id.slice(0, 512)),
        ),
      )
      .limit(1);
    if (!message) return "ignored";

    const inserted = await db
      .insert(whatsappStatusUpdates)
      .values({
        tenantId,
        connectionId,
        webhookEventId: eventId,
        messageExternalId: status.id.slice(0, 512),
        status: normalized,
        eventTimestamp: status.timestamp,
        recipientId: status.recipientId?.slice(0, 50) ?? null,
        errors: status.errors ?? null,
        raw: status.raw,
      })
      .onConflictDoNothing({
        target: [
          whatsappStatusUpdates.connectionId,
          whatsappStatusUpdates.messageExternalId,
          whatsappStatusUpdates.status,
        ],
      })
      .returning({ id: whatsappStatusUpdates.id });
    if (!inserted.length) return "duplicate";

    const current = (message.status ?? "").toLowerCase();
    const rank: Record<string, number> = {
      queued: 0,
      sent: 1,
      delivered: 2,
      failed: 2,
      read: 3,
    };
    let next: string | null = null;
    if (normalized === "failed") {
      if (current !== "failed" && current !== "read") next = "failed";
    } else if (current !== "failed") {
      if ((rank[normalized] ?? 0) > (rank[current] ?? 0)) next = normalized;
    }
    if (next) {
      const now = new Date();
      await db
        .update(whatsappMessages)
        .set({
          status: next,
          ...(next === "failed"
            ? {
                error: (
                  status.errors
                    ? JSON.stringify(status.errors)
                    : "WhatsApp delivery failed"
                ).slice(0, 500),
              }
            : {}),
          updatedAt: now,
        })
        .where(eq(whatsappMessages.id, message.id));
      if (next === "failed") {
        const [row] = await db
          .select({ ticketId: whatsappMessages.ticketId })
          .from(whatsappMessages)
          .where(eq(whatsappMessages.id, message.id))
          .limit(1);
        if (row?.ticketId) {
          await writeAudit({
            tenantId,
            actorName: "WhatsApp worker",
            action: "ticket.whatsapp_delivery_failed",
            entityType: "ticket",
            entityId: row.ticketId,
            details: {
              messageId: message.id,
              providerMessageId: status.id.slice(0, 200),
            },
          });
        }
      }
    }
    return "applied";
  },

  /**
   * Durably enqueue a private download/storage job for an inbound media
   * message. Unique per connection + provider message id absorbs retries.
   */
  async enqueueInboundMedia({
    tenantId,
    connectionId,
    ticketId,
    messageId,
    message,
  }) {
    const media = message.media;
    if (!media) return;
    const now = new Date();
    const [row] = await db
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.tenantId, tenantId),
          eq(whatsappMessages.connectionId, connectionId),
          eq(whatsappMessages.direction, "inbound"),
          eq(whatsappMessages.externalId, message.id.slice(0, 512)),
        ),
      )
      .limit(1);
    const inserted = await db
      .insert(whatsappMediaJobs)
      .values({
        tenantId,
        connectionId,
        ticketId,
        messageId: messageId ?? null,
        whatsappMessageId: row?.id ?? null,
        externalMessageId: message.id.slice(0, 512),
        mediaId: media.id.slice(0, 512),
        mediaType: message.type.slice(0, 30),
        mimeType: media.mimeType?.slice(0, 150) ?? null,
        fileName: media.fileName?.slice(0, 255) ?? null,
        caption: media.caption ?? null,
        status: "pending",
        attempts: 0,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: [
          whatsappMediaJobs.connectionId,
          whatsappMediaJobs.externalMessageId,
        ],
      })
      .returning({ id: whatsappMediaJobs.id });
    if (inserted.length) {
      await db
        .update(whatsappMessages)
        .set({ mediaStatus: "pending", mediaError: null, updatedAt: now })
        .where(
          and(
            eq(whatsappMessages.tenantId, tenantId),
            eq(whatsappMessages.connectionId, connectionId),
            eq(whatsappMessages.direction, "inbound"),
            eq(whatsappMessages.externalId, message.id.slice(0, 512)),
          ),
        );
    }
  },

  async findActiveTicketForContact({ tenantId, connectionId, waId }) {
    // Durable active-conversation slot first: survives duplicate webhooks and
    // across worker restarts/instances.
    const { findActiveConversationTicket } = await import(
      "./whatsapp-active"
    );
    const durable = await findActiveConversationTicket({
      tenantId,
      connectionId,
      waId,
    });
    if (durable) return durable;

    const [latest] = await db
      .select({ ticketId: whatsappMessages.ticketId })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.tenantId, tenantId),
          eq(whatsappMessages.connectionId, connectionId),
          eq(whatsappMessages.direction, "inbound"),
          eq(whatsappMessages.fromWaId, waId),
          isNotNull(whatsappMessages.ticketId),
        ),
      )
      .orderBy(desc(whatsappMessages.createdAt))
      .limit(1);
    if (latest?.ticketId) return activeTicket(tenantId, latest.ticketId);

    // Fallback: tickets created by the legacy polling sync only have a
    // channel_messages ledger row.
    const [legacy] = await db
      .select({ ticketId: channelMessages.ticketId })
      .from(channelMessages)
      .where(
        and(
          eq(channelMessages.tenantId, tenantId),
          eq(channelMessages.connectionId, connectionId),
          eq(channelMessages.fromAddress, waId),
          isNotNull(channelMessages.ticketId),
        ),
      )
      .orderBy(desc(channelMessages.createdAt))
      .limit(1);
    if (legacy?.ticketId) return activeTicket(tenantId, legacy.ticketId);
    return null;
  },

  async findOrCreateCustomer({ tenantId, waId, customerName }) {
    const digits = normalizeDigits(waId);
    const candidates = await db
      .select({
        id: customers.id,
        name: customers.name,
        phone: customers.phone,
      })
      .from(customers)
      .where(
        and(eq(customers.tenantId, tenantId), isNotNull(customers.phone)),
      );
    const existing = candidates.find(
      (c) => normalizeDigits(c.phone ?? "") === digits,
    );
    if (existing) return { id: existing.id, name: existing.name };

    const name = (customerName?.trim() || `+${digits}`).slice(0, 200);
    const [created] = await db
      .insert(customers)
      .values({
        tenantId,
        name,
        phone: `+${digits}`.slice(0, 50),
        metadata: { whatsapp: true },
      })
      .returning({ id: customers.id, name: customers.name });
    return { id: created.id, name: created.name };
  },

  async createTicket({
    tenantId,
    connectionId,
    phoneNumberId,
    waId,
    subject,
    body,
    customerId,
    authorName,
  }) {
    const { createOrReuseWhatsAppTicket } = await import(
      "./whatsapp-active"
    );
    const result = await createOrReuseWhatsAppTicket({
      tenantId,
      connectionId,
      phoneNumberId,
      waId,
      ticket: {
        subject,
        body,
        customerId,
        authorName,
        source: "whatsapp-cloud",
        metadata: {},
      },
    });
    if (result.created) {
      // New WhatsApp ticket: run manual/round-robin routing, after-hours
      // auto-reply and supervisor alerts. Never lose the message on failure.
      try {
        const { routeNewWhatsAppTicket } = await import(
          "@/lib/services/whatsapp-routing"
        );
        await routeNewWhatsAppTicket({
          tenantId,
          connectionId,
          waId,
          ticket: {
            id: result.id,
            number: result.number,
            subject: result.subject,
            departmentId: result.departmentId,
            groupId: result.groupId,
            metadata: {
              whatsappConnectionId: connectionId,
              whatsappPhoneNumberId: phoneNumberId,
              whatsappWaId: waId,
            },
          },
        });
      } catch (error) {
        console.error("WhatsApp inbound routing failed", error);
      }
    }
    return {
      id: result.id,
      number: result.number,
      created: result.created,
      messageId: result.messageId ?? null,
    };
  },

  async addCustomerReply({ tenantId, ticketId, body, authorName }) {
    return addCustomerMessage({ tenantId, ticketId, body, authorName });
  },

  /**
   * Phase 5: record marketing consent. A whole-message STOP/UNSUBSCRIBE/OPT
   * OUT upserts the opt-out row; anything else is a no-op returning false.
   */
  async recordConsentOptOut({ tenantId, connectionId, waId, body }) {
    const { isWhatsAppOptOutMessage, recordWhatsAppOptOut } = await import(
      "@/lib/services/whatsapp-consent"
    );
    if (!isWhatsAppOptOutMessage(body)) return false;
    await recordWhatsAppOptOut({ tenantId, connectionId, waId });
    return true;
  },

  /** Phase 5: bot triage for one inbound message (never throws). */
  async botInbound({ tenantId, connectionId, ticketId, waId, body, isNewTicket }) {
    const { applyWhatsAppBotToInbound } = await import(
      "@/lib/services/whatsapp-bot"
    );
    await applyWhatsAppBotToInbound({
      tenantId,
      connectionId,
      ticketId,
      waId,
      body,
      isNewTicket,
    });
  },
};

/* -------------------------------------------------------------------------- */
/* Worker-driven processor                                                    */
/* -------------------------------------------------------------------------- */

export type WhatsAppWebhookProcessResult = WhatsAppIngestSummary & {
  eventId: string;
  status: "processed" | "ignored" | "failed";
  duplicate: boolean;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Process one stored webhook event idempotently. Called by the worker via
 * the internal endpoint; re-running a processed event is a no-op, and a
 * failed event may be retried by BullMQ until attempts are exhausted.
 */
export async function processWhatsAppWebhookEvent(
  eventId: string,
  deps: WhatsAppIngestDeps = dbWhatsAppIngestDeps,
): Promise<WhatsAppWebhookProcessResult> {
  if (!UUID_RE.test(eventId)) {
    throw new ServiceError(400, "Invalid webhook event id");
  }
  const [event] = await db
    .select()
    .from(whatsappWebhookEvents)
    .where(eq(whatsappWebhookEvents.id, eventId))
    .limit(1);
  if (!event) throw new ServiceError(404, "Webhook event not found");
  if (event.status === "processed" || event.status === "ignored") {
    return {
      ...emptySummary(),
      eventId,
      status: event.status,
      duplicate: true,
    };
  }

  const now = new Date();
  await db
    .update(whatsappWebhookEvents)
    .set({
      status: "processing",
      attempts: event.attempts + 1,
      error: null,
      updatedAt: now,
    })
    .where(eq(whatsappWebhookEvents.id, eventId));

  let parsed: ParsedWhatsAppWebhook;
  try {
    parsed = parseWhatsAppWebhook(event.rawBody);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid webhook payload";
    await db
      .update(whatsappWebhookEvents)
      .set({
        status: "failed",
        error: message.slice(0, 500),
        updatedAt: new Date(),
      })
      .where(eq(whatsappWebhookEvents.id, eventId));
    throw error;
  }

  let summary: WhatsAppIngestSummary;
  try {
    summary = await ingestWhatsAppWebhookPayload(parsed, deps, { eventId });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Webhook processing failed";
    await db
      .update(whatsappWebhookEvents)
      .set({
        status: "failed",
        error: message.slice(0, 500),
        updatedAt: new Date(),
      })
      .where(eq(whatsappWebhookEvents.id, eventId));
    throw error;
  }

  const finishedAt = new Date();
  if (summary.failed > 0) {
    const message = `${summary.failed} WhatsApp message(s) failed to process`;
    await db
      .update(whatsappWebhookEvents)
      .set({
        status: "failed",
        error: message,
        processedAt: null,
        updatedAt: finishedAt,
      })
      .where(eq(whatsappWebhookEvents.id, eventId));
    throw new ServiceError(500, message);
  }

  const ignored =
    summary.messages === 0
      ? summary.statusUpdates === 0 && summary.skipped > 0
      : summary.processed === 0 && summary.duplicates === 0;
  const status: "processed" | "ignored" = ignored ? "ignored" : "processed";
  await db
    .update(whatsappWebhookEvents)
    .set({
      status,
      error: null,
      processedAt: finishedAt,
      updatedAt: finishedAt,
    })
    .where(eq(whatsappWebhookEvents.id, eventId));

  return { ...summary, eventId, status, duplicate: false };
}

// Re-exported for tests and callers that need the raw change type.
export type { WhatsAppWebhookChange };

