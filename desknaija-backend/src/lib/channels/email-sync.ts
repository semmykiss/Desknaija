/**
 * Inbox sync for the multi-provider email channels:
 *  - email_oauth (Microsoft 365, Google / Google Workspace, Zoho Mail)
 *  - email_imap  (IMAP inbound + SMTP outbound with an app password)
 *
 * Provider messages are normalised to the same GraphMessage-shaped objects as
 * the Graph delta pipeline, so threading, deduplication and ticket creation
 * all run through `ingestMessages`.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import { decryptSecret } from "@/lib/crypto/secrets";
import { listProviderInbox } from "./email-providers";
import { resolveFreshEmailGrant } from "./email-token";
import { fetchImapMessages, resolveImapConnectionConfig } from "./imap";
import {
  dbIngestDeps,
  ingestGraphMessages,
  ingestMessages,
  type IngestDeps,
  type SyncResult,
} from "./email-ingest";
import type { FetchLike } from "./graph";

const EMAIL_SYNC_TYPES = ["email_graph", "email_oauth", "email_imap"] as const;

async function markConnection(
  connectionId: string,
  patch: Partial<typeof channelConnections.$inferInsert>,
): Promise<void> {
  await db
    .update(channelConnections)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(channelConnections.id, connectionId));
}

/** Pull the inbox for an OAuth mailbox connection (Graph/Gmail/Zoho REST). */
export async function ingestEmailOAuthConnection(
  connectionId: string,
  deps: IngestDeps = dbIngestDeps,
  fetchImpl: FetchLike = fetch,
): Promise<SyncResult> {
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection) throw new Error("Channel connection not found");
  if (connection.type !== "email_oauth") {
    throw new Error("Connection is not an OAuth email channel");
  }
  if (connection.status === "disabled") {
    throw new Error("Channel connection is disabled");
  }

  try {
    const resolved = await resolveFreshEmailGrant(connection, fetchImpl);
    const batch = await listProviderInbox({
      provider: resolved.provider,
      config: resolved.config,
      accessToken: resolved.grant.accessToken,
      cursor: connection.deltaLink,
      accountId: resolved.accountId,
      fetchImpl,
    });
    const summary = await ingestMessages(
      {
        id: connection.id,
        tenantId: connection.tenantId,
        address: connection.address,
        config: (connection.config ?? {}) as Record<string, unknown>,
        secret: connection.secret,
      },
      batch.messages,
      deps,
      [connection.address, resolved.mailbox],
    );
    await markConnection(connection.id, {
      deltaLink: batch.cursor ?? connection.deltaLink,
      lastSyncAt: new Date(),
      lastError: null,
      status: "active",
    });
    return {
      ...summary,
      connectionId: connection.id,
      pages: 1,
      deltaLink: batch.cursor ?? connection.deltaLink,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 1000)
        : "OAuth mailbox sync failed";
    await markConnection(connection.id, {
      status: "error",
      lastError: message,
    }).catch(() => {});
    throw error;
  }
}

/** Pull the INBOX over IMAP and ingest it into tickets/replies. */
export async function ingestEmailImapConnection(
  connectionId: string,
  deps: IngestDeps = dbIngestDeps,
): Promise<SyncResult> {
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection) throw new Error("Channel connection not found");
  if (connection.type !== "email_imap") {
    throw new Error("Connection is not an IMAP email channel");
  }
  if (connection.status === "disabled") {
    throw new Error("Channel connection is disabled");
  }

  try {
    let password: string | null = null;
    if (connection.secret) {
      password = decryptSecret(connection.secret);
    }
    const resolved = resolveImapConnectionConfig(
      (connection.config ?? {}) as Record<string, unknown>,
      password,
    );
    if (!resolved.config) {
      throw new Error(resolved.error ?? "IMAP connection is not fully configured");
    }
    const batch = await fetchImapMessages(resolved.config, connection.deltaLink);
    const summary = await ingestMessages(
      {
        id: connection.id,
        tenantId: connection.tenantId,
        address: connection.address,
        config: (connection.config ?? {}) as Record<string, unknown>,
        secret: connection.secret,
      },
      batch.messages,
      deps,
      [connection.address],
    );
    await markConnection(connection.id, {
      deltaLink: batch.cursor,
      lastSyncAt: new Date(),
      lastError: null,
      status: "active",
    });
    return {
      ...summary,
      connectionId: connection.id,
      pages: 1,
      deltaLink: batch.cursor,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 1000)
        : "IMAP mailbox sync failed";
    await markConnection(connection.id, {
      status: "error",
      lastError: message,
    }).catch(() => {});
    throw error;
  }
}

/**
 * Cron entry point: sync every active email connection — legacy Graph app-only
 * mailboxes, provider OAuth mailboxes and IMAP mailboxes.
 */
export async function syncAllEmailConnections(
  fetchImpl: FetchLike = fetch,
): Promise<Record<string, SyncResult | { error: string }>> {
  const rows = await db
    .select({ id: channelConnections.id, type: channelConnections.type })
    .from(channelConnections)
    .where(
      and(
        inArray(channelConnections.type, [...EMAIL_SYNC_TYPES]),
        ne(channelConnections.status, "disabled"),
      ),
    );

  const results: Record<string, SyncResult | { error: string }> = {};
  for (const row of rows) {
    try {
      if (row.type === "email_graph") {
        results[row.id] = await ingestGraphMessages(
          row.id,
          dbIngestDeps,
          fetchImpl as typeof fetch,
        );
      } else if (row.type === "email_oauth") {
        results[row.id] = await ingestEmailOAuthConnection(
          row.id,
          dbIngestDeps,
          fetchImpl,
        );
      } else {
        results[row.id] = await ingestEmailImapConnection(row.id, dbIngestDeps);
      }
    } catch (error) {
      results[row.id] = {
        error: error instanceof Error ? error.message : "Sync failed",
      };
    }
  }
  return results;
}
