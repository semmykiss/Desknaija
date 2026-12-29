/**
 * WhatsApp Cloud outbound queue (Phase 2).
 *
 * Staff replies on WhatsApp tickets are never sent inline from the web
 * request. `resolveWhatsAppReplyTarget` first enforces Meta's 24-hour
 * customer-service window on the server, then the reply is written to the
 * `whatsapp_messages` outbox as `queued`. The worker picks queued rows up,
 * calls the app's internal processor, which performs the single Meta Graph
 * API call and records sent/failed state + the shared channel ledger.
 *
 * No access token is ever logged or embedded in a URL: secrets are decrypted
 * only at send time via the existing AES-256-GCM helper.
 */
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  channelMessages,
  customers,
  tenants,
  tickets,
  whatsappMessages,
  whatsappTemplates,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { decryptSecret } from "@/lib/crypto/secrets";
import { isFeatureEnabled } from "@/lib/features";
import { ServiceError } from "@/lib/services/errors";
import { isWhatsAppContactOptedOut } from "@/lib/services/whatsapp-consent";
import { validateTemplateParameters } from "@/lib/services/whatsapp-templates";
import {
  resolveWhatsAppConfig,
  sendWhatsAppMessage,
  sendWhatsAppTemplate,
} from "./whatsapp";

export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Must match `WHATSAPP_RETRY.attempts` in worker/src/queues.ts. */
export const WHATSAPP_SEND_MAX_ATTEMPTS = 5;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WhatsAppWindowState = {
  open: boolean;
  lastInboundAt: Date | null;
  expiresAt: Date | null;
  remainingMs: number;
};

/** Meta allows free-form messages for 24 hours after the customer's last message. */
export function whatsappWindowState(
  lastInboundAt: Date | null,
  now: Date = new Date(),
): WhatsAppWindowState {
  if (!lastInboundAt || Number.isNaN(lastInboundAt.getTime())) {
    return {
      open: false,
      lastInboundAt: null,
      expiresAt: null,
      remainingMs: 0,
    };
  }
  const expiresAt = new Date(lastInboundAt.getTime() + WHATSAPP_WINDOW_MS);
  const remainingMs = expiresAt.getTime() - now.getTime();
  return {
    open: remainingMs > 0,
    lastInboundAt,
    expiresAt,
    remainingMs: Math.max(0, remainingMs),
  };
}

export function assertWhatsAppWindowOpen(
  lastInboundAt: Date | null,
  now: Date = new Date(),
): WhatsAppWindowState {
  const state = whatsappWindowState(lastInboundAt, now);
  if (!state.open) {
    throw new ServiceError(
      409,
      "WhatsApp 24-hour messaging window is closed. Only approved template messages can be sent outside the window.",
    );
  }
  return state;
}

export function normalizeWhatsAppAddress(value: string | null | undefined): string {
  return (value ?? "").replace(/[^0-9]/g, "");
}

export type WhatsAppReplyTarget = {
  connectionId: string;
  to: string;
  fromWaId: string | null;
  lastInboundAt: Date;
  expiresAt: Date;
};

type TicketForWhatsApp = {
  id: string;
  tenantId: string;
  customerId: string | null;
  channel: string;
  metadata?: Record<string, unknown> | null;
};

async function findConnectionForTicket(
  tenantId: string,
  metadata: Record<string, unknown>,
) {
  const preferred =
    typeof metadata.whatsappConnectionId === "string"
      ? metadata.whatsappConnectionId
      : null;
  if (preferred && UUID_RE.test(preferred)) {
    const [row] = await db
      .select()
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.id, preferred),
          eq(channelConnections.tenantId, tenantId),
          eq(channelConnections.type, "whatsapp"),
          ne(channelConnections.status, "disabled"),
        ),
      )
      .limit(1);
    if (row) return row;
  }
  const [fallback] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.tenantId, tenantId),
        eq(channelConnections.type, "whatsapp"),
        ne(channelConnections.status, "disabled"),
      ),
    )
    .orderBy(desc(channelConnections.createdAt))
    .limit(1);
  return fallback ?? null;
}

