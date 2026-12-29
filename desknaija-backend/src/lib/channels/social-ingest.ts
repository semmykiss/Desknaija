/**
 * Inbound social channel ingestion (Facebook Pages, Instagram Business, X).
 *
 * Providers deliver webhooks to one deployment-level endpoint per provider
 * (Meta signs with META_APP_SECRET, X with X_CONSUMER_SECRET). Each entry is
 * routed by provider account id to the tenant connection created through
 * OAuth, then normalised into the shared GraphMessage shape and pushed
 * through `ingestMessages`, so idempotency, threading, customer lookup and
 * ticket creation match the email and WhatsApp channels.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  channelMessages,
  tenants,
  tickets,
} from "@/lib/db/schema";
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
import { parseInboundBody } from "./email-inbound";
import {
  isSocialChannelType,
  socialPayloadToGraphMessages,
  verifyMetaChallenge,
  verifyMetaSignature,
  verifyXSignature,
  xWebhookCrcResponse,
  type SocialPlatform,
} from "./social";
import {
  resolveMetaOAuthConfig,
  resolveXOAuthConfig,
} from "@/lib/services/provider-apps";

export type SocialOutcome =
  "created" | "reply" | "skipped" | "duplicate" | "failed";

export type SocialTicketRef = { id: string; number: number; subject: string };

export type SocialIngestResult = {
  outcome: SocialOutcome;
  reason: string | null;
  platform: SocialPlatform;
  summary: IngestSummary;
  ticket: SocialTicketRef | null;
  tickets: SocialTicketRef[];
};

function socialDeps(platform: SocialPlatform): IngestDeps {
  return {
    ...dbIngestDeps,
    async createTicket({ tenantId, subject, body, customerId, authorName }) {
      const ticket = await createTicket({
        tenantId,
        subject,
        body,
        customerId,
        channel: platform,
        authorName,
        source: `${platform}-social`,
      });
      return { id: ticket.id, number: ticket.number };
    },
  };
}

const SOCIAL_DEPS: Record<SocialPlatform, IngestDeps> = {
  facebook: socialDeps("facebook"),
  instagram: socialDeps("instagram"),
  x: socialDeps("x"),
};

function classifyOutcome(
  summary: IngestSummary,
  ledgerError?: string | null,
): {
  outcome: SocialOutcome;
  reason: string | null;
} {
  if (summary.failed > 0)
    return {
      outcome: "failed",
      reason: ledgerError ?? "Social message could not be processed",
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

type ConnectionRow = typeof channelConnections.$inferSelect;

function ownAccountIds(connection: ConnectionRow): string[] {
  const config = (connection.config ?? {}) as Record<string, unknown>;
  return [
    connection.address,
    typeof config.accountId === "string" ? config.accountId : "",
    typeof config.pageId === "string" ? config.pageId : "",
  ]
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * Normalise and ingest one social webhook payload for a stored connection.
 * Shared by the public webhooks and the in-app "Send test message" action.
 */
export async function ingestSocialPayload(
  connectionId: string,
  payload: unknown,
  deps?: IngestDeps,
): Promise<SocialIngestResult> {
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection || !isSocialChannelType(connection.type)) {
    throw new ServiceError(404, "Social channel not found");
  }
  if (connection.status === "disabled") {
    throw new ServiceError(410, "Channel connection is disabled");
  }
  const platform = connection.type;

  const conversion = socialPayloadToGraphMessages(
    platform,
    payload,
    ownAccountIds(connection),
  );
  const ingestConnection: IngestConnection = {
    id: connection.id,
    tenantId: connection.tenantId,
    address: connection.address,
    config: (connection.config ?? {}) as Record<string, unknown>,
    secret: connection.secret,
  };

  const summary = await ingestMessages(
    ingestConnection,
    conversion.messages,
    deps ?? SOCIAL_DEPS[platform],
    [],
  );
  for (const [reason, count] of Object.entries(conversion.skipped)) {
    if (!count) continue;
    summary.skipped += count;
    summary.fetched += count;
    summary.reasons[reason as keyof typeof summary.reasons] =
      (summary.reasons[reason as keyof typeof summary.reasons] ?? 0) + count;
  }

  const externalIds = conversion.messages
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
  let rows: SocialTicketRef[] = [];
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
    .filter((r): r is SocialTicketRef => Boolean(r));

  const now = new Date();
  const failure =
    outcome === "failed"
      ? (ledgerError ?? "Social message could not be processed")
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
      actorName: `${platform}-webhook`,
      action: "channel.social.processed",
      entityType: "ticket",
      entityId: ticket.id,
      details: {
        connectionId: connection.id,
        platform,
        address: connection.address,
        outcome,
        subject: ticket.subject,
      },
    });
  }

  return {
    outcome,
    reason,
    platform,
    summary,
    ticket: ordered[0] ?? null,
    tickets: ordered,
  };
}

async function tenantFlagEnabled(tenantId: string): Promise<boolean> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return Boolean(tenant && isFeatureEnabled("socialChannels", tenant.settings));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

