/**
 * signed outbound webhooks + delivery ledger.
 *
 * Every webhook belongs to one tenant. Ticket lifecycle events (written through
 * `addTicketEvent`) enqueue one delivery row per matching active webhook; the
 * `/api/cron/webhooks` job (or the "Send test" endpoint) signs and POSTs the
 * payload with HMAC-SHA256 and records the outcome. Retries back off
 * exponentially (60s, 5m, 30m, 2h, 6h) and stop after 6 attempts.
 *
 * Secrets are generated once, stored encrypted (AES-256-GCM) and only returned
 * in plaintext by create / rotate-secret. Webhooks are disabled, never hard
 * deleted, so the delivery ledger stays intact.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { tenants, tickets, webhookDeliveries, webhooks } from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { hasPermission, hasTenantScope, type Actor } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import {
  decryptSecret,
  encryptSecret,
  encryptionConfigured,
  randomToken,
} from "@/lib/crypto/secrets";
import {
  WEBHOOK_ATTEMPT_HEADER,
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_MAX_RESPONSE_CHARS,
  WEBHOOK_SECRET_PREFIX,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TEST_EVENT,
  WEBHOOK_TIMEOUT_MS,
  WEBHOOK_TIMESTAMP_HEADER,
  allowPrivateWebhookTargets,
  normalizeWebhookEvents,
  planWebhookDelivery,
  signWebhook,
  validateWebhookUrlResolved,
  webhookEventForTicketEvent,
  webhookMatchesEvent,
  type DeliveryOutcome,
} from "@/lib/webhooks/signature";
import { ServiceError } from "./errors";

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

type WebhookRow = typeof webhooks.$inferSelect;
type DeliveryRow = typeof webhookDeliveries.$inferSelect;

export type WebhookView = {
  id: string;
  name: string;
  description: string | null;
  url: string;
  events: string[];
  status: string;
  hasSecret: boolean;
  createdAt: string;
  updatedAt: string;
};

export type WebhookDeliveryView = {
  id: string;
  webhookId: string;
  eventId: string;
  eventType: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  responseStatus: number | null;
  responseBody: string | null;
  error: string | null;
  durationMs: number | null;
  deliveredAt: string | null;
  createdAt: string;
  payload?: unknown;
};

const iso = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
};

export function serializeWebhook(row: WebhookRow): WebhookView {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    url: row.url,
    events: Array.isArray(row.events) ? (row.events as string[]) : [],
    status: row.status,
    hasSecret: Boolean(row.secret),
    createdAt: iso(row.createdAt)!,
    updatedAt: iso(row.updatedAt)!,
  };
}

export function serializeWebhookDelivery(
  row: DeliveryRow,
  includePayload = false,
): WebhookDeliveryView {
  return {
    id: row.id,
    webhookId: row.webhookId,
    eventId: row.eventId,
    eventType: row.eventType,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextAttemptAt: iso(row.nextAttemptAt)!,
    responseStatus: row.responseStatus ?? null,
    responseBody: row.responseBody ?? null,
    error: row.error ?? null,
    durationMs: row.durationMs ?? null,
    deliveredAt: iso(row.deliveredAt),
    createdAt: iso(row.createdAt)!,
    ...(includePayload ? { payload: row.payload } : {}),
  };
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

function requireWebhookPermission(
  actor: Actor,
  permission: "webhook.view" | "webhook.manage",
) {
  if (!hasPermission(actor, permission)) {
    throw new ServiceError(403, `Missing permission: ${permission}`);
  }
  if (!hasTenantScope(actor, permission)) {
    throw new ServiceError(
      403,
      `Webhook configuration requires tenant scope (${permission})`,
    );
  }
}

async function requireWebhooksEnabled(tenantId: string) {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("webhooks", tenant.settings)) {
    throw new ServiceError(
      403,
      "Outbound webhooks are not enabled for this workspace",
    );
  }
}

async function findWebhook(actor: Actor, id: string): Promise<WebhookRow> {
  const [row] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.tenantId, actor.tenantId)))
    .limit(1);
  if (!row) throw new ServiceError(404, "Webhook not found");
  return row;
}

async function validateTargetUrl(
  raw: string,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  const result = await validateWebhookUrlResolved(raw, {
    allowPrivate: allowPrivateWebhookTargets(env),
  });
  if (!result.ok) throw new ServiceError(400, result.error);
  return result.url;
}

function newSigningSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomToken(24)}`;
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listWebhooks(actor: Actor): Promise<WebhookView[]> {
  requireWebhookPermission(actor, "webhook.view");
  const rows = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.tenantId, actor.tenantId))
    .orderBy(desc(webhooks.createdAt));
  return rows.map(serializeWebhook);
}

export async function getWebhookWithDeliveries(
  actor: Actor,
  id: string,
): Promise<{ row: WebhookView; deliveries: WebhookDeliveryView[] }> {
  requireWebhookPermission(actor, "webhook.view");
  const row = await findWebhook(actor, id);
  const deliveries = await listWebhookDeliveries(actor, id, 25);
  return { row: serializeWebhook(row), deliveries };
}

export async function listWebhookDeliveries(
  actor: Actor,
  id: string,
  limit = 50,
): Promise<WebhookDeliveryView[]> {
  requireWebhookPermission(actor, "webhook.view");
  await findWebhook(actor, id);
  const rows = await db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.tenantId, actor.tenantId),
        eq(webhookDeliveries.webhookId, id),
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(Math.min(100, Math.max(1, limit)));
  return rows.map((r) => serializeWebhookDelivery(r, true));
}

const createSchema = z.object({
  name: z.string().min(2).max(150),
  url: z.string().min(8).max(2000),
  description: z.string().max(500).optional().nullable(),
  events: z.unknown(),
});

export async function createWebhook(
  actor: Actor,
  body: unknown,
): Promise<{ row: WebhookView; secret: string }> {
  requireWebhookPermission(actor, "webhook.manage");
  const parsed = createSchema.safeParse(body);
  if (!parsed.success)
    throw new ServiceError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid webhook",
    );
  const input = parsed.data;
  const events = normalizeWebhookEvents(input.events);
  if (!events)
    throw new ServiceError(400, "Choose at least one valid event (or *)");
  await requireWebhooksEnabled(actor.tenantId);
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so webhook signing secrets cannot be stored safely",
    );
  }
  const url = await validateTargetUrl(input.url);
  const secret = newSigningSecret();

  const [row] = await db
    .insert(webhooks)
    .values({
      tenantId: actor.tenantId,
      name: input.name.trim(),
      url,
      description: input.description?.trim() || null,
      events,
      secret: encryptSecret(secret),
      status: "active",
      createdBy: actor.userId,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "webhook.created",
    entityType: "webhook",
    entityId: row.id,
    details: { name: row.name, url: row.url, events },
  });
  return { row: serializeWebhook(row), secret };
}

const updateSchema = z.object({
  name: z.string().min(2).max(150).optional(),
  url: z.string().min(8).max(2000).optional(),
  description: z.string().max(500).optional().nullable(),
  events: z.unknown().optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

export async function updateWebhook(
  actor: Actor,
  id: string,
  body: unknown,
): Promise<WebhookView> {
  requireWebhookPermission(actor, "webhook.manage");
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success)
    throw new ServiceError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid webhook",
    );
  const input = parsed.data;
  const existing = await findWebhook(actor, id);
  await requireWebhooksEnabled(actor.tenantId);

  const patch: Partial<typeof webhooks.$inferInsert> = {
    updatedAt: new Date(),
  };
  const changed: string[] = [];
  if (input.name !== undefined && input.name.trim() !== existing.name) {
    patch.name = input.name.trim();
    changed.push("name");
  }
  if (input.url !== undefined) {
    const url = await validateTargetUrl(input.url);
    if (url !== existing.url) {
      patch.url = url;
      changed.push("url");
    }
  }
  if (input.description !== undefined) {
    patch.description = input.description?.trim() || null;
    changed.push("description");
  }
  if (input.events !== undefined) {
    const events = normalizeWebhookEvents(input.events);
    if (!events)
      throw new ServiceError(400, "Choose at least one valid event (or *)");
    patch.events = events;
    changed.push("events");
  }
  if (input.status !== undefined && input.status !== existing.status) {
    patch.status = input.status;
    changed.push("status");
  }

  const [row] = await db
    .update(webhooks)
    .set(patch)
    .where(and(eq(webhooks.id, id), eq(webhooks.tenantId, actor.tenantId)))
    .returning();

  const statusChange =
    input.status !== undefined && input.status !== existing.status;
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action:
      statusChange && row.status === "disabled"
        ? "webhook.disabled"
        : statusChange && row.status === "active"
          ? "webhook.enabled"
          : "webhook.updated",
    entityType: "webhook",
    entityId: id,
    details: { fields: changed, status: row.status },
  });
  return serializeWebhook(row);
}

/** Soft disable - webhooks are never hard-deleted so delivery history remains. */
export async function disableWebhook(
  actor: Actor,
  id: string,
): Promise<WebhookView> {
  requireWebhookPermission(actor, "webhook.manage");
  const [row] = await db
    .update(webhooks)
    .set({ status: "disabled", updatedAt: new Date() })
    .where(and(eq(webhooks.id, id), eq(webhooks.tenantId, actor.tenantId)))
    .returning();
  if (!row) throw new ServiceError(404, "Webhook not found");
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "webhook.disabled",
    entityType: "webhook",
    entityId: id,
    details: { url: row.url },
  });
  return serializeWebhook(row);
}

