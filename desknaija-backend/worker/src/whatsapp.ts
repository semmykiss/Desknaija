/**
 * WhatsApp Cloud Phase 2 worker runtime.
 *
 * The Next.js app only writes durable rows (webhook inbox + outbound message
 * outbox) and returns quickly. This worker:
 *
 *  1. sweeps those tables for pending work and enqueues BullMQ jobs with
 *     stable job ids (duplicate enqueues are no-ops),
 *  2. processes `whatsapp-inbound` / `whatsapp-outbound` jobs by calling the
 *     app's bearer-protected internal endpoints (single source of business
 *     logic and secret decryption stays in the app),
 *  3. records exhausted failures back onto the source row and copies the job
 *     to `whatsapp-dlq`.
 *
 * Unit tests inject fake `OutboxSource`, queues and `callApp` functions, so
 * no Redis/network is required to test retry, idempotency and failure paths.
 */
import {
  UnrecoverableError,
  Worker,
  type Job,
  type JobsOptions,
} from "bullmq";
import type postgres from "postgres";
import {
  deadLetterJobId,
  redisOptionsFromUrl,
  retryJobOptions,
  WHATSAPP_QUEUES,
  WHATSAPP_RETRY,
  type WhatsAppQueues,
} from "./queues.js";

export type WorkerLogger = (
  level: "info" | "error",
  msg: string,
  extra?: Record<string, unknown>,
) => void;

export type OutboxEntry = { id: string; attempts: number };

export interface OutboxSource {
  pendingWebhookEvents(limit: number): Promise<OutboxEntry[]>;
  queuedOutboundMessages(limit: number): Promise<OutboxEntry[]>;
  pendingMediaJobs(limit: number): Promise<OutboxEntry[]>;
  markOutboundFailed(messageId: string, error: string): Promise<void>;
  markWebhookFailed(eventId: string, error: string): Promise<void>;
  markMediaFailed(jobId: string, error: string): Promise<void>;
}

/** Production source over the existing DeskNaija PostgreSQL database. */
export function createPostgresOutboxSource(
  sql: postgres.Sql,
): OutboxSource {
  return {
    async pendingWebhookEvents(limit) {
      const rows = await sql<{ id: string; attempts: number }[]>`
        select id, attempts
        from whatsapp_webhook_events
        where status = 'pending'
           or (
             status = 'processing'
             and updated_at < now() - interval '5 minutes'
           )
        order by received_at asc
        limit ${limit}
      `;
      return rows.map((row) => ({ id: row.id, attempts: row.attempts }));
    },

    async queuedOutboundMessages(limit) {
      const rows = await sql<{ id: string; attempts: number }[]>`
        select id, attempts
        from whatsapp_messages
        where direction = 'outbound'
          and status = 'queued'
          and attempts < ${WHATSAPP_RETRY.attempts}
        order by created_at asc
        limit ${limit}
      `;
      return rows.map((row) => ({ id: row.id, attempts: row.attempts }));
    },

    async pendingMediaJobs(limit) {
      const rows = await sql<{ id: string; attempts: number }[]>`
        select id, attempts
        from whatsapp_media_jobs
        where (
            status = 'pending'
            or (status = 'processing' and updated_at < now() - interval '5 minutes')
          )
          and attempts < ${WHATSAPP_RETRY.attempts}
        order by created_at asc
        limit ${limit}
      `;
      return rows.map((row) => ({ id: row.id, attempts: row.attempts }));
    },

    async markMediaFailed(jobId, error) {
      await sql`
        update whatsapp_media_jobs
        set status = 'failed',
            error = left(coalesce(error, ${error}), 500),
            updated_at = now()
        where id = ${jobId}
          and status in ('pending', 'processing')
      `;
    },

    async markOutboundFailed(messageId, error) {
      await sql`
        update whatsapp_messages
        set status = 'failed',
            error = left(coalesce(error, ${error}), 500),
            updated_at = now()
        where id = ${messageId}
          and direction = 'outbound'
          and status = 'queued'
      `;
    },

    async markWebhookFailed(eventId, error) {
      await sql`
        update whatsapp_webhook_events
        set status = 'failed',
            error = left(coalesce(error, ${error}), 500),
            updated_at = now()
        where id = ${eventId}
          and status in ('pending', 'processing')
      `;
    },
  };
}

