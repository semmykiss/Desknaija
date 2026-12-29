/**
 * Channel connection service.
 *
 * Connections are tenant-level configuration. Secrets are encrypted before
 * storage and never serialized back to clients. Every mutation is audited.
 */
import { and, eq, isNotNull, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { channelConnections, emailLog, tenants } from "@/lib/db/schema";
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
import {
  ingestGraphMessages,
  type SyncResult,
  type IngestSummary,
} from "@/lib/channels/email-ingest";
import {
  ingestEmailImapConnection,
  ingestEmailOAuthConnection,
} from "@/lib/channels/email-sync";
import { resolveFreshEmailGrant } from "@/lib/channels/email-token";
import { sendProviderMail } from "@/lib/channels/email-providers";
import {
  EMAIL_INBOUND_TYPE,
  ingestInboundEmail,
  type InboundIngestResult,
} from "@/lib/channels/email-inbound";
import { syncWhatsAppMessages } from "@/lib/channels/whatsapp-ingest";
import { syncTeamsMessages } from "@/lib/channels/teams-ingest";
import {
  inboundSmsWebhookUrl,
  isSmsChannelType,
} from "@/lib/channels/sms";
import {
  ingestInboundSms,
  syncTextBeeMessages,
  type SmsIngestResult,
} from "@/lib/channels/sms-ingest";
import {
  buildTestSocialPayload,
  isSocialChannelType,
  type SocialPlatform,
} from "@/lib/channels/social";
import { socialWebhookUrl } from "@/lib/channels/social-oauth";
import {
  ingestSocialPayload,
  type SocialIngestResult,
} from "@/lib/channels/social-ingest";
import { resolveSmtpConnectionConfig, sendSmtpMail } from "@/lib/email-smtp";
import { appUrl, formatFromAddress, loadEmailBrand } from "./email";
import { renderBrandedEmail } from "@/lib/email-templates";
import { ServiceError } from "./errors";

const GRAPH = "email_graph" as const;
const WHATSAPP = "whatsapp" as const;
const TEAMS = "teams" as const;
const EMAIL_INBOUND = EMAIL_INBOUND_TYPE;
const SMTP = "smtp" as const;
const EMAIL_OAUTH = "email_oauth" as const;
const EMAIL_IMAP = "email_imap" as const;
const TEXTBEE = "textbee" as const;
const SMS_GATEWAY = "sms_gateway" as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9][0-9\s().-]{6,18}$/;
const TEAMS_ID_RE = /^team:/;
const SMS_SENDER_RE = /^\+?[A-Za-z0-9][A-Za-z0-9 +()._-]{0,119}$/;
const AUTH_HEADER_RE = /^[A-Za-z0-9-]{1,100}$/;
const FIELD_NAME_RE = /^[A-Za-z0-9_.-]{1,60}$/;

const CHANNEL_TYPES = [
  GRAPH,
  WHATSAPP,
  TEAMS,
  EMAIL_INBOUND,
  SMTP,
  EMAIL_OAUTH,
  EMAIL_IMAP,
  TEXTBEE,
  SMS_GATEWAY,
] as const;
type ChannelType = (typeof CHANNEL_TYPES)[number];

const TYPE_FEATURE_FLAG: Record<ChannelType, FeatureFlag> = {
  email_graph: "emailGraph",
  whatsapp: "whatsapp",
  teams: "teams",
  email_inbound: "emailInbound",
  // Generic SMTP is outbound email delivery and shares the email module flag.
  smtp: "emailGraph",
  // Multi-provider support mailboxes share the email module flag too.
  email_oauth: "emailGraph",
  email_imap: "emailGraph",
  textbee: "sms",
  sms_gateway: "sms",
};