async function socialConnections(
  platform: SocialPlatform,
): Promise<ConnectionRow[]> {
  return db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.type, platform));
}

function connectionOwnIds(row: ConnectionRow): Set<string> {
  const config = (row.config ?? {}) as Record<string, unknown>;
  return new Set(
    [
      row.address,
      typeof config.accountId === "string" ? config.accountId : "",
      typeof config.pageId === "string" ? config.pageId : "",
    ]
      .map((v) => v.trim())
      .filter(Boolean),
  );
}

export type SocialWebhookResult = {
  result: SocialIngestResult;
  connectionId: string;
  tenantId: string;
};

/**
 * Public Meta webhook (Facebook Pages + Instagram Business). The deployment
 * app secret authenticates the raw body; entries are then fanned out to every
 * active tenant connection whose provider account id matches.
 */
export async function receiveMetaWebhook(
  rawBody: string,
  signatureHeader: string | null | undefined,
): Promise<SocialWebhookResult[]> {
  const config = await resolveMetaOAuthConfig();
  if (!config.appSecret)
    throw new ServiceError(503, "Meta app secret is not configured");
  if (!verifyMetaSignature(rawBody, signatureHeader, config.appSecret)) {
    throw new ServiceError(401, "Invalid Meta webhook signature");
  }
  const payload = parseInboundBody(rawBody);
  const root = asRecord(payload);
  if (!root)
    throw new ServiceError(400, "Social webhook payload must be a JSON object");

  const object = str(root.object)?.toLowerCase();
  const platform: SocialPlatform =
    object === "instagram" ? "instagram" : "facebook";
  if (object && object !== "page" && object !== "instagram") return [];

  const entries = asArray(root.entry);
  if (!entries.length) return [];

  const rows = await socialConnections(platform);
  const results: SocialWebhookResult[] = [];
  for (const row of rows) {
    if (row.status === "disabled") continue;
    const own = connectionOwnIds(row);
    const matched = entries.filter((entry) => {
      const entryId = str(asRecord(entry)?.id);
      return Boolean(entryId && own.has(entryId));
    });
    if (!matched.length) continue;
    if (!(await tenantFlagEnabled(row.tenantId))) continue;
    const result = await ingestSocialPayload(row.id, {
      ...root,
      entry: matched,
    });
    results.push({ result, connectionId: row.id, tenantId: row.tenantId });
  }
  return results;
}

/** Public X Account Activity webhook, authenticated with X_CONSUMER_SECRET. */
export async function receiveXWebhook(
  rawBody: string,
  signatureHeader: string | null | undefined,
): Promise<SocialWebhookResult[]> {
  const config = await resolveXOAuthConfig();
  if (!config.consumerSecret)
    throw new ServiceError(503, "X consumer secret is not configured");
  if (!verifyXSignature(rawBody, signatureHeader, config.consumerSecret)) {
    throw new ServiceError(401, "Invalid X webhook signature");
  }
  const payload = parseInboundBody(rawBody);
  const root = asRecord(payload);
  if (!root)
    throw new ServiceError(400, "Social webhook payload must be a JSON object");

  const forUserId = str(root.for_user_id);
  if (!forUserId) return [];

  const rows = await socialConnections("x");
  const results: SocialWebhookResult[] = [];
  for (const row of rows) {
    if (row.status === "disabled") continue;
    if (!connectionOwnIds(row).has(forUserId)) continue;
    if (!(await tenantFlagEnabled(row.tenantId))) continue;
    const result = await ingestSocialPayload(row.id, root);
    results.push({ result, connectionId: row.id, tenantId: row.tenantId });
  }
  return results;
}

export type SocialVerification = {
  status: number;
  contentType: "text/plain" | "application/json";
  body: string;
};

/** GET handshake for the deployment-level Meta webhook. */
export async function verifyMetaWebhook(
  params: URLSearchParams,
): Promise<SocialVerification> {
  const config = await resolveMetaOAuthConfig();
  if (!config.verifyToken) {
    return {
      status: 503,
      contentType: "text/plain",
      body: "Meta webhook verify token is not configured",
    };
  }
  const result = verifyMetaChallenge(params, config.verifyToken);
  if (result.ok)
    return { status: 200, contentType: "text/plain", body: result.challenge };
  return {
    status: 403,
    contentType: "text/plain",
    body: "Verification failed",
  };
}

/** GET CRC handshake for the deployment-level X webhook. */
export async function verifyXWebhook(
  params: URLSearchParams,
): Promise<SocialVerification> {
  const crcToken = params.get("crc_token");
  if (!crcToken)
    return {
      status: 400,
      contentType: "text/plain",
      body: "Missing crc_token",
    };
  const config = await resolveXOAuthConfig();
  if (!config.consumerSecret) {
    return {
      status: 503,
      contentType: "text/plain",
      body: "X consumer secret is not configured",
    };
  }
  return {
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      response_token: xWebhookCrcResponse(crcToken, config.consumerSecret),
    }),
  };
}