async function lastInboundAtForContact(args: {
  tenantId: string;
  connectionId: string;
  waId: string;
}): Promise<Date | null> {
  const [ledger] = await db
    .select({ at: whatsappMessages.createdAt })
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.tenantId, args.tenantId),
        eq(whatsappMessages.connectionId, args.connectionId),
        eq(whatsappMessages.direction, "inbound"),
        eq(whatsappMessages.fromWaId, args.waId),
      ),
    )
    .orderBy(desc(whatsappMessages.createdAt))
    .limit(1);
  if (ledger?.at) return ledger.at;

  // Legacy polling-sync tickets only have channel_messages rows.
  const [legacy] = await db
    .select({ at: channelMessages.createdAt })
    .from(channelMessages)
    .where(
      and(
        eq(channelMessages.tenantId, args.tenantId),
        eq(channelMessages.connectionId, args.connectionId),
        eq(channelMessages.direction, "inbound"),
        inArray(channelMessages.fromAddress, [args.waId, `+${args.waId}`]),
      ),
    )
    .orderBy(desc(channelMessages.createdAt))
    .limit(1);
  return legacy?.at ?? null;
}

/**
 * Work out whether a staff reply on a WhatsApp ticket can be sent right now.
 * Returns null for non-WhatsApp tickets or tickets without a usable connection
 * / recipient (so existing fallbacks still apply); throws 409 when the 24-hour
 * window is closed.
 */
export async function resolveWhatsAppReplyTarget(
  ticket: TicketForWhatsApp,
  now: Date = new Date(),
): Promise<WhatsAppReplyTarget | null> {
  if (ticket.channel !== "whatsapp") return null;
  const metadata = ticket.metadata ?? {};
  const connection = await findConnectionForTicket(
    ticket.tenantId,
    metadata,
  );
  if (!connection) return null;

  let to = normalizeWhatsAppAddress(
    typeof metadata.whatsappWaId === "string"
      ? metadata.whatsappWaId
      : null,
  );
  if (!to && ticket.customerId) {
    const [customer] = await db
      .select({ phone: customers.phone })
      .from(customers)
      .where(
        and(
          eq(customers.id, ticket.customerId),
          eq(customers.tenantId, ticket.tenantId),
        ),
      )
      .limit(1);
    to = normalizeWhatsAppAddress(customer?.phone);
  }
  if (!to) return null;

  const lastInboundAt = await lastInboundAtForContact({
    tenantId: ticket.tenantId,
    connectionId: connection.id,
    waId: to,
  });
  const state = assertWhatsAppWindowOpen(lastInboundAt, now);
  return {
    connectionId: connection.id,
    to,
    fromWaId: normalizeWhatsAppAddress(connection.address).slice(0, 50) || null,
    lastInboundAt: lastInboundAt as Date,
    expiresAt: state.expiresAt as Date,
  };
}

/**
 * Read-only 24-hour window snapshot for the ticket UI countdown. Returns null
 * for non-WhatsApp tickets or tickets without a usable connection/recipient.
 * Never throws when the window is closed (unlike resolveWhatsAppReplyTarget).
 */
export async function describeWhatsAppWindowForTicket(
  ticket: TicketForWhatsApp,
  now: Date = new Date(),
): Promise<(WhatsAppWindowState & { serverNow: Date }) | null> {
  if (ticket.channel !== "whatsapp") return null;
  const metadata = ticket.metadata ?? {};
  const connection = await findConnectionForTicket(ticket.tenantId, metadata);
  if (!connection) return null;
  let to = normalizeWhatsAppAddress(
    typeof metadata.whatsappWaId === "string"
      ? metadata.whatsappWaId
      : null,
  );
  if (!to && ticket.customerId) {
    const [customer] = await db
      .select({ phone: customers.phone })
      .from(customers)
      .where(
        and(
          eq(customers.id, ticket.customerId),
          eq(customers.tenantId, ticket.tenantId),
        ),
      )
      .limit(1);
    to = normalizeWhatsAppAddress(customer?.phone);
  }
  if (!to) return null;
  const lastInboundAt = await lastInboundAtForContact({
    tenantId: ticket.tenantId,
    connectionId: connection.id,
    waId: to,
  });
  return {
    ...whatsappWindowState(lastInboundAt, now),
    serverNow: now,
  };
}