/** Public webhook URL for an inbound-email connection (set INBOUND_EMAIL_URL to override). */
export function inboundEmailWebhookUrl(
  connectionId: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const base =
    env.INBOUND_EMAIL_URL?.trim() ||
    env.NEXTAUTH_URL?.trim() ||
    "http://localhost:3000";
  const path = env.INBOUND_EMAIL_URL?.trim()
    ? `/${connectionId}`
    : `/api/inbound/email/${connectionId}`;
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
    process.env.GRAPH_TENANT_ID &&
    process.env.GRAPH_CLIENT_ID &&
    process.env.GRAPH_CLIENT_SECRET,
  );
  const social = isSocialChannelType(row.type);
  const sms = isSmsChannelType(row.type);
  const oauthEmail = row.type === EMAIL_OAUTH;
  const imapEmail = row.type === EMAIL_IMAP;
  const connectionConfigured =
    Boolean(
      row.secret &&
      ((row.type === GRAPH && config.tenantId && config.clientId) ||
        (row.type === WHATSAPP && typeof config.phoneNumberId === "string") ||
        (row.type === TEAMS && typeof config.teamId === "string") ||
        row.type === EMAIL_INBOUND ||
        (oauthEmail &&
          typeof config.provider === "string" &&
          config.provider.trim()) ||
        (imapEmail &&
          typeof config.imapHost === "string" &&
          config.imapHost.trim() &&
          typeof config.smtpHost === "string" &&
          config.smtpHost.trim() &&
          typeof config.username === "string" &&
          config.username.trim()) ||
        (row.type === TEXTBEE &&
          typeof config.deviceId === "string" &&
          config.deviceId.trim()) ||
        (row.type === SMS_GATEWAY &&
          typeof config.endpoint === "string" &&
          config.endpoint.trim()) ||
        social),
    ) ||
    Boolean(
      row.type === SMTP &&
      typeof config.host === "string" &&
      config.host.trim() &&
      ((typeof config.username === "string" &&
        config.username.trim() &&
        row.secret) ||
        (!(typeof config.username === "string" && config.username.trim()) &&
          !row.secret)),
    );
  const credentialSource =
    row.type === SMTP || oauthEmail || imapEmail
      ? connectionConfigured
        ? "connection"
        : "missing"
      : connectionConfigured
        ? "connection"
        : envConfigured
          ? "environment"
          : "missing";
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    address: row.address,
    status: row.status,
    config:
      row.type === GRAPH
        ? {
            tenantId:
              typeof config.tenantId === "string" ? config.tenantId : null,
            clientId:
              typeof config.clientId === "string" ? config.clientId : null,
          }
        : row.type === WHATSAPP
          ? {
              phoneNumberId:
                typeof config.phoneNumberId === "string"
                  ? config.phoneNumberId
                  : null,
            }
          : row.type === TEAMS
            ? {
                teamId:
                  typeof config.teamId === "string" ? config.teamId : null,
                channelId:
                  typeof config.channelId === "string"
                    ? config.channelId
                    : null,
              }
            : row.type === SMTP
              ? {
                  host: typeof config.host === "string" ? config.host : null,
                  port: typeof config.port === "number" ? config.port : 587,
                  secure: config.secure === true,
                  username:
                    typeof config.username === "string" ? config.username : "",
                }
              : row.type === EMAIL_OAUTH
                ? {
                    provider:
                      typeof config.provider === "string"
                        ? config.provider
                        : null,
                    accountId:
                      typeof config.accountId === "string"
                        ? config.accountId
                        : null,
                    mailbox:
                      typeof config.mailbox === "string"
                        ? config.mailbox
                        : null,
                  }
                : row.type === EMAIL_IMAP
                  ? {
                      imapHost:
                        typeof config.imapHost === "string"
                          ? config.imapHost
                          : null,
                      imapPort:
                        typeof config.imapPort === "number"
                          ? config.imapPort
                          : 993,
                      imapSecure: config.imapSecure !== false,
                      smtpHost:
                        typeof config.smtpHost === "string"
                          ? config.smtpHost
                          : null,
                      smtpPort:
                        typeof config.smtpPort === "number"
                          ? config.smtpPort
                          : 587,
                      smtpSecure: config.smtpSecure === true,
                      username:
                        typeof config.username === "string"
                          ? config.username
                          : "",
                    }
              : row.type === TEXTBEE
                ? {
                    deviceId:
                      typeof config.deviceId === "string"
                        ? config.deviceId
                        : null,
                  }
                : row.type === SMS_GATEWAY
                  ? {
                      endpoint:
                        typeof config.endpoint === "string"
                          ? config.endpoint
                          : null,
                      authHeader:
                        typeof config.authHeader === "string"
                          ? config.authHeader
                          : "Authorization",
                      authScheme:
                        typeof config.authScheme === "string"
                          ? config.authScheme
                          : "Bearer",
                      senderField:
                        typeof config.senderField === "string"
                          ? config.senderField
                          : "sender",
                      toField:
                        typeof config.toField === "string"
                          ? config.toField
                          : "to",
                      messageField:
                        typeof config.messageField === "string"
                          ? config.messageField
                          : "message",
                    }
                  : social
                    ? {
                        accountId:
                          typeof config.accountId === "string"
                            ? config.accountId
                            : null,
                        pageId:
                          typeof config.pageId === "string"
                            ? config.pageId
                            : null,
                        username:
                          typeof config.username === "string"
                            ? config.username
                            : null,
                      }
                    : {},
    hasSecret: Boolean(row.secret),
    credentialSource,
    clientState: row.clientState,
    subscriptionId: row.subscriptionId,
    subscriptionExpiresAt: row.subscriptionExpiresAt
      ? new Date(row.subscriptionExpiresAt).toISOString()
      : null,
    webhookUrl:
      row.type === EMAIL_INBOUND
        ? inboundEmailWebhookUrl(row.id)
        : row.type === SMS_GATEWAY
          ? inboundSmsWebhookUrl(row.id)
          : isSocialChannelType(row.type)
            ? socialWebhookUrl(row.type)
            : null,
    lastSyncAt: row.lastSyncAt ? new Date(row.lastSyncAt).toISOString() : null,
    lastError: row.lastError,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function requireChannelPermission(
  actor: Actor,
  permission: "channel.view" | "channel.manage",
) {
  if (!hasPermission(actor, permission)) {
    throw new ServiceError(403, `Missing permission: ${permission}`);
  }
}

async function requireChannelFeatureEnabled(
  tenantId: string,
  type: ChannelType,
) {
  const flag = TYPE_FEATURE_FLAG[type];
  if (!flag) throw new ServiceError(400, `Unsupported channel type: ${type}`);
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled(flag, tenant.settings)) {
    throw new ServiceError(403, `${flag} flag is off`);
  }
}

async function requireSocialChannelFeatureEnabled(tenantId: string) {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("socialChannels", tenant.settings)) {
    throw new ServiceError(403, "socialChannels flag is off");
  }
}

export async function listChannelConnections(
  actor: Actor,
): Promise<ConnectionView[]> {
  requireChannelPermission(actor, "channel.view");
  const rows = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.tenantId, actor.tenantId))
    .orderBy(channelConnections.createdAt);
  return rows.map(serializeConnection);
}

export async function getChannelConnection(
  actor: Actor,
  id: string,
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.view");
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  return serializeConnection(row);
}