export async function rotateWebhookSecret(
  actor: Actor,
  id: string,
): Promise<{ row: WebhookView; secret: string }> {
  requireWebhookPermission(actor, "webhook.manage");
  await findWebhook(actor, id);
  await requireWebhooksEnabled(actor.tenantId);
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so webhook signing secrets cannot be stored safely",
    );
  }
  const secret = newSigningSecret();
  const [row] = await db
    .update(webhooks)
    .set({ secret: encryptSecret(secret), updatedAt: new Date() })
    .where(and(eq(webhooks.id, id), eq(webhooks.tenantId, actor.tenantId)))
    .returning();
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "webhook.secret_rotated",
    entityType: "webhook",
    entityId: id,
  });
  return { row: serializeWebhook(row), secret };
}

// ---------------------------------------------------------------------------
// Event enqueue (called from addTicketEvent)
// ---------------------------------------------------------------------------

type TicketSnapshotRow = {
  id: string;
  number: number;
  subject: string;
  status: string;
  priority: string;
  channel: string;
  type: string | null;
  departmentId: string | null;
  assigneeId: string | null;
  tags: string[] | null;
  slaStatus: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

/**
 * Enqueue one pending delivery per matching active webhook for a ticket event.
 * Fails soft: webhook problems must never break the ticket operation.
 */
export async function enqueueTicketEventWebhooks(params: {
  tenantId: string;
  ticketId: string;
  eventId: string;
  localType: string;
  message: string;
  actorName?: string | null;
  meta?: Record<string, unknown>;
  createdAt?: Date;
}): Promise<number> {
  try {
    const eventType = webhookEventForTicketEvent(params.localType, params.meta);
    if (!eventType) return 0;

    // Single query: active webhooks joined with the tenant flag settings.
    const candidates = await db
      .select({ webhook: webhooks, settings: tenants.settings })
      .from(webhooks)
      .innerJoin(tenants, eq(tenants.id, webhooks.tenantId))
      .where(
        and(
          eq(webhooks.tenantId, params.tenantId),
          eq(webhooks.status, "active"),
        ),
      );
    if (!candidates.length) return 0;
    if (!isFeatureEnabled("webhooks", candidates[0].settings)) return 0;

    const matching = candidates
      .map((c) => c.webhook)
      .filter((w) => webhookMatchesEvent(w.events, eventType));
    if (!matching.length) return 0;

    const [ticket] = await db
      .select({
        id: tickets.id,
        number: tickets.number,
        subject: tickets.subject,
        status: tickets.status,
        priority: tickets.priority,
        channel: tickets.channel,
        type: tickets.type,
        departmentId: tickets.departmentId,
        assigneeId: tickets.assigneeId,
        tags: tickets.tags,
        slaStatus: tickets.slaStatus,
        createdAt: tickets.createdAt,
        updatedAt: tickets.updatedAt,
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.id, params.ticketId),
          eq(tickets.tenantId, params.tenantId),
        ),
      )
      .limit(1);
    if (!ticket) return 0;

    const occurredAt = params.createdAt ?? new Date();
    const snapshot: TicketSnapshotRow = ticket;
    const payload = {
      id: params.eventId,
      type: eventType,
      createdAt: occurredAt.toISOString(),
      data: {
        ticket: {
          id: snapshot.id,
          number: snapshot.number,
          subject: snapshot.subject,
          status: snapshot.status,
          priority: snapshot.priority,
          channel: snapshot.channel,
          type: snapshot.type,
          departmentId: snapshot.departmentId,
          assigneeId: snapshot.assigneeId,
          tags: snapshot.tags ?? [],
          slaStatus: snapshot.slaStatus,
          createdAt: iso(snapshot.createdAt),
          updatedAt: iso(snapshot.updatedAt),
        },
        event: {
          type: params.localType,
          message: params.message,
          actorName: params.actorName ?? null,
          meta: params.meta ?? {},
        },
      },
    };

    await db.insert(webhookDeliveries).values(
      matching.map((w) => ({
        tenantId: params.tenantId,
        webhookId: w.id,
        eventId: params.eventId,
        eventType,
        payload,
        status: "pending",
        attempts: 0,
        maxAttempts: WEBHOOK_MAX_ATTEMPTS,
        nextAttemptAt: occurredAt,
      })),
    );
    return matching.length;
  } catch (error) {
    console.error("webhook enqueue failed", error);
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

export type DispatchSummary = {
  attempted: number;
  succeeded: number;
  retrying: number;
  failed: number;
  skipped: number;
};

export type DispatchOptions = {
  now?: Date;
  limit?: number;
  fetchImpl?: FetchLike;
};

const defaultFetch: FetchLike = (input, init) => fetch(input, init);

async function markTerminalFailure(
  delivery: DeliveryRow,
  error: string,
  now: Date,
): Promise<void> {
  await db
    .update(webhookDeliveries)
    .set({
      status: "failed",
      error: error.slice(0, 1000),
      nextAttemptAt: now,
      updatedAt: now,
    })
    .where(eq(webhookDeliveries.id, delivery.id));
}

/**
 * Attempt one delivery: pre-flight checks, HMAC signing, POST (redirects are
 * not followed), then persist the plan from `planWebhookDelivery`.
 */
async function deliverOne(
  delivery: DeliveryRow,
  webhook: WebhookRow | null,
  now: Date,
  fetchImpl: FetchLike,
): Promise<{ status: string; skipped?: boolean }> {
  if (!webhook) {
    await markTerminalFailure(delivery, "Webhook no longer exists", now);
    return { status: "failed", skipped: true };
  }
  if (webhook.status !== "active") {
    await markTerminalFailure(delivery, "Webhook is disabled", now);
    return { status: "failed", skipped: true };
  }

  let secret: string;
  try {
    secret = decryptSecret(webhook.secret);
  } catch {
    await markTerminalFailure(
      delivery,
      "Webhook signing secret could not be decrypted",
      now,
    );
    return { status: "failed", skipped: true };
  }

  const target = await validateWebhookUrlResolved(webhook.url, {
    allowPrivate: allowPrivateWebhookTargets(),
  });
  if (!target.ok) {
    await markTerminalFailure(
      delivery,
      `Blocked webhook target: ${target.error}`,
      now,
    );
    return { status: "failed", skipped: true };
  }

  const attempt = delivery.attempts + 1;
  const body = JSON.stringify(delivery.payload ?? {});
  const timestamp = Math.floor(now.getTime() / 1000);
  const signature = signWebhook(secret, timestamp, body);
  const startedAt = Date.now();

  let outcome: DeliveryOutcome;
  try {
    const response = await fetchImpl(target.url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "user-agent": "DeskNaija-Webhooks/1.0",
        [WEBHOOK_SIGNATURE_HEADER]: signature,
        [WEBHOOK_TIMESTAMP_HEADER]: String(timestamp),
        [WEBHOOK_EVENT_HEADER]: delivery.eventType,
        [WEBHOOK_DELIVERY_HEADER]: delivery.id,
        [WEBHOOK_ATTEMPT_HEADER]: String(attempt),
      },
      body,
    });
    const responseBody = (await response.text().catch(() => "")).slice(
      0,
      WEBHOOK_MAX_RESPONSE_CHARS,
    );
    const ok = response.status >= 200 && response.status < 300;
    outcome = {
      ok,
      responseStatus: response.status,
      responseBody: responseBody || null,
      error: ok
        ? null
        : response.status >= 300 && response.status < 400
          ? `HTTP ${response.status} redirect (not followed)`
          : `HTTP ${response.status}`,
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.name === "TimeoutError" || error.name === "AbortError"
          ? `Timed out after ${WEBHOOK_TIMEOUT_MS}ms`
          : error.message
        : "Network error";
    outcome = {
      ok: false,
      responseStatus: null,
      responseBody: null,
      error: message.slice(0, 500),
      durationMs: Date.now() - startedAt,
    };
  }

  const plan = planWebhookDelivery({
    attempts: delivery.attempts,
    maxAttempts: delivery.maxAttempts,
    outcome,
    now,
  });
  await db
    .update(webhookDeliveries)
    .set({
      status: plan.status,
      attempts: plan.attempts,
      nextAttemptAt: plan.nextAttemptAt,
      deliveredAt: plan.deliveredAt,
      error: plan.error,
      responseStatus: outcome.responseStatus ?? null,
      responseBody: outcome.responseBody ?? null,
      durationMs: outcome.durationMs ?? null,
      updatedAt: now,
    })
    .where(eq(webhookDeliveries.id, delivery.id));
  return { status: plan.status };
}

/**
 * Deliver all due pending/retrying deliveries (cron entry point). Failures of
 * one delivery never stop the batch.
 */
export async function dispatchDueWebhookDeliveries(
  opts: DispatchOptions = {},
): Promise<DispatchSummary> {
  const now = opts.now ?? new Date();
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const summary: DispatchSummary = {
    attempted: 0,
    succeeded: 0,
    retrying: 0,
    failed: 0,
    skipped: 0,
  };

  const due = await db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        inArray(webhookDeliveries.status, ["pending", "retrying"]),
        lte(webhookDeliveries.nextAttemptAt, now),
      ),
    )
    .orderBy(webhookDeliveries.nextAttemptAt)
    .limit(limit);
  if (!due.length) return summary;

  const webhookIds = [...new Set(due.map((d) => d.webhookId))];
  const hooks = webhookIds.length
    ? await db.select().from(webhooks).where(inArray(webhooks.id, webhookIds))
    : [];
  const byId = new Map(hooks.map((h) => [h.id, h]));

  for (const delivery of due) {
    summary.attempted += 1;
    try {
      const result = await deliverOne(
        delivery,
        byId.get(delivery.webhookId) ?? null,
        now,
        fetchImpl,
      );
      if (result.skipped) summary.skipped += 1;
      else if (result.status === "success") summary.succeeded += 1;
      else if (result.status === "retrying") summary.retrying += 1;
      else summary.failed += 1;
    } catch (error) {
      console.error("webhook delivery failed unexpectedly", delivery.id, error);
      summary.failed += 1;
    }
  }
  return summary;
}

