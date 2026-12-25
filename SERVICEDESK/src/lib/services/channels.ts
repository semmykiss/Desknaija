/**
 * Channel connection service (Phase 2a).
 *
 * Connections are tenant-level configuration. Secrets are encrypted before
 * storage and never serialized back to clients. Every mutation is audited.
 */
import { and, eq, isNotNull, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { channelConnections, tenants } from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { hasPermission, hasTenantScope, type Actor } from "@/lib/authz/policy";
import { isFeatureEnabled, type FeatureFlag } from "@/lib/features";
import {
  decryptSecret,
  encryptSecret,
  encryptionConfigured,
  randomToken,
  safeEqual,
  secretHint,
} from "@/lib/crypto/secrets";
import {
  createGraphSubscription,
  deleteGraphSubscription,
  resolveGraphConfig,
  renewGraphSubscription,
} from "@/lib/channels/graph";
import { ingestGraphMessages, type SyncResult, type IngestSummary } from "@/lib/channels/email-ingest";
import {
  EMAIL_INBOUND_TYPE,
  ingestInboundEmail,
  type InboundIngestResult,
} from "@/lib/channels/email-inbound";
import { syncWhatsAppMessages } from "@/lib/channels/whatsapp-ingest";
import { syncTeamsMessages } from "@/lib/channels/teams-ingest";
import { ServiceError } from "./errors";

const GRAPH = "email_graph" as const;
const WHATSAPP = "whatsapp" as const;
const TEAMS = "teams" as const;
const EMAIL_INBOUND = EMAIL_INBOUND_TYPE;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9][0-9\s().-]{6,18}$/;
const TEAMS_ID_RE = /^team:/;

const CHANNEL_TYPES = [GRAPH, WHATSAPP, TEAMS, EMAIL_INBOUND] as const;
type ChannelType = (typeof CHANNEL_TYPES)[number];

const TYPE_FEATURE_FLAG: Record<ChannelType, FeatureFlag> = {
  email_graph: "emailGraph",
  whatsapp: "whatsapp",
  teams: "teams",
  email_inbound: "emailInbound",
};

/** Public webhook URL for an inbound-email connection (set INBOUND_EMAIL_URL to override). */
export function inboundEmailWebhookUrl(connectionId: string, env: Record<string, string | undefined> = process.env): string {
  const base = env.INBOUND_EMAIL_URL?.trim() || env.NEXTAUTH_URL?.trim() || "http://localhost:3000";
  const path = env.INBOUND_EMAIL_URL?.trim() ? `/${connectionId}` : `/api/inbound/email/${connectionId}`;
  return `${base.replace(/\/+$/, "")}${path}`;
}

export type ConnectionView = {
  id: string;
  type: string;
  name: string;
  address: string;
  status: string;
  config: Record<string, unknown>;
  hasSecret: boolean;
  credentialSource: "connection" | "environment" | "missing";
  clientState: string | null;
  subscriptionId: string | null;
  subscriptionExpiresAt: string | null;
  webhookUrl: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  /** Plaintext inbound-email webhook secret. Returned only once on create/rotate. */
  webhookSecret?: string | null;
};

type ConnectionRow = typeof channelConnections.$inferSelect;