const createSchema = z.union([
  z.object({
    type: z.literal(GRAPH).default(GRAPH),
    name: z.string().min(2).max(150),
    address: z
      .string()
      .min(3)
      .max(320)
      .regex(EMAIL_RE, "Enter a valid mailbox address"),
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
    address: z
      .string()
      .min(3)
      .max(320)
      .regex(PHONE_RE, "Enter a valid phone number"),
    config: z.object({
      phoneNumberId: z.string().min(1).max(200),
    }),
    secret: z.string().min(1).max(1000),
  }),
  z.object({
    type: z.literal(TEAMS),
    name: z.string().min(2).max(150),
    address: z
      .string()
      .min(1)
      .max(320)
      .regex(TEAMS_ID_RE, "Enter a valid team id (team:...)"),
    config: z.object({
      teamId: z.string().min(1).max(200),
      channelId: z.string().max(200).optional(),
    }),
    secret: z.string().max(1000).optional(),
  }),
  z.object({
    type: z.literal(EMAIL_INBOUND),
    name: z.string().min(2).max(150),
    address: z
      .string()
      .min(3)
      .max(320)
      .regex(EMAIL_RE, "Enter a valid inbound mailbox address"),
    config: z.object({}).optional(),
    /** Optional webhook secret. When omitted a strong secret is generated and shown once. */
    secret: z.string().min(8).max(1000).optional(),
  }),
  z.object({
    type: z.literal(SMTP),
    name: z.string().min(2).max(150),
    address: z
      .string()
      .min(3)
      .max(320)
      .regex(EMAIL_RE, "Enter a valid sender email address"),
    config: z.object({
      host: z
        .string()
        .min(1, "SMTP host is required")
        .max(255)
        .refine(
          (v) => !/\s/.test(v.trim()) && !v.includes("://"),
          "Enter a valid SMTP host",
        ),
      port: z.number().int().min(1).max(65535).optional(),
      secure: z.boolean().optional(),
      username: z.string().max(320).optional(),
    }),
    secret: z.string().max(1000).optional(),
  }),
  z.object({
    type: z.literal(EMAIL_IMAP),
    name: z.string().min(2).max(150),
    address: z
      .string()
      .min(3)
      .max(320)
      .regex(EMAIL_RE, "Enter a valid mailbox address"),
    config: z.object({
      imapHost: z
        .string()
        .min(1, "IMAP host is required")
        .max(255)
        .refine(
          (v) => !/\s/.test(v.trim()) && !v.includes("://"),
          "Enter a valid IMAP host",
        ),
      imapPort: z.number().int().min(1).max(65535).optional(),
      imapSecure: z.boolean().optional(),
      smtpHost: z
        .string()
        .min(1, "SMTP host is required")
        .max(255)
        .refine(
          (v) => !/\s/.test(v.trim()) && !v.includes("://"),
          "Enter a valid SMTP host",
        ),
      smtpPort: z.number().int().min(1).max(65535).optional(),
      smtpSecure: z.boolean().optional(),
      username: z.string().min(1, "Mailbox username is required").max(320),
    }),
    secret: z
      .string()
      .min(1, "Mailbox password or app password is required")
      .max(1000),
  }),
  z.object({
    type: z.literal(TEXTBEE),
    name: z.string().min(2).max(150),
    address: z
      .string()
      .min(2)
      .max(120)
      .regex(SMS_SENDER_RE, "Enter a valid device phone number or sender id"),
    config: z.object({
      deviceId: z.string().min(1, "TextBee device id is required").max(200),
    }),
    secret: z.string().min(1, "TextBee API key is required").max(1000),
  }),
  z.object({
    type: z.literal(SMS_GATEWAY),
    name: z.string().min(2).max(150),
    address: z
      .string()
      .min(1)
      .max(120)
      .regex(SMS_SENDER_RE, "Enter a valid sender id"),
    config: z.object({
      endpoint: z
        .string()
        .min(1, "Gateway endpoint URL is required")
        .max(500)
        .url("Enter a valid gateway endpoint URL")
        .refine(
          (v) => /^https?:\/\//i.test(v.trim()),
          "Endpoint must start with http:// or https://",
        ),
      authHeader: z
        .string()
        .max(100)
        .regex(AUTH_HEADER_RE, "Enter a valid header name")
        .optional(),
      authScheme: z.string().max(50).optional(),
      senderField: z
        .string()
        .max(60)
        .regex(FIELD_NAME_RE, "Enter a valid sender field name")
        .optional(),
      toField: z
        .string()
        .max(60)
        .regex(FIELD_NAME_RE, "Enter a valid recipient field name")
        .optional(),
      messageField: z
        .string()
        .max(60)
        .regex(FIELD_NAME_RE, "Enter a valid message field name")
        .optional(),
    }),
    secret: z
      .string()
      .min(1, "API key / webhook secret is required")
      .max(1000),
  }),
]);

