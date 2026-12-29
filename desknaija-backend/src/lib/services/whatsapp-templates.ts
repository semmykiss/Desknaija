/**
 * WhatsApp message templates (Phase 4).
 *
 * Templates are authored/approved in Meta's WhatsApp Manager; this service
 * only caches them from the official Graph API, lets a company admin pick
 * which approved templates are available in the composer, and queues a
 * template send from a ticket. Template sends are the ONLY way to message a
 * customer outside Meta's 24-hour customer-service window.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  customers,
  messages,
  tenants,
  tickets,
  whatsappMessages,
  whatsappTemplates,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { decryptSecret } from "@/lib/crypto/secrets";
import { isFeatureEnabled } from "@/lib/features";
import { ServiceError } from "@/lib/services/errors";
import {
  assertWhatsAppConsentAllowsBusinessInitiated,
  isWhatsAppContactOptedOut,
} from "@/lib/services/whatsapp-consent";
import {
  listWhatsAppTemplates as fetchMetaTemplates,
  type WhatsAppTemplateRecord,
} from "@/lib/channels/whatsapp";
import { resolveStatusStage, getTicketStatusKeyForStage } from "./ticket-statuses";
import type { Actor } from "@/lib/authz/policy";

export type WhatsAppTemplateRow = typeof whatsappTemplates.$inferSelect;

type Component = Record<string, unknown>;

/** Find the BODY component of a template, if present. */
export function templateBodyComponent(
  components: unknown,
): { text: string; example: string | null } | null {
  if (!Array.isArray(components)) return null;
  for (const raw of components) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const c = raw as Component;
    const type = typeof c.type === "string" ? c.type.toUpperCase() : "";
    if (type !== "BODY") continue;
    const text = typeof c.text === "string" ? c.text : "";
    if (!text) return null;
    const example =
      c.example && typeof c.example === "object" && !Array.isArray(c.example)
        ? Array.isArray((c.example as { body_text?: unknown }).body_text)
          ? ((c.example as { body_text: unknown[] }).body_text[0] as unknown[] | undefined)?.[0]
          : null
        : null;
    return {
      text,
      example: typeof example === "string" ? example : null,
    };
  }
  return null;
}

