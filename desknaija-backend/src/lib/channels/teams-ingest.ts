/**
 * Microsoft Teams inbound ingestion.
 *
 * Teams messages are converted to the GraphMessage shape consumed by the
 * shared `ingestMessages` pipeline, so threading, idempotency and ticket
 * creation/replies behave exactly as for email.
 */
import { eq } from "drizzle-orm";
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
  listTeamChannelMessages,
  normalizeTeamsMessage,
  resolveTeamsConfig,
  type TeamsConfig,
  type TeamsRawMessage,
} from "./teams";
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

/** Convert raw Teams messages to GraphMessages, dropping skipped ones. */
export function teamsMessagesToGraphMessages(
  messages: TeamsRawMessage[],
  ownAddresses: string[],
): GraphMessage[] {
  const out: GraphMessage[] = [];
  for (const raw of messages) {
    const normalized = normalizeTeamsMessage(raw, ownAddresses);
    if ("skip" in normalized) continue;
    out.push(normalized);
  }
  return out;
}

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
  const config = resolveTeamsConfig({
    address: connection.address,
    config: connection.config ?? {},
    secret,
  });
  if (!config) {
    const message =
      "Teams is not configured for this channel. Provide a team id (or set TEAMS_TEAM_ID).";
    await db
      .update(channelConnections)
      .set({ status: "error", lastError: message, updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id));
    throw new Error(message);
  }
  return { config };
}

/**
 * Pull the latest team channel messages for one connection, ingest them,
 * and persist sync state.
 */
export async function syncTeamsMessages(
  connectionId: string,
  deps: IngestDeps = dbIngestDeps,
  fetchImpl: typeof fetch = fetch,
): Promise<SyncResult> {
  const connection = await loadConnection(connectionId);
  if (connection.type !== "teams")
    throw new Error("Connection is not a Teams channel");
  if (connection.status === "disabled")
    throw new Error("Channel connection is disabled");

  const { config } = await resolveConnectionConfig(connection);

  const messages: TeamsRawMessage[] = [];
  let cursor: string | null = null;
  let pages = 0;
  for (;;) {
    const page = await listTeamChannelMessages(
      config,
      { limit: 100, cursor: cursor ?? undefined },
      fetchImpl,
    );
    messages.push(...page.messages);
    pages += 1;
    cursor = page.nextCursor;
    if (!cursor) break;
  }

  const graphMessages = teamsMessagesToGraphMessages(messages, [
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