export async function createChannelConnection(
  actor: Actor,
  body: unknown,
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const requestedType =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as { type?: unknown }).type
      : undefined;
  if (isSocialChannelType(requestedType as string)) {
    throw new ServiceError(
      400,
      "Connect Facebook, Instagram and X accounts through the OAuth flow",
    );
  }
  if (requestedType === EMAIL_OAUTH) {
    throw new ServiceError(
      400,
      "Connect Microsoft 365, Google Workspace and Zoho Mail mailboxes through the email sign-in flow",
    );
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success)
    throw new ServiceError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid channel",
    );
  const input = parsed.data;
  const type = input.type;
  await requireChannelFeatureEnabled(actor.tenantId, type);

  let plainSecret: string | null = input.secret?.trim() || null;
  let secret: string | null = null;
  if (type === EMAIL_INBOUND && !plainSecret) {
    plainSecret = `inb_${randomToken(24)}`;
    secret = encryptSecret(plainSecret);
  }
  if (type === SMTP) {
    const username = input.config.username?.trim() ?? "";
    if (username && !plainSecret) {
      throw new ServiceError(
        400,
        "SMTP password is required when a username is set",
      );
    }
    if (!username && plainSecret) {
      throw new ServiceError(
        400,
        "Set an SMTP username when providing a password",
      );
    }
  }
  if (plainSecret) {
    if (!encryptionConfigured()) {
      throw new ServiceError(
        503,
        "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
      );
    }
    if (!secret) secret = encryptSecret(plainSecret);
  } else if (type === EMAIL_INBOUND) {
    // Unreachable: inbound always generates a secret above.
    throw new ServiceError(500, "Could not generate webhook secret");
  }

  const address =
    type === TEXTBEE || type === SMS_GATEWAY
      ? input.address.trim()
      : input.address.trim().toLowerCase();
  const config =
    type === GRAPH
      ? {
          tenantId: input.config?.tenantId?.trim() || undefined,
          clientId: input.config?.clientId?.trim() || undefined,
        }
      : type === WHATSAPP
        ? { phoneNumberId: input.config.phoneNumberId.trim() }
        : type === TEAMS
          ? {
              teamId: input.config.teamId.trim(),
              channelId: input.config.channelId?.trim() || null,
            }
          : type === SMTP
            ? {
                host: input.config.host.trim().toLowerCase(),
                port: input.config.port ?? 587,
                secure:
                  input.config.secure ?? (input.config.port ?? 587) === 465,
                username: input.config.username?.trim() ?? "",
              }
            : type === EMAIL_IMAP
              ? {
                  imapHost: input.config.imapHost.trim().toLowerCase(),
                  imapPort:
                    input.config.imapPort ??
                    (input.config.imapSecure === false ? 143 : 993),
                  imapSecure:
                    input.config.imapSecure ??
                    (input.config.imapPort ?? 993) === 993,
                  smtpHost: input.config.smtpHost.trim().toLowerCase(),
                  smtpPort:
                    input.config.smtpPort ??
                    (input.config.smtpSecure === true ? 465 : 587),
                  smtpSecure:
                    input.config.smtpSecure ??
                    (input.config.smtpPort ?? 587) === 465,
                  username: input.config.username.trim(),
                }
            : type === TEXTBEE
              ? { deviceId: input.config.deviceId.trim() }
              : type === SMS_GATEWAY
                ? {
                    endpoint: input.config.endpoint.trim(),
                    authHeader:
                      input.config.authHeader?.trim() || "Authorization",
                    authScheme:
                      input.config.authScheme !== undefined
                        ? input.config.authScheme.trim()
                        : "Bearer",
                    senderField:
                      input.config.senderField?.trim() || "sender",
                    toField: input.config.toField?.trim() || "to",
                    messageField:
                      input.config.messageField?.trim() || "message",
                  }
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
    if (type === EMAIL_INBOUND || type === SMS_GATEWAY) {
      // The webhook secret is shown once at creation, never listed again.
      // For SMS gateways the same value authenticates outbound API calls and
      // inbound webhooks.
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
    address: z
      .string()
      .min(3)
      .max(320)
      .regex(EMAIL_RE, "Enter a valid mailbox address")
      .optional(),
    status: z.enum(["active", "disabled"]).optional(),
    config: z
      .object({
        tenantId: z.string().max(200).optional().nullable(),
        clientId: z.string().max(200).optional().nullable(),
        host: z.string().min(1).max(255).optional(),
        port: z.number().int().min(1).max(65535).optional(),
        secure: z.boolean().optional(),
        imapHost: z.string().min(1).max(255).optional(),
        imapPort: z.number().int().min(1).max(65535).optional(),
        imapSecure: z.boolean().optional(),
        smtpHost: z.string().min(1).max(255).optional(),
        smtpPort: z.number().int().min(1).max(65535).optional(),
        smtpSecure: z.boolean().optional(),
        username: z.string().max(320).optional().nullable(),
        phoneNumberId: z.string().max(200).optional(),
        teamId: z.string().max(200).optional(),
        channelId: z.string().max(200).optional().nullable(),
      })
      .optional(),
    secret: z.string().max(1000).optional(),
    clearSecret: z.boolean().optional(),
  }),
  z.object({
    name: z.string().min(2).max(150).optional(),
    address: z
      .string()
      .min(3)
      .max(320)
      .regex(PHONE_RE, "Enter a valid phone number")
      .optional(),
    status: z.enum(["active", "disabled"]).optional(),
    config: z.object({
      phoneNumberId: z.string().min(1).max(200).optional(),
    }),
    secret: z.string().max(1000).optional(),
    clearSecret: z.boolean().optional(),
  }),
  z.object({
    name: z.string().min(2).max(150).optional(),
    address: z
      .string()
      .min(1)
      .max(320)
      .regex(TEAMS_ID_RE, "Enter a valid team id (team:...)")
      .optional(),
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
    address: z
      .string()
      .min(3)
      .max(320)
      .regex(EMAIL_RE, "Enter a valid inbound mailbox address")
      .optional(),
    status: z.enum(["active", "disabled"]).optional(),
    config: z.object({}).optional(),
    secret: z.string().min(8).max(1000).optional(),
    clearSecret: z.boolean().optional(),
  }),
]);

const textbeeUpdateSchema = z.object({
  name: z.string().min(2).max(150).optional(),
  address: z
    .string()
    .min(2)
    .max(120)
    .regex(SMS_SENDER_RE, "Enter a valid device phone number or sender id")
    .optional(),
  status: z.enum(["active", "disabled"]).optional(),
  config: z
    .object({
      deviceId: z.string().min(1).max(200).optional(),
    })
    .optional(),
  secret: z.string().max(1000).optional(),
  clearSecret: z.boolean().optional(),
});

const smsGatewayUpdateSchema = z.object({
  name: z.string().min(2).max(150).optional(),
  address: z
    .string()
    .min(1)
    .max(120)
    .regex(SMS_SENDER_RE, "Enter a valid sender id")
    .optional(),
  status: z.enum(["active", "disabled"]).optional(),
  config: z
    .object({
      endpoint: z
        .string()
        .max(500)
        .url("Enter a valid gateway endpoint URL")
        .refine(
          (v) => /^https?:\/\//i.test(v.trim()),
          "Endpoint must start with http:// or https://",
        )
        .optional(),
      authHeader: z
        .string()
        .max(100)
        .regex(AUTH_HEADER_RE, "Enter a valid header name")
        .optional(),
      authScheme: z.string().max(50).optional(),
      senderField: z
        .string()
        .max(60)
        .regex(FIELD_NAME_RE, "Enter a valid sender field name")
        .optional(),
      toField: z
        .string()
        .max(60)
        .regex(FIELD_NAME_RE, "Enter a valid recipient field name")
        .optional(),
      messageField: z
        .string()
        .max(60)
        .regex(FIELD_NAME_RE, "Enter a valid message field name")
        .optional(),
    })
    .optional(),
  secret: z.string().max(1000).optional(),
  clearSecret: z.boolean().optional(),
});

function updateSchemaFor(type: string) {
  if (type === TEXTBEE) return textbeeUpdateSchema;
  if (type === SMS_GATEWAY) return smsGatewayUpdateSchema;
  return updateSchema;
}