/** Highest positional variable (`{{n}}`) referenced by the template body. */
export function templateVariableCount(components: unknown): number {
  const body = templateBodyComponent(components);
  if (!body) return 0;
  let max = 0;
  const re = /\{\{\s*(\d+)\s*\}\}/g;
  for (const match of body.text.matchAll(re)) {
    const n = Number(match[1]);
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max;
}

/**
 * Validate and normalise body parameters (text variables only; components
 * such as buttons/headers are not sent from the composer).
 */
export function validateTemplateParameters(
  components: unknown,
  parameters: unknown,
): string[] {
  const required = templateVariableCount(components);
  if (parameters === undefined || parameters === null) {
    if (required === 0) return [];
    throw new ServiceError(
      400,
      `This template needs ${required} parameter${required === 1 ? "" : "s"}`,
    );
  }
  if (!Array.isArray(parameters)) {
    throw new ServiceError(400, "Template parameters must be an array of strings");
  }
  if (required === 0 && parameters.length > 0) {
    throw new ServiceError(400, "This template does not take any parameters");
  }
  if (parameters.length !== required) {
    throw new ServiceError(
      400,
      `This template needs ${required} parameter${required === 1 ? "" : "s"}`,
    );
  }
  return parameters.map((value, index) => {
    if (typeof value !== "string") {
      throw new ServiceError(400, `Parameter ${index + 1} must be text`);
    }
    const text = value.trim();
    if (!text) {
      throw new ServiceError(400, `Parameter ${index + 1} is required`);
    }
    if (text.length > 1024) {
      throw new ServiceError(400, `Parameter ${index + 1} is too long`);
    }
    return text;
  });
}

/** Render the template body with supplied values for the ticket timeline. */
export function renderTemplateBody(
  components: unknown,
  parameters: string[],
): string {
  const body = templateBodyComponent(components);
  if (!body) return "";
  return body.text.replace(/\{\{\s*(\d+)\s*\}\}/g, (match, raw) => {
    const index = Number(raw) - 1;
    return index >= 0 && index < parameters.length ? parameters[index] : match;
  });
}

export function isTemplateApproved(row: {
  status: string | null;
}): boolean {
  return (row.status ?? "").toLowerCase() === "approved";
}

function businessAccountIdFor(
  config: Record<string, unknown>,
  env: Record<string, string | undefined>,
): string | null {
  const fromConfig =
    typeof config.businessAccountId === "string" &&
    config.businessAccountId.trim()
      ? config.businessAccountId.trim()
      : typeof config.wabaId === "string" && config.wabaId.trim()
        ? config.wabaId.trim()
        : null;
  return fromConfig || env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() || null;
}

/**
 * Sync available templates from Meta for one or all active WhatsApp
 * connections of the actor's tenant. Upserts by (connection, name, language)
 * so local enabled/disabled choices survive re-sync for existing rows except
 * that brand new rows are enabled by default.
 */
export async function syncWhatsAppTemplates(
  actor: Actor,
  opts: {
    connectionId?: string | null;
    fetchImpl?: typeof fetch;
    env?: Record<string, string | undefined>;
    now?: Date;
  } = {},
): Promise<{ synced: number; templates: WhatsAppTemplateRow[] }> {
  const env = opts.env ?? process.env;
  const tenantId = actor.tenantId;
  const now = opts.now ?? new Date();

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!isFeatureEnabled("whatsapp", tenant?.settings)) {
    throw new ServiceError(404, "WhatsApp is disabled for this workspace");
  }

  const filters = [
    eq(channelConnections.tenantId, tenantId),
    eq(channelConnections.type, "whatsapp"),
    ne(channelConnections.status, "disabled"),
  ];
  if (opts.connectionId) {
    filters.push(eq(channelConnections.id, opts.connectionId));
  }
  const connections = await db
    .select()
    .from(channelConnections)
    .where(and(...filters));
  if (!connections.length) {
    throw new ServiceError(404, "No active WhatsApp connection found");
  }

  const syncedIds: string[] = [];
  let synced = 0;
  for (const connection of connections) {
    const config = (connection.config ?? {}) as Record<string, unknown>;
    const businessAccountId = businessAccountIdFor(config, env);
    if (!businessAccountId) {
      throw new ServiceError(
        400,
        "WhatsApp connection is missing its business account id (config.businessAccountId or WHATSAPP_BUSINESS_ACCOUNT_ID)",
      );
    }
    let accessToken: string | null = null;
    if (connection.secret) {
      try {
        accessToken = decryptSecret(connection.secret, env);
      } catch {
        throw new ServiceError(
          400,
          "WhatsApp connection credentials could not be decrypted; check APP_ENCRYPTION_KEY",
        );
      }
    } else {
      accessToken = env.WHATSAPP_ACCESS_TOKEN?.trim() || null;
    }
    if (!accessToken) {
      throw new ServiceError(
        400,
        "WhatsApp connection is missing its access token",
      );
    }

    let metaTemplates: WhatsAppTemplateRecord[];
    try {
      metaTemplates = await fetchMetaTemplates(
        { accessToken, businessAccountId },
        { env, fetchImpl: opts.fetchImpl },
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Template sync failed";
      throw new ServiceError(
        502,
        `Could not load templates from Meta: ${message.slice(0, 200)}`,
      );
    }

    for (const template of metaTemplates) {
      const status = template.status.toLowerCase();
      await db
        .insert(whatsappTemplates)
        .values({
          tenantId,
          connectionId: connection.id,
          externalId: template.id?.slice(0, 200) ?? null,
          name: template.name.slice(0, 512),
          language: template.language.slice(0, 32),
          category: template.category?.slice(0, 60) ?? null,
          status: status.slice(0, 40),
          parameterFormat: template.parameterFormat?.slice(0, 20) ?? null,
          components: template.components,
          rejectedReason: template.rejectedReason,
          qualityScore: template.qualityScore,
          isActive: true,
          lastSyncedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            whatsappTemplates.tenantId,
            whatsappTemplates.connectionId,
            whatsappTemplates.name,
            whatsappTemplates.language,
          ],
          set: {
            externalId: template.id?.slice(0, 200) ?? null,
            category: template.category?.slice(0, 60) ?? null,
            status: status.slice(0, 40),
            parameterFormat: template.parameterFormat?.slice(0, 20) ?? null,
            components: template.components,
            rejectedReason: template.rejectedReason,
            qualityScore: template.qualityScore,
            lastSyncedAt: now,
            updatedAt: now,
          },
        });
      synced += 1;
    }

    const rows = await db
      .select({ id: whatsappTemplates.id })
      .from(whatsappTemplates)
      .where(
        and(
          eq(whatsappTemplates.tenantId, tenantId),
          eq(whatsappTemplates.connectionId, connection.id),
        ),
      );
    syncedIds.push(...rows.map((r) => r.id));
  }

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "whatsapp.templates_synced",
    entityType: "whatsapp_template",
    entityId: null,
    details: { synced },
  });

  const templates = await listWhatsAppTemplatesCached(tenantId, {
    connectionId: opts.connectionId ?? undefined,
  });
  return { synced, templates };
}

