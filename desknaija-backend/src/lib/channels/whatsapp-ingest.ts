/**
 * WhatsApp Cloud inbound ingestion.
 *
 * WhatsApp messages are converted to the GraphMessage shape consumed by the
 * shared `ingestMessages` pipeline, so threading, idempotency and ticket
 * creation/replies behave exactly as for email.
 */
import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import { decryptSecret } from "@/lib/crypto/secrets";
import {
  ingestMessages,
  dbIngestDeps,
  type IngestDeps,
  type IngestSummary,
} from "./email-ingest";
import {
  resolveWhatsAppConfig,
  normalizeWhatsAppMessage,
  listWhatsAppMessages,
  type WhatsAppRawMessage,
} from "./whatsapp";
import { type GraphMessage } from "./graph";

export type IngestConnection = {
  id: string;
  tenantId: string;
  address: string;
  config: Record<string, unknown>;
  secret?: string | null;
};

export type SyncResult = IngestSummary & {
  connectionId: string;
  pages: number;
  deltaLink: string | null;
  lastSyncAt: Date;
};

/** Convert raw WhatsApp messages to GraphMessage, dropping skipped ones. */
export function whatsappMessagesToGraphMessages(
  messages: WhatsAppRawMessage[],
  ownAddresses: string[],
): GraphMessage[] {
  const out: GraphMessage[] = [];
  for (const raw of messages) {
    const normalized = normalizeWhatsAppMessage(raw, ownAddresses);
    if ("skip" in normalized) continue;
    out.push(normalized);
  }
  return out;
}

/** Load a connection row (or throw) - shared helper for sync entry points. */
async function loadConnection(connectionId: string) {
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!row) throw new Error("Channel connection not found");
  return row;
}

async function resolveConnectionConfig(
  connection: typeof channelConnections.$inferSelect,
) {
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
  const config = resolveWhatsAppConfig({
    address: connection.address,
    config: connection.config ?? {},
    secret,
  });
  if (!config) {
    const message =
      "WhatsApp is not configured for this channel. Provide phone number id and access token (or set WHATSAPP_* env vars).";
    await db
      .update(channelConnections)
      .set({ status: "error", lastError: message, updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id));
    throw new Error(message);
  }
  return { config, secret };
}

/**
 * Pull the latest WhatsApp Cloud messages for one connection, ingest them,
 * and persist sync state.
 */
export async function syncWhatsAppMessages(
  connectionId: string,
  deps: IngestDeps = dbIngestDeps,
  fetchImpl: typeof fetch = fetch,
): Promise<SyncResult> {
  const connection = await loadConnection(connectionId);
  if (connection.type !== "whatsapp")
    throw new Error("Connection is not a WhatsApp channel");
  if (connection.status === "disabled")
    throw new Error("Channel connection is disabled");

  const { config } = await resolveConnectionConfig(connection);

  const messages: WhatsAppRawMessage[] = [];
  let cursor: string | null = null;
  let pages = 0;
  // Loop over pages until no cursor remains.
  for (;;) {
    const page = await listWhatsAppMessages(
      config,
      { limit: 100, cursor: cursor ?? undefined },
      fetchImpl,
    );
    messages.push(...page.messages);
    pages += 1;
    cursor = page.nextCursor;
    if (!cursor) break;
  }

  const graphMessages = whatsappMessagesToGraphMessages(messages, [
    connection.address,
  ]);
  const summary = await ingestMessages(
    {
      id: connection.id,
      tenantId: connection.tenantId,
      address: connection.address,
      config: connection.config ?? {},
      secret: connection.secret,
    },
    graphMessages,
    deps,
    [connection.address],
  );

  await db
    .update(channelConnections)
    .set({
      lastSyncAt: new Date(),
      lastError: null,
      status: "active",
      updatedAt: new Date(),
    })
    .where(eq(channelConnections.id, connection.id));

  return {
    ...summary,
    connectionId: connection.id,
    pages,
    deltaLink: null,
    lastSyncAt: new Date(),
  };
}

/** Cron entry point: sync every active whatsapp connection. */
export async function syncAllWhatsAppConnections(
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, SyncResult | { error: string }>> {
  const rows = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.type, "whatsapp"),
        eq(channelConnections.status, "active"),
      ),
    );

  const results: Record<string, SyncResult | { error: string }> = {};
  for (const row of rows) {
    try {
      results[row.id] = await syncWhatsAppMessages(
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