export function serializeConnection(row: ConnectionRow): ConnectionView {
  const config = (row.config ?? {}) as Record<string, unknown>;
  const envConfigured = Boolean(
    process.env.GRAPH_TENANT_ID && process.env.GRAPH_CLIENT_ID && process.env.GRAPH_CLIENT_SECRET
  );
  const connectionConfigured = Boolean(
    row.secret &&
      ((row.type === GRAPH && config.tenantId && config.clientId) ||
        (row.type === WHATSAPP && typeof config.phoneNumberId === "string") ||
        (row.type === TEAMS && typeof config.teamId === "string") ||
        row.type === EMAIL_INBOUND)
  );
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    address: row.address,
    status: row.status,
    config: {
      tenantId: typeof config.tenantId === "string" ? config.tenantId : null,
      clientId: typeof config.clientId === "string" ? config.clientId : null,
      phoneNumberId: typeof config.phoneNumberId === "string" ? config.phoneNumberId : null,
      teamId: typeof config.teamId === "string" ? config.teamId : null,
      channelId: typeof config.channelId === "string" ? config.channelId : null,
    },
    hasSecret: Boolean(row.secret),
    credentialSource: connectionConfigured ? "connection" : envConfigured ? "environment" : "missing",
    clientState: row.clientState,
    subscriptionId: row.subscriptionId,
    subscriptionExpiresAt: row.subscriptionExpiresAt ? new Date(row.subscriptionExpiresAt).toISOString() : null,
    webhookUrl: row.type === EMAIL_INBOUND ? inboundEmailWebhookUrl(row.id) : null,
    lastSyncAt: row.lastSyncAt ? new Date(row.lastSyncAt).toISOString() : null,
    lastError: row.lastError,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function requireChannelPermission(actor: Actor, permission: "channel.view" | "channel.manage") {
  if (!hasPermission(actor, permission)) {
    throw new ServiceError(403, `Missing permission: ${permission}`);
  }
}

async function requireChannelFeatureEnabled(tenantId: string, type: ChannelType) {
  const flag = TYPE_FEATURE_FLAG[type];
  if (!flag) throw new ServiceError(400, `Unsupported channel type: ${type}`);
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled(flag, tenant.settings)) {
    throw new ServiceError(403, `${flag} flag is off`);
  }
}

export async function listChannelConnections(actor: Actor): Promise<ConnectionView[]> {
  requireChannelPermission(actor, "channel.view");
  const rows = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.tenantId, actor.tenantId))
    .orderBy(channelConnections.createdAt);
  return rows.map(serializeConnection);
}

export async function getChannelConnection(actor: Actor, id: string): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.view");
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  return serializeConnection(row);
}

const createSchema = z.union([
  z.object({
    type: z.literal(GRAPH),
    name: z.string().min(2).max(150),
    address: z.string().min(3).max(320).regex(EMAIL_RE, "Enter a valid mailbox address"),
    config: z
      .object({
        tenantId: z.string().max(200).optional().nullable(),
        clientId: z.string().max(200).optional().nullable(),
      })
      .optional(),
    secret: z.string().max(1000).optional(),
  }),
  z.object({
    type: z.literal(WHATSAPP),
    name: z.string().min(2).max(150),
    address: z.string().min(3).max(320).regex(PHONE_RE, "Enter a valid phone number"),
    config: z.object({
      phoneNumberId: z.string().min(1).max(200),
    }),
    secret: z.string().min(1).max(1000),
  }),
  z.object({
    type: z.literal(TEAMS),
    name: z.string().min(2).max(150),
    address: z.string().min(1).max(320).regex(TEAMS_ID_RE, "Enter a valid team id (team:...)"),
    config: z.object({
      teamId: z.string().min(1).max(200),
      channelId: z.string().max(200).optional(),
    }),
    secret: z.string().max(1000).optional(),
  }),
  z.object({
    type: z.literal(EMAIL_INBOUND),
    name: z.string().min(2).max(150),
    address: z.string().min(3).max(320).regex(EMAIL_RE, "Enter a valid inbound mailbox address"),
    config: z.object({}).optional(),
    /** Optional webhook secret. When omitted a strong secret is generated and shown once. */
    secret: z.string().min(8).max(1000).optional(),
  }),
]);

