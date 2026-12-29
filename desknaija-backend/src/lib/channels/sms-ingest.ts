/**
 * SMS inbound ingestion (TextBee polling + generic gateway webhook).
 *
 * Inbound SMS messages are normalised into the GraphMessage shape consumed by
 * the shared `ingestMessages` pipeline, so idempotency, threading and ticket
 * creation/replies are identical across channels. Customer lookup uses the
 * customers.phone column (falling back to email) and tickets are created with
 * the `sms` channel value.
 */
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  channelMessages,
  customers,
  tenants,
  tickets,
} from "@/lib/db/schema";
import { decryptSecret, safeEqual } from "@/lib/crypto/secrets";
import { isFeatureEnabled } from "@/lib/features";
import { writeAudit } from "@/lib/audit";
import { createTicket } from "@/lib/services/tickets";
import { ServiceError } from "@/lib/services/errors";
import {
  dbIngestDeps,
  ingestMessages,
  type IngestConnection,
  type IngestDeps,
  type IngestSummary,
} from "./email-ingest";
import { type GraphMessage, type SkipReason } from "./graph";
import {
  isSmsChannelType,
  normalizeInboundSmsPayload,
  normalizePhone,
  phonesMatch,
  type SmsChannelType,
} from "./sms";
import {
  listTextBeeMessages,
  resolveTextBeeConfig,
  textbeeMessagesToGraphMessages,
} from "./textbee";

export type SmsOutcome =
  "created" | "reply" | "skipped" | "duplicate" | "failed";

export type SmsTicketRef = { id: string; number: number; subject: string };

export type SmsIngestResult = {
  outcome: SmsOutcome;
  reason: string | null;
  provider: SmsChannelType;
  summary: IngestSummary;
  externalId: string | null;
  ticket: SmsTicketRef | null;
  tickets: SmsTicketRef[];
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ConnectionRow = typeof channelConnections.$inferSelect;

function smsDeps(type: SmsChannelType): IngestDeps {
  return {
    ...dbIngestDeps,
    async findOrCreateCustomer({ tenantId, email, name }) {
      // In the SMS pipeline `email` carries the sender's phone/address.
      const address = email.trim();
      const normalized = normalizePhone(address) ?? address;

      const exact = await db
        .select({
          id: customers.id,
          name: customers.name,
          email: customers.email,
          phone: customers.phone,
        })
        .from(customers)
        .where(
          and(
            eq(customers.tenantId, tenantId),
            eq(customers.phone, address),
          ),
        )
        .limit(1);
      let existing:
        | {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
          }
        | undefined = exact[0];

      if (!existing) {
        const candidates = await db
          .select({
            id: customers.id,
            name: customers.name,
            email: customers.email,
            phone: customers.phone,
          })
          .from(customers)
          .where(
            and(
              eq(customers.tenantId, tenantId),
              isNotNull(customers.phone),
            ),
          );
        existing = candidates.find(
          (c) =>
            Boolean(c.phone) &&
            (c.phone === address ||
              c.phone === normalized ||
              phonesMatch(c.phone ?? "", address)),
        );
      }

      if (existing) {
        return {
          id: existing.id,
          name: existing.name,
          email: existing.email ?? address,
        };
      }
      const displayName = (name && name.trim() ? name.trim() : address).slice(
        0,
        200,
      );
      const [created] = await db
        .insert(customers)
        .values({
          tenantId,
          name: displayName,
          phone: address.slice(0, 50),
          metadata: { smsChannel: type },
        })
        .returning();
      return {
        id: created.id,
        name: created.name,
        email: created.email ?? address,
      };
    },
    async createTicket({ tenantId, subject, body, customerId, authorName }) {
      const ticket = await createTicket({
        tenantId,
        subject,
        body,
        customerId,
        channel: "sms",
        authorName,
        source: type === "textbee" ? "textbee-sms" : "sms-gateway",
      });
      return { id: ticket.id, number: ticket.number };
    },
  };
}

const SMS_DEPS: Record<SmsChannelType, IngestDeps> = {
  textbee: smsDeps("textbee"),
  sms_gateway: smsDeps("sms_gateway"),
};

function classifyOutcome(
  summary: IngestSummary,
  ledgerError?: string | null,
): { outcome: SmsOutcome; reason: string | null } {
  if (summary.failed > 0)
    return {
      outcome: "failed",
      reason: ledgerError ?? "SMS message could not be processed",
    };
  if (summary.created > 0) return { outcome: "created", reason: null };
  if (summary.replies > 0) return { outcome: "reply", reason: null };
  if ((summary.reasons.duplicate ?? 0) > 0)
    return { outcome: "duplicate", reason: "duplicate" };
  const reason =
    Object.entries(summary.reasons ?? {}).find(([, n]) => (n ?? 0) > 0)?.[0] ??
    "no_messages";
  return { outcome: "skipped", reason };
}

function mergeSkipped(
  summary: IngestSummary,
  skipped: Partial<Record<SkipReason | "invalid", number>>,
): void {
  for (const [reason, count] of Object.entries(skipped)) {
    if (!count) continue;
    summary.skipped += count;
    summary.fetched += count;
    summary.reasons[reason as keyof typeof summary.reasons] =
      (summary.reasons[reason as keyof typeof summary.reasons] ?? 0) + count;
  }
}

async function loadConnection(connectionId: string): Promise<ConnectionRow> {
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!row) throw new Error("Channel connection not found");
  return row;
}