/** Tenant-scoped cached template list (newest sync first within a name). */
export async function listWhatsAppTemplatesCached(
  tenantId: string,
  opts: { connectionId?: string | null; approvedOnly?: boolean } = {},
): Promise<WhatsAppTemplateRow[]> {
  const filters = [eq(whatsappTemplates.tenantId, tenantId)];
  if (opts.connectionId) {
    filters.push(eq(whatsappTemplates.connectionId, opts.connectionId));
  }
  if (opts.approvedOnly) {
    filters.push(sql`lower(${whatsappTemplates.status}) = 'approved'`);
    filters.push(eq(whatsappTemplates.isActive, true));
  }
  return db
    .select()
    .from(whatsappTemplates)
    .where(and(...filters))
    .orderBy(whatsappTemplates.name, whatsappTemplates.language);
}

export async function setWhatsAppTemplateActive(
  actor: Actor,
  templateId: string,
  isActive: boolean,
): Promise<WhatsAppTemplateRow> {
  const [row] = await db
    .update(whatsappTemplates)
    .set({ isActive, updatedAt: new Date() })
    .where(
      and(
        eq(whatsappTemplates.id, templateId),
        eq(whatsappTemplates.tenantId, actor.tenantId),
      ),
    )
    .returning();
  if (!row) throw new ServiceError(404, "WhatsApp template not found");
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "whatsapp.template_updated",
    entityType: "whatsapp_template",
    entityId: row.id,
    details: { isActive },
  });
  return row;
}

/**
 * Queue an approved template message for a WhatsApp ticket. Unlike free-form
 * replies this is allowed outside the 24-hour window. Returns the internal
 * ticket message + queued outbound row.
 */