export type DispatchQueues = Pick<
  WhatsAppQueues,
  "inbound" | "outbound" | "media"
>;

export type DispatchResult = {
  inbound: number;
  outbound: number;
  media: number;
};

/**
 * Enqueue one batch of pending webhook events and queued outbound messages.
 * Stable job ids make repeated sweeps safe.
 */
export async function dispatchOutboxOnce(
  source: Pick<
    OutboxSource,
    "pendingWebhookEvents" | "queuedOutboundMessages" | "pendingMediaJobs"
  >,
  queues: DispatchQueues,
  opts: { limit?: number } = {},
): Promise<DispatchResult> {
  const limit = opts.limit ?? 50;
  const [events, outbound, media] = await Promise.all([
    source.pendingWebhookEvents(limit),
    source.queuedOutboundMessages(limit),
    source.pendingMediaJobs(limit),
  ]);
  for (const event of events) {
    await queues.inbound.add(
      "process-webhook",
      { eventId: event.id },
      retryJobOptions(`inbound-${event.id}`),
    );
  }
  for (const message of outbound) {
    await queues.outbound.add(
      "process-outbound",
      { messageId: message.id },
      retryJobOptions(`outbound-${message.id}`),
    );
  }
  for (const job of media) {
    await queues.media.add(
      "process-media",
      { jobId: job.id },
      retryJobOptions(`media-${job.id}`),
    );
  }
  return {
    inbound: events.length,
    outbound: outbound.length,
    media: media.length,
  };
}

export type OutboxSweeper = {
  sweep(): Promise<DispatchResult | null>;
  start(): void;
  stop(): void;
};