const socialUpdateSchema = z.object({
  name: z.string().min(2).max(150).optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

export async function updateChannelConnection(
  actor: Actor,
  id: string,
  body: unknown,
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [existing] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Channel not found");

  const oauthEmail = existing.type === EMAIL_OAUTH;
  if (isSocialChannelType(existing.type) || oauthEmail) {
    if (oauthEmail) {
      await requireChannelFeatureEnabled(actor.tenantId, EMAIL_OAUTH);
    } else {
      const [tenant] = await db
        .select({ settings: tenants.settings })
        .from(tenants)
        .where(eq(tenants.id, actor.tenantId))
        .limit(1);
      if (!tenant || !isFeatureEnabled("socialChannels", tenant.settings)) {
        throw new ServiceError(403, "socialChannels flag is off");
      }
    }
    const raw =
      body && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const unsupported = Object.keys(raw).filter(
      (key) => key !== "name" && key !== "status",
    );
    if (unsupported.length) {
      throw new ServiceError(
        400,
        oauthEmail
          ? "Email OAuth credentials and mailbox details are managed through Reconnect"
          : "Social channel credentials and account details are managed through OAuth reconnect",
      );
    }
    const parsed = socialUpdateSchema.safeParse(raw);
    if (!parsed.success)
      throw new ServiceError(
        400,
        parsed.error.issues[0]?.message ?? "Invalid channel",
      );
    const patch: Partial<typeof channelConnections.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.name) patch.name = parsed.data.name.trim();
    if (parsed.data.status) patch.status = parsed.data.status;
    const [row] = await db
      .update(channelConnections)
      .set(patch)
      .where(
        and(
          eq(channelConnections.id, id),
          eq(channelConnections.tenantId, actor.tenantId),
        ),
      )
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

  const parsed = updateSchemaFor(existing.type).safeParse(body);
  if (!parsed.success)
    throw new ServiceError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid channel",
    );
  const input = parsed.data as {
    name?: string;
    address?: string;
    status?: "active" | "disabled";
    config?: Record<string, unknown>;
    secret?: string;
    clearSecret?: boolean;
  };
  await requireChannelFeatureEnabled(
    actor.tenantId,
    existing.type as ChannelType,
  );

  const patch: Partial<typeof channelConnections.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.name) patch.name = input.name.trim();
  if (input.address)
    patch.address =
      existing.type === TEXTBEE || existing.type === SMS_GATEWAY
        ? input.address.trim()
        : input.address.trim().toLowerCase();
  if (input.status) patch.status = input.status;
  if (input.config) {
    const current = (existing.config ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...current };
    if (existing.type === GRAPH) {
      const c = input.config as {
        tenantId?: string | null;
        clientId?: string | null;
      };
      next.tenantId =
        c.tenantId?.trim() ||
        (typeof current.tenantId === "string" ? current.tenantId : undefined);
      next.clientId =
        c.clientId?.trim() ||
        (typeof current.clientId === "string" ? current.clientId : undefined);
    } else if (existing.type === TEAMS) {
      const c = input.config as { teamId?: string; channelId?: string };
      next.teamId =
        c.teamId?.trim() ||
        (typeof current.teamId === "string" ? current.teamId : undefined);
      next.channelId = c.channelId?.trim() || null;
    } else if (existing.type === WHATSAPP) {
      const c = input.config as { phoneNumberId?: string };
      next.phoneNumberId =
        c.phoneNumberId?.trim() ||
        (typeof current.phoneNumberId === "string"
          ? current.phoneNumberId
          : undefined);
    } else if (existing.type === SMTP) {
      const c = input.config as {
        host?: string;
        port?: number;
        secure?: boolean;
        username?: string | null;
      };
      if (c.host !== undefined) {
        const host = c.host.trim().toLowerCase();
        if (!host || /\s/.test(host) || host.includes("://")) {
          throw new ServiceError(
            400,
            "Enter a valid SMTP host (no scheme or spaces)",
          );
        }
        next.host = host;
      }
      if (c.port !== undefined) next.port = c.port;
      if (c.secure !== undefined) next.secure = c.secure;
      if (c.username !== undefined) next.username = c.username?.trim() ?? "";
      if (next.secure === undefined) {
        next.secure = (typeof next.port === "number" ? next.port : 587) === 465;
      }
    } else if (existing.type === EMAIL_IMAP) {
      const c = input.config as {
        imapHost?: string;
        imapPort?: number;
        imapSecure?: boolean;
        smtpHost?: string;
        smtpPort?: number;
        smtpSecure?: boolean;
        username?: string;
      };
      const cleanHost = (value: string, label: string): string => {
        const host = value.trim().toLowerCase();
        if (!host || /\s/.test(host) || host.includes("://")) {
          throw new ServiceError(
            400,
            `Enter a valid ${label} host (no scheme or spaces)`,
          );
        }
        return host;
      };
      if (c.imapHost !== undefined) next.imapHost = cleanHost(c.imapHost, "IMAP");
      if (c.imapPort !== undefined) next.imapPort = c.imapPort;
      if (c.imapSecure !== undefined) next.imapSecure = c.imapSecure;
      if (c.smtpHost !== undefined) next.smtpHost = cleanHost(c.smtpHost, "SMTP");
      if (c.smtpPort !== undefined) next.smtpPort = c.smtpPort;
      if (c.smtpSecure !== undefined) next.smtpSecure = c.smtpSecure;
      if (c.username !== undefined) next.username = c.username.trim();
      if (next.imapSecure === undefined) {
        next.imapSecure =
          (typeof next.imapPort === "number" ? next.imapPort : 993) === 993;
      }
      if (next.smtpSecure === undefined) {
        next.smtpSecure =
          (typeof next.smtpPort === "number" ? next.smtpPort : 587) === 465;
      }
    } else if (existing.type === TEXTBEE) {
      const c = input.config as { deviceId?: string };
      next.deviceId =
        c.deviceId?.trim() ||
        (typeof current.deviceId === "string" ? current.deviceId : undefined);
    } else if (existing.type === SMS_GATEWAY) {
      const c = input.config as {
        endpoint?: string;
        authHeader?: string;
        authScheme?: string;
        senderField?: string;
        toField?: string;
        messageField?: string;
      };
      if (c.endpoint !== undefined) next.endpoint = c.endpoint.trim();
      if (c.authHeader !== undefined)
        next.authHeader = c.authHeader.trim() || "Authorization";
      if (c.authScheme !== undefined) next.authScheme = c.authScheme.trim();
      if (c.senderField !== undefined)
        next.senderField = c.senderField.trim() || "sender";
      if (c.toField !== undefined) next.toField = c.toField.trim() || "to";
      if (c.messageField !== undefined)
        next.messageField = c.messageField.trim() || "message";
    }
    patch.config = next;
  }
  if (input.clearSecret) {
    patch.secret = null;
  } else if (input.secret?.trim()) {
    if (!encryptionConfigured()) {
      throw new ServiceError(
        503,
        "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
      );
    }
    patch.secret = encryptSecret(input.secret.trim());
  }
  if (existing.type === SMTP) {
    const finalConfig = (patch.config ?? existing.config ?? {}) as Record<
      string,
      unknown
    >;
    const finalUsername =
      typeof finalConfig.username === "string"
        ? finalConfig.username.trim()
        : "";
    const hasFinalSecret =
      patch.secret === null
        ? false
        : patch.secret !== undefined
          ? true
          : Boolean(existing.secret);
    if (finalUsername && !hasFinalSecret) {
      throw new ServiceError(
        400,
        "SMTP password is required when a username is set",
      );
    }
    if (!finalUsername && hasFinalSecret) {
      throw new ServiceError(
        400,
        "Set an SMTP username when providing a password",
      );
    }
  }
  if (existing.type === EMAIL_IMAP) {
    const finalConfig = (patch.config ?? existing.config ?? {}) as Record<
      string,
      unknown
    >;
    const finalUsername =
      typeof finalConfig.username === "string"
        ? finalConfig.username.trim()
        : "";
    const hasFinalSecret =
      patch.secret === null
        ? false
        : patch.secret !== undefined
          ? true
          : Boolean(existing.secret);
    if (!finalUsername) {
      throw new ServiceError(400, "Mailbox username is required");
    }
    if (!hasFinalSecret) {
      throw new ServiceError(
        400,
        "Mailbox password or app password is required",
      );
    }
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
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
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
/**
 * Permanently remove a channel connection and its channel message history.
 * Tickets, customers, email log rows and audit events are kept. A Graph
 * subscription is removed on a best-effort basis first.
 */
export async function deleteChannelConnection(
  actor: Actor,
  id: string,
): Promise<{
  id: string;
  type: string;
  name: string;
  address: string;
  deleted: true;
}> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");

  if (row.type === GRAPH && row.subscriptionId) {
    const config = resolveGraphConfig({
      address: row.address,
      config: (row.config ?? {}) as Record<string, unknown>,
      secret: decryptedSecret(row),
    });
    if (config) {
      try {
        await deleteGraphSubscription(config, row.subscriptionId);
      } catch {
        // Deleting an already-expired or unreachable subscription must not block removal.
      }
    }
  }

  await db
    .delete(channelConnections)
    .where(
      and(
        eq(channelConnections.id, row.id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    );

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.deleted",
    entityType: "channel_connection",
    entityId: row.id,
    details: { type: row.type, name: row.name, address: row.address },
  });
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    address: row.address,
    deleted: true,
  };
}

