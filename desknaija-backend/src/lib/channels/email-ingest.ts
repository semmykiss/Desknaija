/**
 * Inbound email ingestion for Graph mailboxes.
 *
 * The pipeline is deliberately split into a pure orchestration function with
 * injected side effects (`ingestMessages`) and the real DB/Graph wiring
 * (`ingestGraphMessages`), so threading, idempotency and skip rules can be
 * unit-tested without a mailbox.
 *
 * Thread matching:
 *  1. In-Reply-To / References → an existing channel_messages.internet_message_id
 *  2. Graph conversationId → the last ticket seen on that conversation
 *  3. otherwise → a new ticket
 */
import { and, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  channelMessages,
  customers,
} from "@/lib/db/schema";
import { decryptSecret } from "@/lib/crypto/secrets";
import {
  listGraphDelta,
  normalizeGraphMessage,
  resolveGraphConfig,
  threadCandidateIds,
  threadParentId,
  type GraphMessage,
  type NormalizedInboundMessage,
  type SkipReason,
} from "./graph";
import { createTicket, addCustomerMessage } from "@/lib/services/tickets";

export type IngestConnection = {
  id: string;
  tenantId: string;
  address: string;
  config: Record<string, unknown>;
  secret?: string | null;
};

export type IngestSummary = {
  fetched: number;
  processed: number;
  created: number;
  replies: number;
  skipped: number;
  failed: number;
  reasons: Partial<Record<SkipReason | "duplicate" | "error", number>>;
};

export type IngestDeps = {
  findTicketForMessage: (args: {
    tenantId: string;
    connectionId: string;
    conversationId: string | null;
    parentMessageId: string | null;
    /** In-Reply-To + References ids, most specific first (older callers may omit). */
    candidateMessageIds?: string[];
  }) => Promise<string | null>;
  /** Insert a processing row; false means the message was already ingested. */
  claimMessage: (args: {
    tenantId: string;
    connectionId: string;
    message: NormalizedInboundMessage;
  }) => Promise<boolean>;
  completeMessage: (args: {
    tenantId: string;
    connectionId: string;
    externalId: string;
    ticketId: string | null;
    status: "processed" | "failed";
    error?: string | null;
  }) => Promise<void>;
  findOrCreateCustomer: (args: {
    tenantId: string;
    email: string;
    name: string | null;
  }) => Promise<{ id: string; name: string; email: string }>;
  createTicket: (args: {
    tenantId: string;
    subject: string;
    body: string;
    customerId: string;
    authorName: string;
    /** Cc addresses observed on the inbound mail (requester excluded). */
    ccs?: string[];
  }) => Promise<{ id: string; number: number }>;
  addCustomerReply: (args: {
    tenantId: string;
    ticketId: string;
    body: string;
    authorName: string;
    /** To / Cc addresses observed on the inbound reply. */
    toAddresses?: string[];
    ccAddresses?: string[];
  }) => Promise<unknown>;
};

function emptySummary(): IngestSummary {
  return {
    fetched: 0,
    processed: 0,
    created: 0,
    replies: 0,
    skipped: 0,
    failed: 0,
    reasons: {},
  };
}

function bump(
  summary: IngestSummary,
  reason: SkipReason | "duplicate" | "error",
) {
  summary.reasons[reason] = (summary.reasons[reason] ?? 0) + 1;
}

