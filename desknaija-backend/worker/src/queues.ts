import { Queue, type JobsOptions } from "bullmq";

/** Minimal connection shape accepted by BullMQ's Redis backend. */
export interface ParsedRedisOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, never>;
  maxRetriesPerRequest: null;
}

export const WHATSAPP_QUEUES = {
  inbound: "whatsapp-inbound",
  outbound: "whatsapp-outbound",
  media: "whatsapp-media",
  templates: "whatsapp-templates",
  maintenance: "whatsapp-maintenance",
  deadLetter: "whatsapp-dlq",
} as const;

export type WhatsAppQueueKey = keyof typeof WHATSAPP_QUEUES;
export type WhatsAppQueues = Record<WhatsAppQueueKey, Queue>;

export const WHATSAPP_RETRY = {
  attempts: 5,
  backoffDelayMs: 2_000,
} as const;

/** BullMQ-compatible connection options parsed from REDIS_URL. */
export function redisOptionsFromUrl(redisUrl: string): ParsedRedisOptions {
  const url = new URL(redisUrl);
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("REDIS_URL must start with redis:// or rediss://");
  }
  const dbText = url.pathname.replace(/^\//, "");
  const db = dbText ? Number(dbText) : 0;
  if (!Number.isInteger(db) || db < 0) {
    throw new Error("REDIS_URL database index must be a non-negative integer");
  }
  const options: ParsedRedisOptions = {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    maxRetriesPerRequest: null,
  };
  if (url.username) options.username = decodeURIComponent(url.username);
  if (url.password) options.password = decodeURIComponent(url.password);
  if (db) options.db = db;
  if (url.protocol === "rediss:") options.tls = {};
  return options;
}

/**
 * Retries use exponential backoff. `removeOnFail: false` keeps exhausted jobs
 * inspectable until the dead-letter bridge copies them into `whatsapp-dlq`.
 * A stable jobId makes a duplicate enqueue while the job is still known a
 * no-op; database uniqueness remains the source of truth.
 */
export function retryJobOptions(jobId?: string): JobsOptions {
  const options: JobsOptions = {
    attempts: WHATSAPP_RETRY.attempts,
    backoff: { type: "exponential", delay: WHATSAPP_RETRY.backoffDelayMs },
    removeOnComplete: { age: 3_600, count: 1_000 },
    removeOnFail: false,
  };
  if (jobId) options.jobId = jobId;
  return options;
}

/** BullMQ ids cannot contain ':' and are bounded in length. */
export function deadLetterJobId(
  sourceQueue: string,
  sourceJobId: string,
): string {
  return `dlq-${sourceQueue}-${sourceJobId}`
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 120);
}

export function createQueues(redisUrl: string): WhatsAppQueues {
  const base = redisOptionsFromUrl(redisUrl);
  const queues = {} as WhatsAppQueues;
  for (const key of Object.keys(WHATSAPP_QUEUES) as WhatsAppQueueKey[]) {
    queues[key] = new Queue(WHATSAPP_QUEUES[key], {
      connection: { ...base },
    });
  }
  return queues;
}