export async function deactivateChannelConnection(
  actor: Actor,
  id: string,
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .update(channelConnections)
    .set({ status: "disabled", updatedAt: new Date() })
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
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

export async function syncChannelConnection(
  actor: Actor,
  id: string,
): Promise<SyncResult> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel sync requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.status === "disabled")
    throw new ServiceError(400, "Channel is disabled");
  if (row.type === EMAIL_INBOUND) {
    throw new ServiceError(
      400,
      "Inbound email channels receive mail through their webhook; use Send test email.",
    );
  }
  if (row.type === SMTP) {
    throw new ServiceError(
      400,
      "SMTP channels send outbound email; use Send test email.",
    );
  }
  if (isSocialChannelType(row.type)) {
    throw new ServiceError(
      400,
      "Social channels receive messages through their webhook; use Send test message.",
    );
  }
  if (row.type === SMS_GATEWAY) {
    throw new ServiceError(
      400,
      "Generic SMS gateways receive messages through their webhook; use Send test message.",
    );
  }

  try {
    let result: IngestSummary & {
      connectionId: string;
      pages: number;
      deltaLink: string | null;
    };
    if (row.type === WHATSAPP) {
      result = await syncWhatsAppMessages(row.id);
    } else if (row.type === TEAMS) {
      result = await syncTeamsMessages(row.id);
    } else if (row.type === GRAPH) {
      result = await ingestGraphMessages(row.id);
    } else if (row.type === EMAIL_OAUTH) {
      result = await ingestEmailOAuthConnection(row.id);
    } else if (row.type === EMAIL_IMAP) {
      result = await ingestEmailImapConnection(row.id);
    } else if (row.type === TEXTBEE) {
      result = await syncTextBeeMessages(row.id);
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
      details: {
        type: row.type,
        fetched: result.fetched,
        created: result.created,
        replies: result.replies,
      },
    });
    return result;
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(
      502,
      error instanceof Error ? error.message : "Channel sync failed",
    );
  }
}

export function graphNotificationUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  if (env.GRAPH_NOTIFICATION_URL) return env.GRAPH_NOTIFICATION_URL;
  const base = env.NEXTAUTH_URL ?? "http://localhost:3000";
  return `${base.replace(/\/+$/, "")}/api/channels/graph/notifications`;
}