/** Pure-ish orchestration: every side effect goes through `deps`. */
export async function ingestMessages(
  connection: IngestConnection,
  messages: GraphMessage[],
  deps: IngestDeps,
  ownAddresses: string[] = [connection.address],
): Promise<IngestSummary> {
  const summary = emptySummary();
  summary.fetched = messages.length;

  for (const raw of messages) {
    const normalized = normalizeGraphMessage(raw, ownAddresses);
    if (!normalized.ok) {
      summary.skipped += 1;
      bump(summary, normalized.reason);
      continue;
    }
    const message = normalized.message;

    const claimed = await deps.claimMessage({
      tenantId: connection.tenantId,
      connectionId: connection.id,
      message,
    });
    if (!claimed) {
      summary.skipped += 1;
      bump(summary, "duplicate");
      continue;
    }

    try {
      const parentMessageId = threadParentId(message);
      const existingTicketId = await deps.findTicketForMessage({
        tenantId: connection.tenantId,
        connectionId: connection.id,
        conversationId: message.conversationId,
        parentMessageId,
        candidateMessageIds: threadCandidateIds(message),
      });

      if (existingTicketId) {
        await deps.addCustomerReply({
          tenantId: connection.tenantId,
          ticketId: existingTicketId,
          body: message.body,
          authorName: message.fromName || message.fromAddress,
          toAddresses: message.toAddresses,
          ccAddresses: message.ccAddresses,
        });
        await deps.completeMessage({
          tenantId: connection.tenantId,
          connectionId: connection.id,
          externalId: message.externalId,
          ticketId: existingTicketId,
          status: "processed",
        });
        summary.replies += 1;
      } else {
        const customer = await deps.findOrCreateCustomer({
          tenantId: connection.tenantId,
          email: message.fromAddress,
          name: message.fromName,
        });
        const ticket = await deps.createTicket({
          tenantId: connection.tenantId,
          subject: message.subject,
          body: message.body,
          customerId: customer.id,
          authorName: customer.name || message.fromAddress,
          // Keep the inbound Cc list on the ticket so Reply All can use it.
          ccs: message.ccAddresses.filter(
            (address) => address !== message.fromAddress,
          ),
        });
        await deps.completeMessage({
          tenantId: connection.tenantId,
          connectionId: connection.id,
          externalId: message.externalId,
          ticketId: ticket.id,
          status: "processed",
        });
        summary.created += 1;
      }
      summary.processed += 1;
    } catch (error) {
      summary.failed += 1;
      bump(summary, "error");
      await deps
        .completeMessage({
          tenantId: connection.tenantId,
          connectionId: connection.id,
          externalId: message.externalId,
          ticketId: null,
          status: "failed",
          error:
            error instanceof Error
              ? error.message.slice(0, 500)
              : "Unknown ingest error",
        })
        .catch(() => {});
    }
  }

  return summary;
}

// ---------------------------------------------------------------------------
// Production dependencies
// ---------------------------------------------------------------------------

export const dbIngestDeps: IngestDeps = {
  async findTicketForMessage({
    tenantId,
    connectionId,
    conversationId,
    parentMessageId,
    candidateMessageIds,
  }) {
    const candidates = [
      ...new Set(
        [parentMessageId, ...(candidateMessageIds ?? [])].filter(
          (v): v is string => Boolean(v),
        ),
      ),
    ];
    if (candidates.length) {
      const rows = await db
        .select({
          ticketId: channelMessages.ticketId,
          internetMessageId: channelMessages.internetMessageId,
        })
        .from(channelMessages)
        .where(
          and(
            eq(channelMessages.tenantId, tenantId),
            inArray(channelMessages.internetMessageId, candidates),
            isNotNull(channelMessages.ticketId),
          ),
        )
        .orderBy(desc(channelMessages.createdAt));
      // Honour candidate priority (In-Reply-To first, then newest reference).
      for (const id of candidates) {
        const match = rows.find(
          (r) => r.internetMessageId === id && r.ticketId,
        );
        if (match?.ticketId) return match.ticketId;
      }
    }
    if (conversationId) {
      const [byConversation] = await db
        .select({ ticketId: channelMessages.ticketId })
        .from(channelMessages)
        .where(
          and(
            eq(channelMessages.tenantId, tenantId),
            eq(channelMessages.connectionId, connectionId),
            eq(channelMessages.conversationId, conversationId),
            isNotNull(channelMessages.ticketId),
          ),
        )
        .orderBy(desc(channelMessages.createdAt))
        .limit(1);
      if (byConversation?.ticketId) return byConversation.ticketId;
    }
    return null;
  },

  async claimMessage({ tenantId, connectionId, message }) {
    const inserted = await db
      .insert(channelMessages)
      .values({
        tenantId,
        connectionId,
        externalId: message.externalId,
        internetMessageId: message.internetMessageId,
        conversationId: message.conversationId,
        direction: "inbound",
        fromAddress: message.fromAddress,
        subject: message.subject.slice(0, 400),
        toAddresses: message.toAddresses,
        ccAddresses: message.ccAddresses,
        status: "processing",
        receivedAt: message.receivedAt,
      })
      .onConflictDoNothing()
      .returning({ id: channelMessages.id });
    return inserted.length > 0;
  },

  async completeMessage({
    tenantId,
    connectionId,
    externalId,
    ticketId,
    status,
    error,
  }) {
    await db
      .update(channelMessages)
      .set({ ticketId, status, error: error ?? null })
      .where(
        and(
          eq(channelMessages.tenantId, tenantId),
          eq(channelMessages.connectionId, connectionId),
          eq(channelMessages.externalId, externalId),
        ),
      );
  },

  async findOrCreateCustomer({ tenantId, email, name }) {
    const [existing] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.tenantId, tenantId), eq(customers.email, email)))
      .limit(1);
    if (existing)
      return {
        id: existing.id,
        name: existing.name,
        email: existing.email ?? email,
      };
    const [created] = await db
      .insert(customers)
      .values({ tenantId, name: name || email.split("@")[0], email })
      .returning();
    return {
      id: created.id,
      name: created.name,
      email: created.email ?? email,
    };
  },

  async createTicket({ tenantId, subject, body, customerId, authorName, ccs }) {
    const ticket = await createTicket({
      tenantId,
      subject,
      body,
      customerId,
      channel: "email",
      authorName,
      source: "graph-email",
      ccs,
    });
    return { id: ticket.id, number: ticket.number };
  },

  async addCustomerReply({
    tenantId,
    ticketId,
    body,
    authorName,
    toAddresses,
    ccAddresses,
  }) {
    return addCustomerMessage({
      tenantId,
      ticketId,
      body,
      authorName,
      toAddresses,
      ccAddresses,
    });
  },
};