/**
 * Enqueue + immediately attempt a `webhook.test` delivery for one webhook.
 * Single attempt so the user gets an instant pass/fail result in the UI.
 */
export async function sendTestWebhook(
  actor: Actor,
  id: string,
): Promise<WebhookDeliveryView> {
  requireWebhookPermission(actor, "webhook.manage");
  const webhook = await findWebhook(actor, id);
  await requireWebhooksEnabled(actor.tenantId);
  if (webhook.status !== "active")
    throw new ServiceError(400, "Webhook is disabled");

  const now = new Date();
  const eventId = randomUUID();
  const payload = {
    id: eventId,
    type: WEBHOOK_TEST_EVENT,
    createdAt: now.toISOString(),
    data: {
      message: "This is a test event from DeskNaija.",
      webhookId: webhook.id,
    },
  };
  const [delivery] = await db
    .insert(webhookDeliveries)
    .values({
      tenantId: actor.tenantId,
      webhookId: webhook.id,
      eventId,
      eventType: WEBHOOK_TEST_EVENT,
      payload,
      status: "pending",
      attempts: 0,
      maxAttempts: 1,
      nextAttemptAt: now,
    })
    .returning();

  await deliverOne(delivery, webhook, now, defaultFetch);

  const [updated] = await db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.id, delivery.id),
        eq(webhookDeliveries.tenantId, actor.tenantId),
      ),
    )
    .limit(1);

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "webhook.tested",
    entityType: "webhook",
    entityId: id,
    details: {
      deliveryId: delivery.id,
      status: updated?.status ?? "unknown",
      responseStatus: updated?.responseStatus ?? null,
    },
  });
  return serializeWebhookDelivery(updated ?? delivery, true);
}