export async function subscribeChannelConnection(
  actor: Actor,
  id: string,
  notificationUrl = graphNotificationUrl(),
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel subscription requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== GRAPH)
    throw new ServiceError(
      400,
      "Subscriptions are only supported for Microsoft Graph channels",
    );

  const config = resolveGraphConfig({
    address: row.address,
    config: (row.config ?? {}) as Record<string, unknown>,
    secret: decryptedSecret(row),
  });
  if (!config)
    throw new ServiceError(400, "Graph is not configured for this channel");
  if (!row.clientState)
    throw new ServiceError(400, "Channel has no client state; recreate it");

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
    throw new ServiceError(
      502,
      error instanceof Error ? error.message : "Graph subscription failed",
    );
  }
}

export async function renewChannelSubscription(
  actor: Actor,
  id: string,
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel subscription requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== GRAPH)
    throw new ServiceError(
      400,
      "Subscriptions are only supported for Microsoft Graph channels",
    );
  if (!row.subscriptionId)
    throw new ServiceError(400, "Channel has no active subscription");
  const config = resolveGraphConfig({
    address: row.address,
    config: (row.config ?? {}) as Record<string, unknown>,
    secret: decryptedSecret(row),
  });
  if (!config)
    throw new ServiceError(400, "Graph is not configured for this channel");

  try {
    const subscription = await renewGraphSubscription(
      config,
      row.subscriptionId,
      60,
    );
    const [updated] = await db
      .update(channelConnections)
      .set({
        subscriptionExpiresAt: new Date(subscription.expirationDateTime),
        updatedAt: new Date(),
      })
      .where(eq(channelConnections.id, row.id))
      .returning();
    return serializeConnection(updated);
  } catch (error) {
    throw new ServiceError(
      502,
      error instanceof Error
        ? error.message
        : "Graph subscription renewal failed",
    );
  }
}