export async function createChannelConnection(actor: Actor, body: unknown): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) throw new ServiceError(400, parsed.error.issues[0]?.message ?? "Invalid channel");
  const input = parsed.data;
  const type = input.type;
  await requireChannelFeatureEnabled(actor.tenantId, type);

  let secret: string | null = null;
  let plainSecret: string | null = input.secret?.trim() || null;
  if (type === EMAIL_INBOUND && !plainSecret) {
    plainSecret = `inb_${randomToken(24)}`;
  }
  if (plainSecret) {
    if (!encryptionConfigured()) {
      throw new ServiceError(
        503,
        "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely"
      );
    }
    secret = encryptSecret(plainSecret);
  }

  const address = input.address.trim().toLowerCase();
  const config =
    type === GRAPH
      ? {
          tenantId: input.config?.tenantId?.trim() || undefined,
          clientId: input.config?.clientId?.trim() || undefined,
        }
      : type === WHATSAPP
        ? { phoneNumberId: input.config.phoneNumberId.trim() }
        : type === TEAMS
          ? { teamId: input.config.teamId.trim(), channelId: input.config.channelId?.trim() || null }
          : {};

  try {
    const [row] = await db
      .insert(channelConnections)
      .values({
        tenantId: actor.tenantId,
        type,
        name: input.name.trim(),
        address,
        status: "active",
        config,
        secret,
        clientState: randomToken(),
        createdBy: actor.userId,
      })
      .returning();

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "channel.created",
      entityType: "channel_connection",
      entityId: row.id,
      details: { type: input.type, address },
    });
    const view = serializeConnection(row);
    if (type === EMAIL_INBOUND) {
      // The webhook secret is shown once at creation, never listed again.
      return { ...view, webhookSecret: plainSecret };
    }
    return view;
  } catch (error) {
    if (error instanceof Error && /duplicate key|unique/i.test(error.message)) {
      throw new ServiceError(409, "A channel for that mailbox already exists");
    }
    throw error;
  }
}

const updateSchema = z.union([
  z.object({
    name: z.string().min(2).max(150).optional(),
    address: z.string().min(3).max(320).regex(EMAIL_RE, "Enter a valid mailbox address").optional(),
    status: z.enum(["active", "disabled"]).optional(),
    config: z
      .object({
        tenantId: z.string().max(200).optional().nullable(),
        clientId: z.string().max(200).optional().nullable(),
      })
      .optional(),
    secret: z.string().max(1000).optional(),
    clearSecret: z.boolean().optional(),
  }),
  z.object({
    name: z.string().min(2).max(150).optional(),
    address: z.string().min(3).max(320).regex(PHONE_RE, "Enter a valid phone number").optional(),
    status: z.enum(["active", "disabled"]).optional(),
    config: z.object({
      phoneNumberId: z.string().min(1).max(200).optional(),
    }),
    secret: z.string().max(1000).optional(),
    clearSecret: z.boolean().optional(),
  }),
  z.object({
    name: z.string().min(2).max(150).optional(),
    address: z.string().min(1).max(320).regex(TEAMS_ID_RE, "Enter a valid team id (team:...)").optional(),
    status: z.enum(["active", "disabled"]).optional(),
    config: z.object({
      teamId: z.string().min(1).max(200).optional(),
      channelId: z.string().max(200).optional(),
    }),
    secret: z.string().max(1000).optional(),
    clearSecret: z.boolean().optional(),
  }),
  z.object({
    name: z.string().min(2).max(150).optional(),
    address: z.string().min(3).max(320).regex(EMAIL_RE, "Enter a valid inbound mailbox address").optional(),
    status: z.enum(["active", "disabled"]).optional(),
    config: z.object({}).optional(),
    secret: z.string().min(8).max(1000).optional(),
    clearSecret: z.boolean().optional(),
  }),
]);