/** Periodic outbox poller with an overlap guard (one sweep at a time). */
export function createOutboxSweeper(opts: {
  source: Pick<
    OutboxSource,
    "pendingWebhookEvents" | "queuedOutboundMessages" | "pendingMediaJobs"
  >;
  queues: DispatchQueues;
  intervalMs: number;
  limit?: number;
  logger?: WorkerLogger;
}): OutboxSweeper {
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const sweep = async (): Promise<DispatchResult | null> => {
    if (running) return null;
    running = true;
    try {
      return await dispatchOutboxOnce(opts.source, opts.queues, {
        limit: opts.limit,
      });
    } catch (error) {
      opts.logger?.("error", "whatsapp outbox sweep failed", {
        error: error instanceof Error ? error.message : "unknown error",
      });
      return null;
    } finally {
      running = false;
    }
  };

  return {
    sweep,
    start() {
      if (timer) return;
      timer = setInterval(() => void sweep(), opts.intervalMs);
      timer.unref?.();
      void sweep();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

/**
 * Phase 5: trigger the app's WhatsApp retention sweep. The app owns all
 * business logic (per-tenant retention months, storage deletion, redaction);
 * the worker only schedules the call.
 */
export async function callRetentionSweep(opts: {
  baseUrl: string;
  internalSecret: string;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<unknown> {
  const url = `${opts.baseUrl.replace(/\/+$/g, "")}/api/internal/whatsapp/retention`;
  const res = await (opts.fetchImpl ?? fetch)(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${opts.internalSecret}`,
    },
    body: JSON.stringify({ dryRun: opts.dryRun ?? false }),
  });
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed?.error === "string") detail = parsed.error;
    } catch {
      // keep raw text preview
    }
    throw new AppProcessorError(
      res.status,
      `App retention sweep failed with ${res.status}: ${detail.slice(0, 300)}`,
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export type RetentionSweeper = {
  sweep(): Promise<unknown | null>;
  start(): void;
  stop(): void;
};

/** Periodic retention sweep trigger with an overlap guard. */
export function createRetentionSweeper(opts: {
  baseUrl: string;
  internalSecret: string;
  intervalMs: number;
  dryRun?: boolean;
  logger?: WorkerLogger;
  fetchImpl?: typeof fetch;
}): RetentionSweeper {
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const sweep = async (): Promise<unknown | null> => {
    if (running) return null;
    running = true;
    try {
      return await callRetentionSweep({
        baseUrl: opts.baseUrl,
        internalSecret: opts.internalSecret,
        dryRun: opts.dryRun,
        fetchImpl: opts.fetchImpl,
      });
    } catch (error) {
      opts.logger?.("error", "whatsapp retention sweep failed", {
        error: error instanceof Error ? error.message : "unknown error",
      });
      return null;
    } finally {
      running = false;
    }
  };

  return {
    sweep,
    start() {
      if (timer) return;
      timer = setInterval(() => void sweep(), opts.intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export type AppProcessorKind = "webhook" | "outbound" | "media";

export class AppProcessorError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AppProcessorError";
    this.status = status;
  }
}

/** Call the app's internal processor endpoint with the worker bearer secret. */
export async function callAppProcessor(opts: {
  baseUrl: string;
  internalSecret: string;
  kind: AppProcessorKind;
  id: string;
  fetchImpl?: typeof fetch;
}): Promise<unknown> {
  const path =
    opts.kind === "webhook"
      ? "/api/internal/whatsapp/webhook"
      : opts.kind === "outbound"
        ? "/api/internal/whatsapp/outbound"
        : "/api/internal/whatsapp/media";
  const body =
    opts.kind === "webhook"
      ? { eventId: opts.id }
      : opts.kind === "outbound"
        ? { messageId: opts.id }
        : { jobId: opts.id };
  const url = `${opts.baseUrl.replace(/\/+$/g, "")}${path}`;
  const res = await (opts.fetchImpl ?? fetch)(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${opts.internalSecret}`,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed?.error === "string") detail = parsed.error;
    } catch {
      // keep raw text preview
    }
    throw new AppProcessorError(
      res.status,
      `App processor (${opts.kind}) failed with ${res.status}: ${detail.slice(0, 300)}`,
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export type WhatsAppJobHandlers = {
  processInbound(job: Job<{ eventId?: string }>): Promise<unknown>;
  processOutbound(job: Job<{ messageId?: string }>): Promise<unknown>;
  processMedia(job: Job<{ jobId?: string }>): Promise<unknown>;
  onFinalFailure(
    queueName: string,
    job: Pick<Job, "id" | "name" | "data" | "attemptsMade">,
    error: Error,
  ): Promise<void>;
};

function shouldRetryError(error: unknown): boolean {
  if (error instanceof AppProcessorError) {
    // 408/429 and 5xx are transient; other 4xx will never succeed on retry.
    return (
      error.status === 408 ||
      error.status === 429 ||
      error.status >= 500
    );
  }
  return true;
}

/** Pure handler factory; worker index wires it to real BullMQ workers. */
export function createWhatsAppHandlers(deps: {
  source: Pick<
    OutboxSource,
    "markOutboundFailed" | "markWebhookFailed" | "markMediaFailed"
  >;
  queues: Pick<WhatsAppQueues, "deadLetter">;
  callApp: (kind: AppProcessorKind, id: string) => Promise<unknown>;
  logger?: WorkerLogger;
}): WhatsAppJobHandlers {
  return {
    async processInbound(job) {
      const eventId = job.data?.eventId;
      if (!eventId) throw new UnrecoverableError("Missing eventId");
      try {
        return await deps.callApp("webhook", eventId);
      } catch (error) {
        if (!shouldRetryError(error)) {
          throw new UnrecoverableError(
            error instanceof Error ? error.message : "Webhook processing failed",
          );
        }
        throw error;
      }
    },

    async processOutbound(job) {
      const messageId = job.data?.messageId;
      if (!messageId) throw new UnrecoverableError("Missing messageId");
      try {
        return await deps.callApp("outbound", messageId);
      } catch (error) {
        if (!shouldRetryError(error)) {
          throw new UnrecoverableError(
            error instanceof Error ? error.message : "Outbound send failed",
          );
        }
        throw error;
      }
    },

    async processMedia(job) {
      const jobId = job.data?.jobId;
      if (!jobId) throw new UnrecoverableError("Missing jobId");
      try {
        return await deps.callApp("media", jobId);
      } catch (error) {
        if (!shouldRetryError(error)) {
          throw new UnrecoverableError(
            error instanceof Error ? error.message : "Media processing failed",
          );
        }
        throw error;
      }
    },

    async onFinalFailure(queueName, job, error) {
      const message = (error.message || "Job failed").slice(0, 500);
      const data = job.data as {
        eventId?: string;
        messageId?: string;
        jobId?: string;
      };
      try {
        if (queueName === WHATSAPP_QUEUES.inbound && data?.eventId) {
          await deps.source.markWebhookFailed(data.eventId, message);
        } else if (queueName === WHATSAPP_QUEUES.outbound && data?.messageId) {
          await deps.source.markOutboundFailed(data.messageId, message);
        } else if (queueName === WHATSAPP_QUEUES.media && data?.jobId) {
          await deps.source.markMediaFailed(data.jobId, message);
        }
      } catch (markError) {
        deps.logger?.("error", "failed to record terminal WhatsApp job failure", {
          queue: queueName,
          error: markError instanceof Error ? markError.message : "unknown error",
        });
      }
      try {
        const sourceJobId = String(job.id ?? "unknown");
        await deps.queues.deadLetter.add(
          "dead-letter",
          {
            sourceQueue: queueName,
            sourceJobId,
            data: job.data,
            error: message,
            attemptsMade: job.attemptsMade ?? 0,
            failedAt: new Date().toISOString(),
          },
          {
            jobId: deadLetterJobId(queueName, sourceJobId),
            removeOnComplete: { age: 7 * 24 * 3600, count: 5_000 },
            removeOnFail: false,
          } satisfies JobsOptions,
        );
      } catch (dlqError) {
        deps.logger?.("error", "failed to enqueue dead-letter job", {
          queue: queueName,
          error: dlqError instanceof Error ? dlqError.message : "unknown error",
        });
      }
    },
  };
}

/**
 * Create BullMQ workers for inbound and outbound queues using plain Redis
 * connection options (BullMQ requires `maxRetriesPerRequest: null`).
 */
export function createWhatsAppWorkers(opts: {
  redisUrl: string;
  handlers: WhatsAppJobHandlers;
  logger?: WorkerLogger;
  concurrency?: number;
}): Worker[] {
  const connection = redisOptionsFromUrl(opts.redisUrl);
  const make = (
    queueName: string,
    processor: (job: Job<never>) => Promise<unknown>,
  ): Worker => {
    const worker = new Worker(queueName, processor as (job: Job) => Promise<unknown>, {
      connection: { ...connection },
      concurrency: opts.concurrency ?? 4,
    });
    worker.on("failed", (job, error) => {
      if (!job) return;
      const attempts = job.opts.attempts ?? 1;
      const final =
        error instanceof UnrecoverableError || job.attemptsMade >= attempts;
      if (!final) return;
      void opts.handlers
        .onFinalFailure(queueName, job, error)
        .catch((failureError) => {
          opts.logger?.("error", "final WhatsApp job failure handler threw", {
            queue: queueName,
            error:
              failureError instanceof Error
                ? failureError.message
                : "unknown error",
          });
        });
    });
    worker.on("error", (error) => {
      opts.logger?.("error", "bullmq worker error", {
        queue: queueName,
        error: error.message,
      });
    });
    return worker;
  };

  return [
    make(WHATSAPP_QUEUES.inbound, (job) =>
      opts.handlers.processInbound(job as Job<{ eventId?: string }>),
    ),
    make(WHATSAPP_QUEUES.outbound, (job) =>
      opts.handlers.processOutbound(job as Job<{ messageId?: string }>),
    ),
    make(WHATSAPP_QUEUES.media, (job) =>
      opts.handlers.processMedia(job as Job<{ jobId?: string }>),
    ),
  ];
}
