import { Resend } from "resend";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  channelMessages,
  emailLog,
  tenants,
} from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { decryptSecret } from "@/lib/crypto/secrets";
import { resolveGraphConfig, sendGraphMail } from "@/lib/channels/graph";
import { sendProviderMail } from "@/lib/channels/email-providers";
import { resolveFreshEmailGrant } from "@/lib/channels/email-token";
import {
  resolveSmtpConfig,
  resolveSmtpConnectionConfig,
  sendSmtpMail,
} from "@/lib/email-smtp";
import {
  getSettings,
  type EmailNotificationSettings,
  type EmailSettings,
  type TenantSettings,
} from "@/lib/settings";
import {
  renderBrandedEmail,
  resolveEmailBrand,
  type BrandedEmailContent,
  type EmailBrand,
} from "@/lib/email-templates";

export type EmailKind =
  | "notification"
  | "reply"
  | "acknowledgement"
  | "csat"
  | "invite"
  | "password_reset"
  | "agent_notification"
  | "test";

export type SendEmailInput = {
  tenantId: string;
  to: string;
  /** Carbon-copy addresses (ticket Reply All). */
  cc?: string[];
  subject: string;
  /** Plain-text body. Optional when `content` is supplied (text is derived). */
  body?: string;
  /** Structured content rendered into the branded HTML email. */
  content?: BrandedEmailContent;
  kind?: EmailKind;
  ticketId?: string | null;
  replyTo?: string;
};

/** Internal email shape after branding/HTML rendering. */
type RenderedEmail = SendEmailInput & { body: string; html: string };

export type SendEmailResult = {
  status: "sent" | "stub" | "failed" | "skipped";
  provider?: string;
  error?: string;
};

/** Kinds that are transactional and always send, regardless of notification switches. */
const ALWAYS_SEND_KINDS: ReadonlySet<EmailKind> = new Set([
  "invite",
  "password_reset",
  "test",
]);

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const FALLBACK_FROM_NAME = "DeskNaija Support";
const FALLBACK_FROM_EMAIL = "support@desknaija.demo";

export function appUrl(): string {
  return process.env.NEXTAUTH_URL ?? "http://localhost:3000";
}

/**
 * Resolve the email brand for a workspace: portal brand name, tagline, logo
 * and accent colour, falling back to the workspace name and DeskNaija navy.
 */