// ---------------------------------------------------------------------------
// Graph sync
// ---------------------------------------------------------------------------

export type SyncResult = IngestSummary & {
  connectionId: string;
  pages: number;
  deltaLink: string | null;
};

/**
 * Pull the inbox delta for one connection, ingest it, and persist sync state.
 * Throws after recording `last_error` so callers/cron can report failures.
 */
export async function ingestGraphMessages(
  connectionId: string,
  deps: IngestDeps = dbIngestDeps,
  fetchImpl: typeof fetch = fetch,
): Promise<SyncResult> {
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection) throw new Error("Channel connection not found");
  if (connection.type !== "email_graph")
    throw new Error("Connection is not a Microsoft Graph email channel");
  if (connection.status === "disabled")
    throw new Error("Channel connection is disabled");

  let secret: string | null = null;
  if (connection.secret) {
    try {
      secret = decryptSecret(connection.secret);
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
  }

  const config = resolveGraphConfig({
    address: connection.address,
    config: connection.config ?? {},
    secret,
  });
  if (!config) {
    const message =
      "Graph is not configured for this channel. Provide tenant id, client id, client secret and mailbox (or set GRAPH_* env vars).";
    await db
      .update(channelConnections)
      .set({ status: "error", lastError: message, updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id));
    throw new Error(message);
  }

  try {
    const delta = await listGraphDelta(config, connection.deltaLink, fetchImpl);
    const summary = await ingestMessages(
      {
        id: connection.id,
        tenantId: connection.tenantId,
        address: connection.address,
        config: connection.config ?? {},
        secret: connection.secret,
      },
      delta.messages,
      deps,
      [connection.address, config.mailbox],
    );

    await db
      .update(channelConnections)
      .set({
        deltaLink: delta.deltaLink ?? connection.deltaLink,
        lastSyncAt: new Date(),
        lastError: null,
        status: "active",
        updatedAt: new Date(),
      })
      .where(eq(channelConnections.id, connection.id));

    return {
      ...summary,
      connectionId: connection.id,
      pages: delta.pages,
      deltaLink: delta.deltaLink,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 1000)
        : "Graph sync failed";
    await db
      .update(channelConnections)
      .set({ status: "error", lastError: message, updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id));
    throw error;
  }
}

/** Cron entry point: sync every active email_graph connection. */
export async function syncAllGraphConnections(
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, SyncResult | { error: string }>> {
  const rows = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.type, "email_graph"),
        ne(channelConnections.status, "disabled"),
      ),
    );

  const results: Record<string, SyncResult | { error: string }> = {};
  for (const row of rows) {
    try {
      results[row.id] = await ingestGraphMessages(
        row.id,
        dbIngestDeps,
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