export type QueueWhatsAppReplyInput = {
  tenantId: string;
  ticketId: string;
  connectionId: string;
  to: string;
  body: string;
  fromWaId?: string | null;
  /** Internal ticket message id (messages.id) for UI/status correlation. */
  messageId?: string | null;
  messageType?: "text" | "template";
  templateId?: string | null;
  templateName?: string | null;
  templateLanguage?: string | null;
  templateParameters?: string[] | null;
};

export async function insertQueuedWhatsAppMessage(
  input: QueueWhatsAppReplyInput,
): Promise<{ id: string }> {
  const [row] = await db
    .insert(whatsappMessages)
    .values({
      tenantId: input.tenantId,
      connectionId: input.connectionId,
      ticketId: input.ticketId,
      messageId: input.messageId ?? null,
      direction: "outbound",
      messageType: input.messageType ?? "text",
      fromWaId: input.fromWaId
        ? normalizeWhatsAppAddress(input.fromWaId).slice(0, 50) || null
        : null,
      toWaId: normalizeWhatsAppAddress(input.to).slice(0, 50),
      body: input.body,
      templateId: input.templateId ?? null,
      templateName: input.templateName ?? null,
      templateLanguage: input.templateLanguage ?? null,
      templateParameters: input.templateParameters ?? null,
      status: "queued",
      attempts: 0,
    })
    .returning({ id: whatsappMessages.id });
  return { id: row.id };
}

export type WhatsAppQueueDeps = {
  resolveTarget(
    ticket: TicketForWhatsApp,
    now?: Date,
  ): Promise<WhatsAppReplyTarget | null>;
  insertOutbound(input: QueueWhatsAppReplyInput): Promise<{ id: string }>;
};

export type QueueWhatsAppReplyResult =
  | {
      queued: true;
      messageId: string;
      connectionId: string;
      to: string;
      windowExpiresAt: string;
    }
  | { queued: false; reason: "not_whatsapp" | "no_target" };

/**
 * Queue a staff reply for asynchronous WhatsApp delivery. Pure orchestration
 * over injected dependencies so 24-hour blocking and skip paths are testable
 * without a database.
 */
export async function queueWhatsAppReplyForTicket(
  args: {
    ticket: TicketForWhatsApp;
    body: string;
    now?: Date;
  },
  deps: WhatsAppQueueDeps,
): Promise<QueueWhatsAppReplyResult> {
  if (args.ticket.channel !== "whatsapp") {
    return { queued: false, reason: "not_whatsapp" };
  }
  const target = await deps.resolveTarget(args.ticket, args.now);
  if (!target) return { queued: false, reason: "no_target" };
  const inserted = await deps.insertOutbound({
    tenantId: args.ticket.tenantId,
    ticketId: args.ticket.id,
    connectionId: target.connectionId,
    to: target.to,
    body: args.body,
  });
  return {
    queued: true,
    messageId: inserted.id,
    connectionId: target.connectionId,
    to: target.to,
    windowExpiresAt: target.expiresAt.toISOString(),
  };
}

const dbWhatsAppQueueDeps: WhatsAppQueueDeps = {
  resolveTarget: (ticket, now) => resolveWhatsAppReplyTarget(ticket, now),
  insertOutbound: insertQueuedWhatsAppMessage,
};