function decryptedSecret(row: ConnectionRow): string | null {
  if (!row.secret) return null;
  try {
    return decryptSecret(row.secret);
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? error.message
        : "Could not decrypt channel secret",
    );
  }
}

// ---------------------------------------------------------------------------
// Inbound webhook ingestion
// ---------------------------------------------------------------------------

/**
 * Normalise and ingest one inbound SMS payload for a stored connection.
 * Shared by the public webhook and the in-app "Send test message" action.
 */
export async function ingestInboundSms(
  connectionId: string,
  payload: unknown,
  deps?: IngestDeps,
): Promise<SmsIngestResult> {
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection || !isSmsChannelType(connection.type)) {
    throw new ServiceError(404, "SMS channel not found");
  }
  if (connection.status === "disabled") {
    throw new ServiceError(410, "Channel connection is disabled");
  }
  const provider = connection.type;

  const normalized = normalizeInboundSmsPayload(payload, {
    connectionId: connection.id,
  });
  if (!normalized.ok) {
    throw new ServiceError(
      400,
      "SMS payload must contain a sender and message text",
    );
  }

  const ingestConnection: IngestConnection = {
    id: connection.id,
    tenantId: connection.tenantId,
    address: connection.address,
    config: (connection.config ?? {}) as Record<string, unknown>,
    secret: connection.secret,
  };

  const summary = await ingestMessages(
    ingestConnection,
    normalized.messages,
    deps ?? SMS_DEPS[provider],
    [],
  );
  mergeSkipped(summary, normalized.skipped);

  const externalIds = normalized.messages
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id));
  let ledgerError: string | null = null;
  const ledgerTicketIds: string[] = [];
  if (externalIds.length) {
    const rows = await db
      .select({
        ticketId: channelMessages.ticketId,
        status: channelMessages.status,
        error: channelMessages.error,
      })
      .from(channelMessages)
      .where(
        and(
          eq(channelMessages.tenantId, connection.tenantId),
          eq(channelMessages.connectionId, connection.id),
          inArray(channelMessages.externalId, externalIds),
        ),
      )
      .orderBy(desc(channelMessages.createdAt));
    ledgerError = rows.find((r) => r.status === "failed")?.error ?? null;
    for (const row of rows) {
      if (row.ticketId && !ledgerTicketIds.includes(row.ticketId))
        ledgerTicketIds.push(row.ticketId);
    }
  }

  const { outcome, reason } = classifyOutcome(summary, ledgerError);
  let rows: SmsTicketRef[] = [];
  if (ledgerTicketIds.length) {
    rows = await db
      .select({
        id: tickets.id,
        number: tickets.number,
        subject: tickets.subject,
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.tenantId, connection.tenantId),
          inArray(tickets.id, ledgerTicketIds),
        ),
      );
  }
  const ordered = ledgerTicketIds
    .map((id) => rows.find((r) => r.id === id))
    .filter((r): r is SmsTicketRef => Boolean(r));

  const now = new Date();
  const failure =
    outcome === "failed"
      ? (ledgerError ?? "SMS message could not be processed")
      : null;
  await db
    .update(channelConnections)
    .set({
      lastSyncAt: now,
      lastError: failure,
      status: outcome === "failed" ? "error" : "active",
      updatedAt: now,
    })
    .where(eq(channelConnections.id, connection.id));

  for (const ticket of ordered) {
    await writeAudit({
      tenantId: connection.tenantId,
      actorName: provider === "textbee" ? "textbee-sms" : "sms-gateway",
      action: "channel.sms.processed",
      entityType: "ticket",
      entityId: ticket.id,
      details: {
        connectionId: connection.id,
        provider,
        address: connection.address,
        outcome,
        subject: ticket.subject,
      },
    });
  }

  return {
    outcome,
    reason,
    provider,
    summary,
    externalId: normalized.messages[0]?.id ?? null,
    ticket: ordered[0] ?? null,
    tickets: ordered,
  };
}

/**
 * Public webhook entry point: authenticate the per-connection secret, check
 * the kill switch and channel status, then ingest. All failures throw a
 * ServiceError with an HTTP status the route maps directly.
 */