export async function updateChannelConnection(actor: Actor, id: string, body: unknown): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) throw new ServiceError(400, parsed.error.issues[0]?.message ?? "Invalid channel");
  const input = parsed.data;

  const [existing] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .limit(1);
  if (!existing) throw new ServiceError(404, "Channel not found");
  await requireChannelFeatureEnabled(actor.tenantId, existing.type as ChannelType);

  const patch: Partial<typeof channelConnections.$inferInsert> = { updatedAt: new Date() };
  if (input.name) patch.name = input.name.trim();
  if (input.address) patch.address = input.address.trim().toLowerCase();
  if (input.status) patch.status = input.status;
  if (input.config) {
    const current = (existing.config ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...current };
    if (existing.type === GRAPH) {
      const c = input.config as { tenantId?: string | null; clientId?: string | null };
      next.tenantId = c.tenantId?.trim() || (typeof current.tenantId === "string" ? current.tenantId : undefined);
      next.clientId = c.clientId?.trim() || (typeof current.clientId === "string" ? current.clientId : undefined);
    } else if (existing.type === TEAMS) {
      const c = input.config as { teamId?: string; channelId?: string };
      next.teamId = c.teamId?.trim() || (typeof current.teamId === "string" ? current.teamId : undefined);
      next.channelId = c.channelId?.trim() || null;
    } else if (existing.type === WHATSAPP) {
      const c = input.config as { phoneNumberId?: string };
      next.phoneNumberId = c.phoneNumberId?.trim() || (typeof current.phoneNumberId === "string" ? current.phoneNumberId : undefined);
    }
    // Inbound email has no non-secret config to patch.
    patch.config = next;
  }
  if (input.clearSecret) {
    patch.secret = null;
  } else if (input.secret?.trim()) {
    if (!encryptionConfigured()) {
      throw new ServiceError(
        503,
        "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely"
      );
    }
    patch.secret = encryptSecret(input.secret.trim());
  }

  // A new mailbox or credential set invalidates the stored delta cursor.
  if (patch.address || patch.secret !== undefined || patch.config) {
    patch.deltaLink = null;
    patch.lastError = null;
    if (patch.status === undefined) patch.status = "active";
  }

  const [row] = await db
    .update(channelConnections)
    .set(patch)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.updated",
    entityType: "channel_connection",
    entityId: id,
    details: {
      fields: Object.keys(patch).filter((k) => k !== "updatedAt"),
      status: row.status,
    },
  });
  return serializeConnection(row);
}

export async function deactivateChannelConnection(actor: Actor, id: string): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .update(channelConnections)
    .set({ status: "disabled", updatedAt: new Date() })
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .returning();
  if (!row) throw new ServiceError(404, "Channel not found");
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.disabled",
    entityType: "channel_connection",
    entityId: id,
    details: { address: row.address },
  });
  return serializeConnection(row);
}

// ---------------------------------------------------------------------------
// Sync + subscriptions
// ---------------------------------------------------------------------------

function decryptedSecret(row: ConnectionRow): string | null {
  if (!row.secret) return null;
  try {
    return decryptSecret(row.secret);
  } catch {
    return null;
  }
}

export async function syncChannelConnection(actor: Actor, id: string): Promise<SyncResult> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel sync requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.status === "disabled") throw new ServiceError(400, "Channel is disabled");
  if (row.type === EMAIL_INBOUND) {
    throw new ServiceError(400, "Inbound email channels receive mail through their webhook; use Send test email.");
  }

  try {
    let result: IngestSummary & { connectionId: string; pages: number; deltaLink: string | null };
    if (row.type === WHATSAPP) {
      result = await syncWhatsAppMessages(row.id);
    } else if (row.type === TEAMS) {
      result = await syncTeamsMessages(row.id);
    } else if (row.type === GRAPH) {
      result = await ingestGraphMessages(row.id);
    } else {
      throw new ServiceError(400, `Unsupported channel type: ${row.type}`);
    }
    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "channel.synced",
      entityType: "channel_connection",
      entityId: id,
      details: { type: row.type, fetched: result.fetched, created: result.created, replies: result.replies },
    });
    return result;
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(502, error instanceof Error ? error.message : "Channel sync failed");
  }
}

export function graphNotificationUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.GRAPH_NOTIFICATION_URL) return env.GRAPH_NOTIFICATION_URL;
  const base = env.NEXTAUTH_URL ?? "http://localhost:3000";
  return `${base.replace(/\/+$/, "")}/api/channels/graph/notifications`;
}