/** Production helper used by the ticket reply flow. */
export async function queueWhatsAppReplyForTicketDb(args: {
  ticket: TicketForWhatsApp;
  body: string;
  now?: Date;
}): Promise<QueueWhatsAppReplyResult> {
  return queueWhatsAppReplyForTicket(args, dbWhatsAppQueueDeps);
}

/* -------------------------------------------------------------------------- */
/* Outbound processor (called by the worker via internal authenticated route) */
/* -------------------------------------------------------------------------- */

export type WhatsAppOutboundProcessResult = {
  ok: true;
  messageId: string;
  status: "sent" | "duplicate";
  providerMessageId: string | null;
};

export async function processWhatsAppOutboundMessage(
  messageId: string,
  opts: {
    fetchImpl?: typeof fetch;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<WhatsAppOutboundProcessResult> {
  if (!UUID_RE.test(messageId)) {
    throw new ServiceError(400, "Invalid WhatsApp outbound message id");
  }
  const env = opts.env ?? process.env;

  const [row] = await db
    .select()
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.id, messageId),
        eq(whatsappMessages.direction, "outbound"),
      ),
    )
    .limit(1);
  if (!row) {
    throw new ServiceError(404, "WhatsApp outbound message not found");
  }
  if (row.status === "sent" || row.status === "delivered" || row.status === "read") {
    return {
      ok: true,
      messageId: row.id,
      status: "duplicate",
      providerMessageId: row.externalId,
    };
  }
  if (row.status === "failed") {
    // Already exhausted (or terminal failure); the worker must not resend.
    return {
      ok: true,
      messageId: row.id,
      status: "duplicate",
      providerMessageId: row.externalId,
    };
  }

  const attempts = row.attempts + 1;
  const to = normalizeWhatsAppAddress(row.toWaId);
  const body = row.body ?? "";

  const fail = async (message: string, final: boolean): Promise<never> => {
    const safe = message.slice(0, 500);
    await db
      .update(whatsappMessages)
      .set({
        status: final ? "failed" : "queued",
        error: safe,
        attempts,
        updatedAt: new Date(),
      })
      .where(eq(whatsappMessages.id, row.id));
    if (final && row.ticketId) {
      await writeAudit({
        tenantId: row.tenantId,
        actorName: "WhatsApp worker",
        action: "ticket.whatsapp_reply_failed",
        entityType: "ticket",
        entityId: row.ticketId,
        details: {
          messageId: row.id,
          attempts,
          error: safe.slice(0, 200),
        },
      });
    }
    throw new ServiceError(502, `WhatsApp send failed: ${safe.slice(0, 200)}`);
  };

  if (!to) return fail("WhatsApp recipient number is missing", true);
  const isTemplate = row.messageType === "template";
  if (!isTemplate && (row.messageType !== "text" || !body.trim())) {
    return fail("Only non-empty text replies and approved templates are supported", true);
  }

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, row.tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("whatsapp", tenant.settings)) {
    return fail("WhatsApp channel is disabled for this tenant", true);
  }

  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, row.connectionId),
        eq(channelConnections.tenantId, row.tenantId),
        eq(channelConnections.type, "whatsapp"),
      ),
    )
    .limit(1);
  if (!connection) {
    return fail("WhatsApp connection not found", true);
  }

  let accessToken: string | null = null;
  if (connection.secret) {
    try {
      accessToken = decryptSecret(connection.secret, env);
    } catch {
      return fail(
        "WhatsApp connection credentials could not be decrypted; check APP_ENCRYPTION_KEY",
        true,
      );
    }
  }
  const config = resolveWhatsAppConfig(
    {
      address: connection.address,
      config: (connection.config ?? {}) as Record<string, unknown>,
      secret: accessToken,
    },
    env,
  );
  if (!config) {
    return fail("WhatsApp connection is missing its phone number id or access token", true);
  }

  let result: Awaited<ReturnType<typeof sendWhatsAppMessage>>;
  if (isTemplate) {
    if (!row.templateName || !row.templateLanguage) {
      return fail("WhatsApp template name/language is missing", true);
    }
    const templateFilters = [
      eq(whatsappTemplates.tenantId, row.tenantId),
      eq(whatsappTemplates.connectionId, connection.id),
    ];
    const [template] = row.templateId
      ? await db
          .select()
          .from(whatsappTemplates)
          .where(
            and(eq(whatsappTemplates.id, row.templateId), ...templateFilters),
          )
          .limit(1)
      : await db
          .select()
          .from(whatsappTemplates)
          .where(
            and(
              eq(whatsappTemplates.name, row.templateName),
              eq(whatsappTemplates.language, row.templateLanguage),
              ...templateFilters,
            ),
          )
          .limit(1);
    if (!template) {
      return fail(
        "WhatsApp template is no longer available for this connection",
        true,
      );
    }
    if (!template.isActive) {
      return fail("WhatsApp template has been disabled", true);
    }
    if ((template.status ?? "").toLowerCase() !== "approved") {
      return fail("Only approved WhatsApp templates can be sent", true);
    }
    // Phase 5 consent re-check at send time: covers rows queued before the
    // customer replied STOP.
    if (
      await isWhatsAppContactOptedOut({
        tenantId: row.tenantId,
        connectionId: row.connectionId,
        waId: to,
      })
    ) {
      return fail(
        "Recipient has opted out of WhatsApp messages (STOP)",
        true,
      );
    }
    let parameters: string[];
    try {
      parameters = validateTemplateParameters(
        template.components,
        row.templateParameters ?? [],
      );
    } catch (error) {
      return fail(
        error instanceof Error ? error.message : "Invalid template parameters",
        true,
      );
    }
    try {
      result = await sendWhatsAppTemplate(
        config,
        {
          to,
          name: template.name,
          language: template.language,
          parameters,
        },
        opts.fetchImpl ?? fetch,
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "WhatsApp template send failed";
      return fail(message, attempts >= WHATSAPP_SEND_MAX_ATTEMPTS);
    }
  } else {
    try {
      result = await sendWhatsAppMessage(
        config,
        { to, type: "text", text: body },
        opts.fetchImpl ?? fetch,
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "WhatsApp send failed";
      return fail(message, attempts >= WHATSAPP_SEND_MAX_ATTEMPTS);
    }
  }
  if (!result.messageId) {
    return fail(
      "WhatsApp API response did not include a message id",
      attempts >= WHATSAPP_SEND_MAX_ATTEMPTS,
    );
  }

  const externalId = result.messageId.slice(0, 512);
  const sentAt = new Date();
  await db
    .update(whatsappMessages)
    .set({
      externalId,
      status: "sent",
      error: null,
      attempts,
      updatedAt: sentAt,
    })
    .where(eq(whatsappMessages.id, row.id));

  await db
    .insert(channelMessages)
    .values({
      tenantId: row.tenantId,
      connectionId: connection.id,
      externalId: `out:${externalId}`.slice(0, 512),
      internetMessageId: null,
      conversationId: null,
      direction: "outbound",
      ticketId: row.ticketId,
      fromAddress: connection.address.slice(0, 320),
      subject: body.replace(/\s+/g, " ").trim().slice(0, 400),
      status: "sent",
      receivedAt: sentAt,
    })
    .onConflictDoNothing();

  await db
    .update(channelConnections)
    .set({
      lastSyncAt: sentAt,
      lastError: null,
      status: "active",
      updatedAt: sentAt,
    })
    .where(eq(channelConnections.id, connection.id));

  if (row.ticketId) {
    await writeAudit({
      tenantId: row.tenantId,
      actorName: "WhatsApp worker",
      action: "ticket.whatsapp_reply",
      entityType: "ticket",
      entityId: row.ticketId,
      details: {
        messageId: row.id,
        providerMessageId: externalId,
        connectionId: connection.id,
      },
    });
  }
  return {
    ok: true,
    messageId: row.id,
    status: "sent",
    providerMessageId: externalId,
  };
}