export async function loadEmailBrand(tenantId: string): Promise<EmailBrand> {
  const [tenant] = await db
    .select({ name: tenants.name, settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return resolveEmailBrand({
    workspaceName: tenant?.name,
    portal: getSettings(tenant?.settings).portal,
    appUrl: appUrl(),
  });
}

/**
 * Turn a plain-text body into structured content for legacy callers that do
 * not pass `content` (paragraphs separated by blank lines).
 */
export function legacyEmailContent(
  subject: string,
  body: string,
): BrandedEmailContent {
  const paragraphs = body
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return { heading: subject, paragraphs };
}

// ---------------------------------------------------------------------------
// Sender + notification settings (pure)
// ---------------------------------------------------------------------------

/** Parse `"Name <addr>"`, `"addr"` or a bare address; returns null parts when invalid. */
export function parseFromHeader(raw: string | null | undefined): {
  name: string | null;
  email: string | null;
} {
  if (typeof raw !== "string") return { name: null, email: null };
  const text = raw.trim();
  if (!text) return { name: null, email: null };
  const angle = text.match(/^(.*?)<([^<>]+)>\s*$/);
  if (angle) {
    const name =
      angle[1]
        .trim()
        .replace(/^["']|["']$/g, "")
        .trim() || null;
    const email = angle[2].trim().toLowerCase();
    return { name, email: EMAIL_RE.test(email) ? email : null };
  }
  const email = text.toLowerCase();
  return { name: null, email: EMAIL_RE.test(email) ? email : null };
}

/** Escape a display name for the From header (also strips CR/LF). */
export function escapeDisplayName(name: string): string {
  return name
    .replace(/[\r\n]+/g, " ")
    .replace(/["\\]/g, "\\$&")
    .trim();
}

export function formatFromAddress(
  name: string | null | undefined,
  email: string,
): string {
  const clean = typeof name === "string" ? escapeDisplayName(name) : "";
  return clean ? `${clean} <${email}>` : email;
}

/**
 * Resolve the From header for outbound email: workspace `email.fromName` /
 * `email.fromEmail` override the server default (`EMAIL_FROM`). A workspace
 * that sets only a sender address sends as that bare address; setting a name
 * keeps the server email until a sender address is also set.
 */
export function resolveEmailSender(
  emailSettings:
    Pick<EmailSettings, "fromName" | "fromEmail"> | null | undefined,
  env: Record<string, string | undefined> = process.env,
): { name: string | null; email: string; from: string } {
  const envParsed = parseFromHeader(env.EMAIL_FROM);
  const envName = envParsed.name ?? FALLBACK_FROM_NAME;
  const envEmail = envParsed.email ?? FALLBACK_FROM_EMAIL;

  const customName =
    typeof emailSettings?.fromName === "string"
      ? emailSettings.fromName.trim()
      : "";
  const rawCustomEmail =
    typeof emailSettings?.fromEmail === "string"
      ? emailSettings.fromEmail.trim().toLowerCase()
      : "";
  const customEmail =
    rawCustomEmail && EMAIL_RE.test(rawCustomEmail) ? rawCustomEmail : null;

  if (!customEmail && !customName) {
    return {
      name: envName,
      email: envEmail,
      from: formatFromAddress(envName, envEmail),
    };
  }
  const email = customEmail ?? envEmail;
  const name = customName || (customEmail ? null : envName);
  return { name, email, from: formatFromAddress(name, email) };
}

/** Support email (`portal.supportEmail`) doubles as the Reply-To when valid. */
export function resolveReplyTo(
  settings: Pick<TenantSettings, "portal"> | null | undefined,
): string | undefined {
  const raw = settings?.portal?.supportEmail;
  if (typeof raw !== "string") return undefined;
  const email = raw.trim().toLowerCase();
  return email && EMAIL_RE.test(email) ? email : undefined;
}

/**
 * Whether an email of this kind may send under the workspace's notification
 * switches. Transactional kinds always send; notification kinds obey the
 * master switch and their per-event toggle.
 */
export function isEmailNotificationEnabled(
  kind: EmailKind | undefined,
  notifications: Required<EmailNotificationSettings>,
): boolean {
  const k = kind ?? "notification";
  if (ALWAYS_SEND_KINDS.has(k)) return true;
  if (!notifications.enabled) return false;
  switch (k) {
    case "reply":
      return notifications.replies;
    case "acknowledgement":
      return notifications.acknowledgements;
    case "csat":
      return notifications.csat;
    case "agent_notification":
      return notifications.agentNotifications;
    default:
      return true;
  }
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

type TenantRow = typeof tenants.$inferSelect;

type GraphAttempt = {
  status: "sent" | "failed";
  provider: "graph";
  error?: string;
};

/**
 * Deliver through the tenant's Microsoft Graph channel when one is connected
 * and the feature is enabled. Returns null when Graph is not applicable.
 * Graph always sends from the connected mailbox; the support email is used as
 * Reply-To when the caller did not pass one.
 */
async function tryGraphDelivery(
  input: RenderedEmail,
  tenant: TenantRow | undefined,
  replyTo: string | undefined,
): Promise<GraphAttempt | null> {
  if (!tenant || !isFeatureEnabled("emailGraph", tenant.settings)) return null;

  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.tenantId, input.tenantId),
        eq(channelConnections.type, "email_graph"),
        eq(channelConnections.status, "active"),
      ),
    )
    .orderBy(channelConnections.createdAt)
    .limit(1);
  if (!connection) return null;

  let secret: string | null = null;
  if (connection.secret) {
    try {
      secret = decryptSecret(connection.secret);
    } catch (error) {
      return {
        status: "failed",
        provider: "graph",
        error:
          error instanceof Error
            ? error.message
            : "Channel secret could not be decrypted",
      };
    }
  }
  const config = resolveGraphConfig({
    address: connection.address,
    config: (connection.config ?? {}) as Record<string, unknown>,
    secret,
  });
  if (!config) {
    return {
      status: "failed",
      provider: "graph",
      error:
        "Graph channel is not fully configured (tenant id, client id, client secret, mailbox)",
    };
  }

  // Thread replies onto the last message we handled for this ticket.
  let inReplyTo: string | null = null;
  let conversationId: string | null = null;
  if (input.ticketId) {
    const [last] = await db
      .select({
        internetMessageId: channelMessages.internetMessageId,
        conversationId: channelMessages.conversationId,
      })
      .from(channelMessages)
      .where(
        and(
          eq(channelMessages.tenantId, input.tenantId),
          eq(channelMessages.ticketId, input.ticketId),
          isNotNull(channelMessages.internetMessageId),
        ),
      )
      .orderBy(desc(channelMessages.createdAt))
      .limit(1);
    if (last?.internetMessageId) {
      inReplyTo = last.internetMessageId;
      conversationId = last.conversationId ?? null;
    }
  }

  try {
    const { messageId } = await sendGraphMail(config, {
      to: input.to,
      cc: input.cc,
      subject: input.subject,
      body: input.body,
      html: input.html,
      replyTo,
      inReplyTo,
      references: inReplyTo ? [inReplyTo] : [],
    });

    // Record the outbound message so later replies (both directions) thread.
    await db
      .insert(channelMessages)
      .values({
        tenantId: input.tenantId,
        connectionId: connection.id,
        externalId: `out:${messageId}`,
        internetMessageId: messageId,
        conversationId,
        direction: "outbound",
        ticketId: input.ticketId ?? null,
        fromAddress: config.mailbox.toLowerCase(),
        subject: input.subject.slice(0, 400),
        toAddresses: [input.to],
        ccAddresses: input.cc ?? [],
        status: "sent",
        receivedAt: new Date(),
      })
      .onConflictDoNothing();

    return { status: "sent", provider: "graph" };
  } catch (error) {
    return {
      status: "failed",
      provider: "graph",
      error:
        error instanceof Error
          ? error.message.slice(0, 500)
          : "Graph delivery failed",
    };
  }
}

type OAuthMailboxAttempt = {
  status: "sent" | "failed";
  provider: string;
  error?: string;
};

/**
 * Deliver through a workspace support mailbox connected via provider OAuth
 * (Microsoft 365, Google / Google Workspace, Zoho Mail). Returns null when no
 * active OAuth mailbox connection exists so the caller can fall through.
 */
async function tryOAuthMailboxDelivery(
  input: RenderedEmail,
  tenant: TenantRow | undefined,
  replyTo: string | undefined,
): Promise<OAuthMailboxAttempt | null> {
  if (!tenant || !isFeatureEnabled("emailGraph", tenant.settings)) return null;

  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.tenantId, input.tenantId),
        eq(channelConnections.type, "email_oauth"),
        eq(channelConnections.status, "active"),
      ),
    )
    .orderBy(channelConnections.createdAt)
    .limit(1);
  if (!connection) return null;

  let provider = "email_oauth";
  try {
    const resolved = await resolveFreshEmailGrant(connection);
    provider = resolved.provider;

    // Thread replies onto the last message we handled for this ticket.
    let inReplyTo: string | null = null;
    let conversationId: string | null = null;
    if (input.ticketId) {
      const [last] = await db
        .select({
          internetMessageId: channelMessages.internetMessageId,
          conversationId: channelMessages.conversationId,
        })
        .from(channelMessages)
        .where(
          and(
            eq(channelMessages.tenantId, input.tenantId),
            eq(channelMessages.ticketId, input.ticketId),
            isNotNull(channelMessages.internetMessageId),
          ),
        )
        .orderBy(desc(channelMessages.createdAt))
        .limit(1);
      if (last?.internetMessageId) {
        inReplyTo = last.internetMessageId;
        conversationId = last.conversationId ?? null;
      }
    }

    const { messageId } = await sendProviderMail({
      provider: resolved.provider,
      config: resolved.config,
      accessToken: resolved.grant.accessToken,
      accountId: resolved.accountId,
      mailbox: resolved.mailbox,
      mail: {
        from: formatFromAddress(connection.name, connection.address),
        to: input.to,
        cc: input.cc,
        subject: input.subject,
        text: input.body,
        html: input.html,
        replyTo,
        inReplyTo,
        references: inReplyTo ? [inReplyTo] : [],
      },
    });

    await db
      .insert(channelMessages)
      .values({
        tenantId: input.tenantId,
        connectionId: connection.id,
        externalId: `out:${messageId}`,
        internetMessageId: messageId,
        conversationId,
        direction: "outbound",
        ticketId: input.ticketId ?? null,
        fromAddress: resolved.mailbox,
        subject: input.subject.slice(0, 400),
        toAddresses: [input.to],
        ccAddresses: input.cc ?? [],
        status: "sent",
        receivedAt: new Date(),
      })
      .onConflictDoNothing();
    await db
      .update(channelConnections)
      .set({ lastError: null, lastSyncAt: new Date(), updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id));
    return { status: "sent", provider };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Mailbox delivery failed";
    await db
      .update(channelConnections)
      .set({ lastError: message, updatedAt: new Date() })
      .where(eq(channelConnections.id, connection.id))
      .catch(() => {});
    return { status: "failed", provider, error: message };
  }
}

/**
 * Deliver through generic SMTP: first the workspace's active `smtp` or
 * `email_imap` channel connection (credentials stored encrypted, configurable
 * in Settings -> Channels), otherwise `SMTP_HOST` etc. from server env
 * (ZeptoMail, Brevo, Mailgun, Postmark, SES, a local relay, ...). Returns null
 * when neither is configured so the caller can fall through to Resend/stub.
 *
 * A workspace channel sends from its configured sender address; an env SMTP
 * setup uses the workspace/server sender identity. A connection that exists
 * but is misconfigured fails under its provider instead of silently falling
 * back.
 */
async function trySmtpDelivery(
  input: RenderedEmail,
  tenant: TenantRow | undefined,
  sender: { name: string | null; email: string; from: string },
  replyTo: string | undefined,
): Promise<{
  status: "sent" | "failed";
  provider: "smtp" | "email_imap";
  error?: string;
} | null> {
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.tenantId, input.tenantId),
        inArray(channelConnections.type, ["smtp", "email_imap"]),
        eq(channelConnections.status, "active"),
      ),
    )
    .orderBy(channelConnections.createdAt)
    .limit(1);
  const providerName: "smtp" | "email_imap" =
    connection?.type === "email_imap" ? "email_imap" : "smtp";

  let config: ReturnType<typeof resolveSmtpConfig>["config"] = null;
  let from = sender.from;
  let connectionId: string | null = null;

  if (connection) {
    if (tenant && !isFeatureEnabled("emailGraph", tenant.settings)) return null;
    connectionId = connection.id;
    let password: string | null = null;
    if (connection.secret) {
      try {
        password = decryptSecret(connection.secret);
      } catch (error) {
        return {
          status: "failed",
          provider: providerName,
          error:
            error instanceof Error
              ? error.message.slice(0, 500)
              : "Mailbox password could not be decrypted",
        };
      }
    }
    const connectionConfig = (connection.config ?? {}) as Record<
      string,
      unknown
    >;
    const resolved =
      connection.type === "email_imap"
        ? resolveSmtpConnectionConfig(
            {
              host: connectionConfig.smtpHost,
              port: connectionConfig.smtpPort,
              secure: connectionConfig.smtpSecure,
              username: connectionConfig.username,
            },
            password,
          )
        : resolveSmtpConnectionConfig(connectionConfig, password);
    if (!resolved.config) {
      return {
        status: "failed",
        provider: providerName,
        error:
          resolved.error ??
          (connection.type === "email_imap"
            ? "IMAP/SMTP channel is not fully configured"
            : "SMTP channel is not fully configured"),
      };
    }
    config = resolved.config;
    from = formatFromAddress(sender.name, connection.address);
  } else {
    const resolved = resolveSmtpConfig();
    if (!resolved.configured && !resolved.error) return null;
    if (!resolved.config) {
      return {
        status: "failed",
        provider: "smtp",
        error: resolved.error ?? "SMTP is not configured",
      };
    }
    config = resolved.config;
  }

  try {
    const built = await sendSmtpMail(config, {
      from,
      to: input.to,
      cc: input.cc,
      subject: input.subject,
      text: input.body,
      html: input.html,
      ...(replyTo ? { replyTo } : {}),
    });
    if (connectionId && connection) {
      // Keep an outbound record alongside other channel traffic for context.
      await db
        .insert(channelMessages)
        .values({
          tenantId: input.tenantId,
          connectionId,
          externalId: `out:${built.messageId}`,
          internetMessageId: built.messageId,
          direction: "outbound",
          ticketId: input.ticketId ?? null,
          fromAddress: connection.address.toLowerCase(),
          subject: input.subject.slice(0, 400),
          toAddresses: [input.to],
          ccAddresses: input.cc ?? [],
          status: "sent",
          receivedAt: new Date(),
        })
        .onConflictDoNothing();
      await db
        .update(channelConnections)
        .set({ lastError: null, lastSyncAt: new Date(), updatedAt: new Date() })
        .where(eq(channelConnections.id, connectionId));
    }
    return { status: "sent", provider: providerName };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "SMTP delivery failed";
    if (connectionId) {
      await db
        .update(channelConnections)
        .set({ lastError: message, updatedAt: new Date() })
        .where(eq(channelConnections.id, connectionId))
        .catch(() => {});
    }
    return {
      status: "failed",
      provider: providerName,
      error: message,
    };
  }
}