export async function unsubscribeChannelConnection(
  actor: Actor,
  id: string,
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel subscription requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== GRAPH)
    throw new ServiceError(
      400,
      "Subscriptions are only supported for Microsoft Graph channels",
    );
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
    .set({
      subscriptionId: null,
      subscriptionExpiresAt: null,
      updatedAt: new Date(),
    })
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
export async function rotateInboundChannelSecret(
  actor: Actor,
  id: string,
): Promise<ConnectionView> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== EMAIL_INBOUND) {
    throw new ServiceError(
      400,
      "Secret rotation here is only supported for inbound email channels",
    );
  }
  await requireChannelFeatureEnabled(actor.tenantId, EMAIL_INBOUND);
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
    );
  }

  const plainSecret = `inb_${randomToken(24)}`;
  const [updated] = await db
    .update(channelConnections)
    .set({ secret: encryptSecret(plainSecret), updatedAt: new Date() })
    .where(
      and(
        eq(channelConnections.id, row.id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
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

export type SmtpTestResult = {
  outcome: "sent" | "failed";
  reason: string | null;
  ticket: null;
  provider: string;
  to: string;
  error: string | null;
};

const OUTBOUND_TEST_TYPES = new Set<string>([SMTP, EMAIL_IMAP, EMAIL_OAUTH]);

/**
 * Admin test action for an outbound mailbox connection (SMTP, IMAP/SMTP or an
 * OAuth support mailbox): send a real test message through the stored
 * credentials, record it in the outbox and audit the attempt without ever
 * logging a password or token.
 */
export async function sendTestSmtpEmail(
  actor: Actor,
  id: string,
): Promise<SmtpTestResult> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (!OUTBOUND_TEST_TYPES.has(row.type))
    throw new ServiceError(
      400,
      "SMTP test emails are only available for SMTP channels",
    );
  await requireChannelFeatureEnabled(actor.tenantId, row.type as ChannelType);
  if (row.status === "disabled")
    throw new ServiceError(400, "Channel is disabled");

  const channelLabel =
    row.type === SMTP
      ? "SMTP"
      : row.type === EMAIL_IMAP
        ? "IMAP / SMTP"
        : "support mailbox";
  let provider =
    row.type === SMTP
      ? "smtp"
      : row.type === EMAIL_IMAP
        ? "email_imap"
        : "email_oauth";
  const subject = `DeskNaija ${channelLabel} test - ${row.name}`;
  const brand = await loadEmailBrand(actor.tenantId);
  const rendered = renderBrandedEmail({
    brand,
    subject,
    content: {
      eyebrow: `${channelLabel} test`,
      heading: "Your support mailbox connection is working",
      preheader:
        "This is a test email sent through your workspace support mailbox connection.",
      greeting: `Hi ${actor.name},`,
      paragraphs: [
        "This is a test email sent through your workspace support mailbox connection.",
        "If you received it, outbound email delivery is working.",
      ],
      details: [
        { label: "Channel", value: row.name },
        { label: "From address", value: row.address },
      ],
      cta: {
        label: "Open channel settings",
        url: `${appUrl()}/dashboard/settings`,
      },
      footnote:
        "You're receiving this because a workspace admin ran a connection test.",
    },
  });
  const body = rendered.text;

  let error: string | null = null;
  if (row.type === SMTP || row.type === EMAIL_IMAP) {
    let password: string | null = null;
    if (row.secret) {
      try {
        password = decryptSecret(row.secret);
      } catch (e) {
        error =
          e instanceof Error
            ? e.message
            : "Mailbox password could not be decrypted";
      }
    }
    if (!error) {
      const rowConfig = (row.config ?? {}) as Record<string, unknown>;
      const smtpConfig =
        row.type === EMAIL_IMAP
          ? {
              host: rowConfig.smtpHost,
              port: rowConfig.smtpPort,
              secure: rowConfig.smtpSecure,
              username: rowConfig.username,
            }
          : rowConfig;
      const resolved = resolveSmtpConnectionConfig(smtpConfig, password);
      if (!resolved.config) {
        error =
          resolved.error ??
          (row.type === EMAIL_IMAP
            ? "IMAP/SMTP connection is not fully configured"
            : "SMTP connection is not fully configured");
      } else {
        try {
          await sendSmtpMail(resolved.config, {
            from: formatFromAddress(row.name, row.address),
            to: actor.email,
            subject,
            text: body,
            html: rendered.html,
          });
        } catch (e) {
          error =
            e instanceof Error
              ? e.message.slice(0, 500)
              : "SMTP delivery failed";
        }
      }
    }
  } else {
    try {
      const resolved = await resolveFreshEmailGrant(row);
      provider = resolved.provider;
      await sendProviderMail({
        provider: resolved.provider,
        config: resolved.config,
        accessToken: resolved.grant.accessToken,
        accountId: resolved.accountId,
        mailbox: resolved.mailbox,
        mail: {
          from: formatFromAddress(row.name, row.address),
          to: actor.email,
          subject,
          text: body,
          html: rendered.html,
        },
      });
    } catch (e) {
      error =
        e instanceof Error
          ? e.message.slice(0, 500)
          : "Mailbox delivery failed";
    }
  }

  const status = error ? "failed" : "sent";
  try {
    await db.insert(emailLog).values({
      tenantId: actor.tenantId,
      to: actor.email,
      subject,
      body,
      kind: "test",
      status,
      provider,
      error,
      ticketId: null,
    });
  } catch (e) {
    console.error("Failed to record mailbox test email log", e);
  }
  await db
    .update(channelConnections)
    .set({
      lastError: error,
      ...(error ? {} : { lastSyncAt: new Date() }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(channelConnections.id, row.id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    );
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.test_email",
    entityType: "channel_connection",
    entityId: row.id,
    details: { provider, status, to: actor.email, error },
  });
  return {
    outcome: error ? "failed" : "sent",
    reason: error,
    ticket: null,
    provider,
    to: actor.email,
    error,
  };
}

/**
 * Admin test action for an inbound email channel: build a realistic inbound
 * email and run it through the exact same normalise -> ingest pipeline as a
 * public webhook delivery (creates a ticket + customer + audit trail).
 */
export async function sendTestInboundEmail(
  actor: Actor,
  id: string,
): Promise<InboundIngestResult> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (row.type !== EMAIL_INBOUND) {
    throw new ServiceError(
      400,
      "Test emails are only available for inbound email channels",
    );
  }
  await requireChannelFeatureEnabled(actor.tenantId, EMAIL_INBOUND);
  if (row.status === "disabled")
    throw new ServiceError(400, "Channel is disabled");

  const now = new Date();
  const nonce = randomToken(9);
  const messageId = `<test-${nonce}@desknaija.local>`;
  const payload = {
    from: {
      address: "test.customer@desknaija.test",
      name: "DeskNaija Test Customer",
    },
    subject: `Test email - ${row.name}`,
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

/**
 * Admin test action for a social channel: build a provider-shaped payload and
 * run it through the same normalise -> ingest pipeline as a live webhook.
 */
export async function sendTestSocialMessage(
  actor: Actor,
  id: string,
): Promise<SocialIngestResult> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (!isSocialChannelType(row.type)) {
    throw new ServiceError(
      400,
      "Test messages are only available for social channels",
    );
  }
  await requireSocialChannelFeatureEnabled(actor.tenantId);
  if (row.status === "disabled")
    throw new ServiceError(400, "Channel is disabled");

  const nonce = randomToken(9);
  const platform: SocialPlatform = row.type;
  const payload = buildTestSocialPayload(platform, nonce);
  const result = await ingestSocialPayload(row.id, payload);
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.test_social",
    entityType: "channel_connection",
    entityId: row.id,
    details: {
      platform,
      outcome: result.outcome,
      ticketId: result.ticket?.id ?? null,
      ticketNumber: result.ticket?.number ?? null,
    },
  });
  return result;
}

export async function sendTestSmsMessage(
  actor: Actor,
  id: string,
): Promise<SmsIngestResult> {
  requireChannelPermission(actor, "channel.manage");
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, id),
        eq(channelConnections.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!row) throw new ServiceError(404, "Channel not found");
  if (!isSmsChannelType(row.type)) {
    throw new ServiceError(
      400,
      "Test messages are only available for SMS channels",
    );
  }
  await requireChannelFeatureEnabled(actor.tenantId, row.type as ChannelType);
  if (row.status === "disabled")
    throw new ServiceError(400, "Channel is disabled");

  const nonce = randomToken(9);
  const payload = {
    id: `test-sms-${nonce}`,
    from: "+2348000000000",
    to: row.address,
    message: [
      "This is a test SMS sent from Settings -> Channels.",
      "It was delivered through the same inbound SMS pipeline as a real message.",
      "",
      `Channel: ${row.name}`,
    ].join("\n"),
    receivedAt: new Date().toISOString(),
    direction: "received",
  };
  const result = await ingestInboundSms(row.id, payload);
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.test_sms",
    entityType: "channel_connection",
    entityId: row.id,
    details: {
      provider: row.type,
      outcome: result.outcome,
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
export async function renewExpiringGraphSubscriptions(): Promise<{
  renewed: number;
  failed: number;
}> {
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
        lt(channelConnections.subscriptionExpiresAt, cutoff),
      ),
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
      const subscription = await renewGraphSubscription(
        config,
        row.subscriptionId,
        60,
      );
      await db
        .update(channelConnections)
        .set({
          subscriptionExpiresAt: new Date(subscription.expirationDateTime),
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, row.id));
      renewed += 1;
    } catch (error) {
      failed += 1;
      await db
        .update(channelConnections)
        .set({
          lastError:
            error instanceof Error
              ? error.message.slice(0, 1000)
              : "Subscription renewal failed",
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
  notification: GraphNotification,
): Promise<{ connectionId: string } | null> {
  if (!notification.subscriptionId && !notification.clientState) return null;
  const rows = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.type, GRAPH));
  const match = rows.find((row) => {
    if (notification.subscriptionId && row.subscriptionId) {
      return (
        row.subscriptionId === notification.subscriptionId &&
        safeEqual(notification.clientState, row.clientState)
      );
    }
    return safeEqual(notification.clientState, row.clientState);
  });
  if (!match) return null;
  return { connectionId: match.id };
}

export { secretHint };