export async function subscribeChannelConnection(
  actor: Actor,
  id: string,
  notificationUrl = graphNotificationUrl()
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel subscription requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== GRAPH) throw new ServiceError(400, "Subscriptions are only supported for Microsoft Graph channels");

  const config = resolveGraphConfig({
    address: row.address,
    config: (row.config ?? {}) as Record<string, unknown>,
    secret: decryptedSecret(row),
  });
  if (!config) throw new ServiceError(400, "Graph is not configured for this channel");
  if (!row.clientState) throw new ServiceError(400, "Channel has no client state; recreate it");

  try {
    const subscription = await createGraphSubscription(config, {
      notificationUrl,
      clientState: row.clientState,
      minutes: 60,
    });
    const [updated] = await db
      .update(channelConnections)
      .set({
        subscriptionId: subscription.id,
        subscriptionExpiresAt: new Date(subscription.expirationDateTime),
        updatedAt: new Date(),
      })
      .where(eq(channelConnections.id, row.id))
      .returning();
    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: "channel.subscribed",
      entityType: "channel_connection",
      entityId: id,
      details: { notificationUrl },
    });
    return serializeConnection(updated);
  } catch (error) {
    throw new ServiceError(502, error instanceof Error ? error.message : "Graph subscription failed");
  }
}

export async function renewChannelSubscription(actor: Actor, id: string): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel subscription requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== GRAPH) throw new ServiceError(400, "Subscriptions are only supported for Microsoft Graph channels");
  if (!row.subscriptionId) throw new ServiceError(400, "Channel has no active subscription");
  const config = resolveGraphConfig({
    address: row.address,
    config: (row.config ?? {}) as Record<string, unknown>,
    secret: decryptedSecret(row),
  });
  if (!config) throw new ServiceError(400, "Graph is not configured for this channel");

  try {
    const subscription = await renewGraphSubscription(config, row.subscriptionId, 60);
    const [updated] = await db
      .update(channelConnections)
      .set({ subscriptionExpiresAt: new Date(subscription.expirationDateTime), updatedAt: new Date() })
      .where(eq(channelConnections.id, row.id))
      .returning();
    return serializeConnection(updated);
  } catch (error) {
    throw new ServiceError(502, error instanceof Error ? error.message : "Graph subscription renewal failed");
  }
}

export async function unsubscribeChannelConnection(actor: Actor, id: string): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel subscription requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== GRAPH) throw new ServiceError(400, "Subscriptions are only supported for Microsoft Graph channels");
  if (!row.subscriptionId) return serializeConnection(row);

  const config = resolveGraphConfig({
    address: row.address,
    config: (row.config ?? {}) as Record<string, unknown>,
    secret: decryptedSecret(row),
  });
  if (config) {
    try {
      await deleteGraphSubscription(config, row.subscriptionId);
    } catch {
      // Deleting an already-expired subscription is not an error for the user.
    }
  }
  const [updated] = await db
    .update(channelConnections)
    .set({ subscriptionId: null, subscriptionExpiresAt: null, updatedAt: new Date() })
    .where(eq(channelConnections.id, row.id))
    .returning();
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.unsubscribed",
    entityType: "channel_connection",
    entityId: id,
  });
  return serializeConnection(updated);
}

// ---------------------------------------------------------------------------
// Inbound email channel (provider-agnostic forwarding webhook)
// ---------------------------------------------------------------------------

/** Generate and store a fresh webhook secret; returned in plaintext once. */
export async function rotateInboundChannelSecret(actor: Actor, id: string): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== EMAIL_INBOUND) {
    throw new ServiceError(400, "Secret rotation here is only supported for inbound email channels");
  }
  await requireChannelFeatureEnabled(actor.tenantId, EMAIL_INBOUND);
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely"
    );
  }

  const plainSecret = `inb_${randomToken(24)}`;
  const [updated] = await db
    .update(channelConnections)
    .set({ secret: encryptSecret(plainSecret), updatedAt: new Date() })
    .where(and(eq(channelConnections.id, row.id), eq(channelConnections.tenantId, actor.tenantId)))
    .returning();
  if (!updated) throw new ServiceError(404, "Channel not found");

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.secret_rotated",
    entityType: "channel_connection",
    entityId: updated.id,
    details: { type: updated.type, address: updated.address },
  });
  return { ...serializeConnection(updated), webhookSecret: plainSecret };
}