async function recordEmailLog(
  input: RenderedEmail,
  kind: EmailKind,
  status: string,
  provider: string,
  error?: string,
) {
  try {
    await db.insert(emailLog).values({
      tenantId: input.tenantId,
      to: input.to,
      subject: input.subject,
      body: input.body,
      kind,
      status,
      provider,
      error: error ?? null,
      ticketId: input.ticketId ?? null,
    });
  } catch (e) {
    console.error("Failed to record email log", e);
  }
}

/**
 * Sends an email through the tenant's Graph channel when connected, otherwise
 * through a connected OAuth support mailbox (Microsoft 365, Google / Google
 * Workspace, Zoho Mail), otherwise via SMTP / IMAP+SMTP channel or the
 * `SMTP_HOST` environment, then Resend when a real API key is configured.
 * Notification emails respect the workspace notification switches from
 * Settings -> Email. Every attempt, including suppressed ones, is recorded in
 * the outbox; with no provider it is logged as `stub` so nothing is lost in
 * demo/dev mode.
 */
export async function sendEmail(
  input: SendEmailInput,
): Promise<SendEmailResult> {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, input.tenantId))
    .limit(1);
  const settings = getSettings(tenant?.settings);
  const kind = input.kind ?? "notification";

  // Render the branded HTML once; all providers and the outbox share it.
  const brand = resolveEmailBrand({
    workspaceName: tenant?.name,
    portal: settings.portal,
    appUrl: appUrl(),
  });
  const content =
    input.content ??
    legacyEmailContent(input.subject, input.body ?? "");
  const rendered = renderBrandedEmail({ brand, content, subject: input.subject });
  const email: RenderedEmail = {
    ...input,
    body: input.body ?? rendered.text,
    html: rendered.html,
  };

  if (!isEmailNotificationEnabled(kind, settings.email.notifications)) {
    const error = "Email notifications are disabled in workspace settings";
    await recordEmailLog(email, kind, "skipped", "disabled", error);
    return { status: "skipped", provider: "disabled", error };
  }

  const replyTo = input.replyTo ?? resolveReplyTo(settings);
  let status: SendEmailResult["status"] = "stub";
  let provider = "stub";
  let error: string | undefined;

  const graph = await tryGraphDelivery(email, tenant, replyTo).catch((e) => ({
    status: "failed" as const,
    provider: "graph" as const,
    error: e instanceof Error ? e.message : "Graph delivery failed",
  }));

  if (graph) {
    status = graph.status;
    provider = graph.provider;
    error = graph.error;
  } else {
    const oauthMailbox = await tryOAuthMailboxDelivery(
      email,
      tenant,
      replyTo,
    ).catch((e) => ({
      status: "failed" as const,
      provider: "email_oauth",
      error: e instanceof Error ? e.message : "Mailbox delivery failed",
    }));
    if (oauthMailbox) {
      status = oauthMailbox.status;
      provider = oauthMailbox.provider;
      error = oauthMailbox.error;
    } else {
      const sender = resolveEmailSender(settings.email);
      const smtp = await trySmtpDelivery(email, tenant, sender, replyTo);
      if (smtp) {
        status = smtp.status;
        provider = smtp.provider;
        error = smtp.error;
      } else {
        const apiKey = process.env.RESEND_API_KEY;
        provider = "resend";
        if (apiKey && !apiKey.startsWith("re_placeholder")) {
          try {
            const resend = new Resend(apiKey);
            const result = await resend.emails.send({
              from: sender.from,
              to: email.to,
              ...(email.cc?.length ? { cc: email.cc } : {}),
              subject: email.subject,
              html: email.html,
              ...(replyTo ? { replyTo } : {}),
            });
            if (result.error) {
              status = "failed";
              error = result.error.message;
            } else {
              status = "sent";
            }
          } catch (e) {
            status = "failed";
            error = e instanceof Error ? e.message : "Unknown email error";
          }
        } else {
          // No provider: keep the stub outbox behaviour but label it honestly.
          provider = "stub";
        }
      }
    }
  }

  await recordEmailLog(email, kind, status, provider, error);
  return { status, provider, error };
}