export async function receiveInboundSms(
  connectionId: string,
  providedSecret: string | null,
  payload: unknown,
): Promise<SmsIngestResult> {
  if (!UUID_RE.test(connectionId)) {
    throw new ServiceError(404, "SMS channel not found");
  }
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection || !isSmsChannelType(connection.type)) {
    throw new ServiceError(404, "SMS channel not found");
  }

  let expected: string;
  try {
    if (!connection.secret) throw new Error("missing secret");
    expected = decryptSecret(connection.secret);
  } catch {
    throw new ServiceError(500, "SMS channel is not configured");
  }
  if (!safeEqual(providedSecret?.trim(), expected)) {
    throw new ServiceError(401, "Invalid SMS webhook secret");
  }
  if (connection.status === "disabled") {
    throw new ServiceError(410, "Channel connection is disabled");
  }

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, connection.tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("sms", tenant.settings)) {
    throw new ServiceError(403, "sms flag is off");
  }

  return ingestInboundSms(connection.id, payload);
}

// ---------------------------------------------------------------------------
// TextBee polling sync
// ---------------------------------------------------------------------------

export type SmsSyncResult = IngestSummary & {
  connectionId: string;
  pages: number;
  deltaLink: string | null;
  lastSyncAt: Date;
};

const MAX_TEXTBEE_PAGES = 20;

/**
 * Pull received SMS from TextBee for one connection, ingest them, and persist
 * sync state. Throws after recording `last_error` so callers/cron can report
 * failures.
 */
export async function syncTextBeeMessages(
  connectionId: string,
  deps: IngestDeps = SMS_DEPS.textbee,
  fetchImpl: typeof fetch = fetch,
): Promise<SmsSyncResult> {
  const connection = await loadConnection(connectionId);
  if (connection.type !== "textbee")
    throw new Error("Connection is not a TextBee SMS channel");
  if (connection.status === "disabled")
    throw new Error("Channel connection is disabled");

  let secret: string | null = null;
  try {
    secret = decryptedSecret(connection);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Could not decrypt channel secret";
    await db
      .update(channelConnections)
      .set({ status: "error", lastError: message, updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id));
    throw new Error(message);
  }

  const config = resolveTextBeeConfig({
    address: connection.address,
    config: (connection.config ?? {}) as Record<string, unknown>,
    secret,
  });
  if (!config) {
    const message =
      "TextBee is not configured for this channel. Provide a device id and API key (or set TEXTBEE_DEVICE_ID and TEXTBEE_API_KEY).";
    await db
      .update(channelConnections)
      .set({ status: "error", lastError: message, updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id));
    throw new Error(message);
  }

  try {
    const rawMessages = [];
    let page = 1;
    let pages = 0;
    for (;;) {
      const result = await listTextBeeMessages(
        config,
        { direction: "received", page, limit: 100 },
        fetchImpl,
      );
      rawMessages.push(...result.messages);
      pages += 1;
      if (!result.hasMore || page >= MAX_TEXTBEE_PAGES) break;
      page += 1;
    }

    const converted = textbeeMessagesToGraphMessages(rawMessages, [
      connection.address,
    ]);
    const summary = await ingestMessages(
      {
        id: connection.id,
        tenantId: connection.tenantId,
        address: connection.address,
        config: (connection.config ?? {}) as Record<string, unknown>,
        secret: connection.secret,
      },
      converted.messages,
      deps,
      [connection.address],
    );
    mergeSkipped(summary, converted.skipped);

    const now = new Date();
    await db
      .update(channelConnections)
      .set({
        lastSyncAt: now,
        lastError: null,
        status: "active",
        updatedAt: now,
      })
      .where(eq(channelConnections.id, connection.id));

    return {
      ...summary,
      connectionId: connection.id,
      pages,
      deltaLink: null,
      lastSyncAt: now,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message.slice(0, 1000) : "SMS sync failed";
    await db
      .update(channelConnections)
      .set({ status: "error", lastError: message, updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id));
    throw error;
  }
}

/** Cron entry point: sync every active TextBee connection. */
export async function syncAllSmsConnections(
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, SmsSyncResult | { error: string }>> {
  const rows = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.type, "textbee"),
        eq(channelConnections.status, "active"),
      ),
    );

  const results: Record<string, SmsSyncResult | { error: string }> = {};
  for (const row of rows) {
    try {
      results[row.id] = await syncTextBeeMessages(
        row.id,
        SMS_DEPS.textbee,
        fetchImpl,
      );
    } catch (error) {
      results[row.id] = {
        error: error instanceof Error ? error.message : "Sync failed",
      };
    }
  }
  return results;
}

export type { GraphMessage };