export async function sendWhatsAppTemplateForTicket(
  actor: Actor,
  ticketId: string,
  input: {
    templateId: string;
    parameters?: unknown;
    now?: Date;
  },
): Promise<{
  messageId: string;
  whatsappMessageId: string;
  templateId: string;
  body: string;
}> {
  const tenantId = actor.tenantId;
  const now = input.now ?? new Date();

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!isFeatureEnabled("whatsapp", tenant?.settings)) {
    throw new ServiceError(404, "WhatsApp is disabled for this workspace");
  }

  const [ticket] = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, tenantId)))
    .limit(1);
  if (!ticket) throw new ServiceError(404, "Ticket not found");
  if (ticket.channel !== "whatsapp") {
    throw new ServiceError(
      400,
      "Template messages can only be sent on WhatsApp tickets",
    );
  }

  const [template] = await db
    .select()
    .from(whatsappTemplates)
    .where(
      and(
        eq(whatsappTemplates.id, input.templateId),
        eq(whatsappTemplates.tenantId, tenantId),
      ),
    )
    .limit(1);
  if (!template) throw new ServiceError(404, "WhatsApp template not found");
  if (!template.isActive) {
    throw new ServiceError(400, "This WhatsApp template is disabled");
  }
  if (!isTemplateApproved(template)) {
    throw new ServiceError(
      400,
      "Only approved WhatsApp templates can be sent",
    );
  }

  const metadata = (ticket.metadata ?? {}) as Record<string, unknown>;
  const ticketConnectionId =
    typeof metadata.whatsappConnectionId === "string"
      ? metadata.whatsappConnectionId
      : null;
  if (ticketConnectionId && ticketConnectionId !== template.connectionId) {
    throw new ServiceError(
      400,
      "This template belongs to a different WhatsApp business number",
    );
  }

  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, template.connectionId),
        eq(channelConnections.tenantId, tenantId),
        eq(channelConnections.type, "whatsapp"),
        ne(channelConnections.status, "disabled"),
      ),
    )
    .limit(1);
  if (!connection) {
    throw new ServiceError(
      400,
      "The WhatsApp connection for this template is not active",
    );
  }

  const parameters = validateTemplateParameters(
    template.components,
    input.parameters,
  );

  let to = "";
  if (typeof metadata.whatsappWaId === "string") {
    to = metadata.whatsappWaId.replace(/[^0-9]/g, "");
  }
  if (!to && ticket.customerId) {
    const [customer] = await db
      .select({ phone: customers.phone })
      .from(customers)
      .where(
        and(
          eq(customers.id, ticket.customerId),
          eq(customers.tenantId, tenantId),
        ),
      )
      .limit(1);
    to = (customer?.phone ?? "").replace(/[^0-9]/g, "");
  }
  if (!to) {
    throw new ServiceError(
      400,
      "Ticket has no WhatsApp recipient phone number",
    );
  }

  // Phase 5: a whole-message STOP/UNSUBSCRIBE/OPT OUT blocks business-
  // initiated template sends for this contact on this business number.
  assertWhatsAppConsentAllowsBusinessInitiated(
    await isWhatsAppContactOptedOut({
      tenantId,
      connectionId: template.connectionId,
      waId: to,
    }),
  );

  const rendered = renderTemplateBody(template.components, parameters);
  const body = rendered
    ? rendered
    : `[WhatsApp template: ${template.name}]`;

  // Internal ticket message (visible to agents in the timeline).
  const [internal] = await db
    .insert(messages)
    .values({
      tenantId,
      ticketId: ticket.id,
      authorType: "agent",
      authorId: actor.userId,
      authorName: actor.name,
      body,
      isInternal: false,
      createdAt: now,
    })
    .returning({ id: messages.id });

  const updates: Partial<typeof tickets.$inferInsert> = { updatedAt: now };
  if (!ticket.firstResponseAt) updates.firstResponseAt = now;
  const currentStage = await resolveStatusStage(tenantId, ticket.status);
  if (currentStage === "open") {
    updates.status = await getTicketStatusKeyForStage(tenantId, "pending");
  }
  if (currentStage === "resolved" || currentStage === "closed") {
    updates.reopenedCount = (ticket.reopenedCount ?? 0) + 1;
    updates.resolvedAt = null;
    updates.status = await getTicketStatusKeyForStage(tenantId, "open");
  }
  await db.update(tickets).set(updates).where(eq(tickets.id, ticket.id));

  const [outbound] = await db
    .insert(whatsappMessages)
    .values({
      tenantId,
      connectionId: connection.id,
      ticketId: ticket.id,
      messageId: internal.id,
      direction: "outbound",
      messageType: "template",
      fromWaId:
        (connection.address ?? "").replace(/[^0-9]/g, "").slice(0, 50) || null,
      toWaId: to.slice(0, 50),
      body,
      templateId: template.id,
      templateName: template.name,
      templateLanguage: template.language,
      templateParameters: parameters,
      status: "queued",
      attempts: 0,
    })
    .returning({ id: whatsappMessages.id });

  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ticket.whatsapp_template_queued",
    entityType: "ticket",
    entityId: ticket.id,
    details: {
      messageId: internal.id,
      whatsappMessageId: outbound.id,
      templateId: template.id,
      templateName: template.name,
      templateLanguage: template.language,
    },
  });

  return {
    messageId: internal.id,
    whatsappMessageId: outbound.id,
    templateId: template.id,
    body,
  };
}

export type TicketWhatsAppTemplate = {
  id: string;
  connectionId: string;
  name: string;
  language: string;
  category: string | null;
  status: string;
  components: Component[];
  bodyPreview: string;
  variableCount: number;
};

/** Approved templates available to send on one WhatsApp ticket. */
export async function listTemplatesForTicket(
  actor: Actor,
  ticketId: string,
): Promise<TicketWhatsAppTemplate[]> {
  const [ticket] = await db
    .select({
      channel: tickets.channel,
      metadata: tickets.metadata,
    })
    .from(tickets)
    .where(
      and(eq(tickets.id, ticketId), eq(tickets.tenantId, actor.tenantId)),
    )
    .limit(1);
  if (!ticket) throw new ServiceError(404, "Ticket not found");
  if (ticket.channel !== "whatsapp") return [];
  const metadata = (ticket.metadata ?? {}) as Record<string, unknown>;
  const connectionId =
    typeof metadata.whatsappConnectionId === "string"
      ? metadata.whatsappConnectionId
      : null;
  const rows = await listWhatsAppTemplatesCached(actor.tenantId, {
    connectionId,
    approvedOnly: true,
  });
  return rows.map((row) => {
    const components = Array.isArray(row.components)
      ? (row.components as Component[])
      : [];
    return {
      id: row.id,
      connectionId: row.connectionId,
      name: row.name,
      language: row.language,
      category: row.category,
      status: row.status,
      components,
      bodyPreview: templateBodyComponent(components)?.text ?? "",
      variableCount: templateVariableCount(components),
    };
  });
}