/**
 * Admin test action for an inbound email channel: build a realistic inbound
 * email and run it through the exact same normalise -> ingest pipeline as a
 * public webhook delivery (creates a ticket + customer + audit trail).
 */
export async function sendTestInboundEmail(actor: Actor, id: string): Promise<InboundIngestResult> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== EMAIL_INBOUND) {
    throw new ServiceError(400, "Test emails are only available for inbound email channels");
  }
  await requireChannelFeatureEnabled(actor.tenantId, EMAIL_INBOUND);
  if (row.status === "disabled") throw new ServiceError(400, "Channel is disabled");

  const now = new Date();
  const nonce = randomToken(9);
  const messageId = `<test-${nonce}@desknaija.local>`;
  const payload = {
    from: { address: "test.customer@desknaija.test", name: "DeskNaija Test Customer" },
    subject: `Test email — ${row.name}`,
    text: [
      "This is a test message sent from Settings → Channels.",
      "It was delivered through the same inbound pipeline as real forwarded mail.",
      "",
      `Inbox: ${row.address}`,
    ].join("\n"),
    date: now.toISOString(),
    emailId: `test-${nonce}`,
    messageId,
    headers: [{ name: "Message-ID", value: messageId }],
  };

  const result = await ingestInboundEmail(row.id, payload);
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.test_email",
    entityType: "channel_connection",
    entityId: row.id,
    details: {
      outcome: result.outcome,
      externalId: result.externalId,
      ticketId: result.ticket?.id ?? null,
      ticketNumber: result.ticket?.number ?? null,
    },
  });
  return result;
}

// ---------------------------------------------------------------------------
// Webhook notifications
// ---------------------------------------------------------------------------

/**
 * Cron helper: renew subscriptions that expire within the next 30 minutes.
 * Graph mail subscriptions are short-lived (max ~3 days), so this must run
 * regularly. Failures are recorded but never throw for the whole batch.
 */
export async function renewExpiringGraphSubscriptions(): Promise<{ renewed: number; failed: number }> {
  const cutoff = new Date(Date.now() + 30 * 60_000);
  const rows = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.type, GRAPH),
        eq(channelConnections.status, "active"),
        isNotNull(channelConnections.subscriptionId),
        isNotNull(channelConnections.subscriptionExpiresAt),
        lt(channelConnections.subscriptionExpiresAt, cutoff)
      )
    );

  let renewed = 0;
  let failed = 0;
  for (const row of rows) {
    const config = resolveGraphConfig({
      address: row.address,
      config: (row.config ?? {}) as Record<string, unknown>,
      secret: decryptedSecret(row),
    });
    if (!config || !row.subscriptionId) {
      failed += 1;
      continue;
    }
    try {
      const subscription = await renewGraphSubscription(config, row.subscriptionId, 60);
      await db
        .update(channelConnections)
        .set({ subscriptionExpiresAt: new Date(subscription.expirationDateTime), updatedAt: new Date() })
        .where(eq(channelConnections.id, row.id));
      renewed += 1;
    } catch (error) {
      failed += 1;
      await db
        .update(channelConnections)
        .set({
          lastError: error instanceof Error ? error.message.slice(0, 1000) : "Subscription renewal failed",
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, row.id));
    }
  }
  return { renewed, failed };
}

export type GraphNotification = {
  subscriptionId?: string;
  clientState?: string;
  changeType?: string;
  resource?: string;
  tenantId?: string;
};

/**
 * Validate a Graph notification against the stored clientState. Returns the
 * connection id to sync, or null when the notification is not authentic.
 */
export async function resolveGraphNotification(
  notification: GraphNotification
): Promise<{ connectionId: string } | null> {
  if (!notification.subscriptionId && !notification.clientState) return null;
  const rows = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.type, GRAPH));
  const match = rows.find((row) => {
    if (notification.subscriptionId && row.subscriptionId) {
      return row.subscriptionId === notification.subscriptionId && safeEqual(notification.clientState, row.clientState);
    }
    return safeEqual(notification.clientState, row.clientState);
  });
  if (!match) return null;
  return { connectionId: match.id };
}

export { secretHint };
