import { createAdapter } from "@socket.io/redis-adapter";
import type { Worker } from "bullmq";
import { Redis } from "ioredis";
import postgres from "postgres";
import { createHttpSessionVerifier } from "./auth.js";
import { createPostgresStore } from "./db.js";
import { readEnv } from "./env.js";
import {
  createQueues,
  WHATSAPP_QUEUES,
  type WhatsAppQueues,
} from "./queues.js";
import { createRealtimeServer } from "./realtime.js";
import {
  callAppProcessor,
  createOutboxSweeper,
  createPostgresOutboxSource,
  createRetentionSweeper,
  createWhatsAppHandlers,
  createWhatsAppWorkers,
  type OutboxSweeper,
  type RetentionSweeper,
} from "./whatsapp.js";

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${ms}ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function log(
  level: "info" | "error" | "fatal",
  msg: string,
  extra: Record<string, unknown> = {},
): void {
  const line = JSON.stringify({ level, msg, ...extra });
  if (level === "info") console.log(line);
  else console.error(line);
}

async function main(): Promise<void> {
  const env = readEnv();
  const sql = postgres(env.databaseUrl, { max: 5, connect_timeout: 10 });
  const store = createPostgresStore(sql);
  const realtime = createRealtimeServer({
    store,
    verifier: createHttpSessionVerifier(env.appInternalUrl),
    internalSecret: env.internalSecret,
    allowedOrigins: env.allowedOrigins,
  });

  // Socket.IO's Redis adapter needs dedicated blocking pub/sub connections.
  const pub = new Redis(env.redisUrl, {
    maxRetriesPerRequest: null,
    connectTimeout: 5_000,
  });
  const sub = pub.duplicate();
  const onRedisError = (error: Error) => {
    log("error", "redis error", { error: error.message });
  };
  pub.on("error", onRedisError);
  sub.on("error", onRedisError);

  let queues: WhatsAppQueues | null = null;
  let workers: Worker[] = [];
  let sweeper: OutboxSweeper | null = null;
  let retentionSweeper: RetentionSweeper | null = null;

  try {
    await withTimeout(
      Promise.all([pub.ping(), sub.ping()]),
      8_000,
      "Redis connection",
    );
    realtime.io.adapter(createAdapter(pub, sub));

    queues = createQueues(env.redisUrl);
    await withTimeout(
      Promise.all(
        Object.values(queues).map((queue) => queue.waitUntilReady()),
      ),
      8_000,
      "BullMQ queues",
    );

    // Phase 2: DB outbox -> BullMQ -> app internal processors.
    const source = createPostgresOutboxSource(sql);
    const handlers = createWhatsAppHandlers({
      source,
      queues,
      callApp: (kind, id) =>
        callAppProcessor({
          baseUrl: env.appInternalUrl,
          internalSecret: env.internalSecret,
          kind,
          id,
        }),
      logger: log,
    });
    workers = createWhatsAppWorkers({
      redisUrl: env.redisUrl,
      handlers,
      logger: log,
    });
    sweeper = createOutboxSweeper({
      source,
      queues,
      intervalMs: env.outboxIntervalMs,
      logger: log,
    });
    sweeper.start();

    // Phase 5: periodically trigger the app's WhatsApp retention sweep.
    retentionSweeper = createRetentionSweeper({
      baseUrl: env.appInternalUrl,
      internalSecret: env.internalSecret,
      intervalMs: env.retentionIntervalMs,
      logger: log,
    });
    retentionSweeper.start();

    await realtime.listen(env.port, env.host);
    log("info", "desknaija whatsapp worker listening", {
      host: env.host,
      port: env.port,
      queues: Object.values(WHATSAPP_QUEUES),
      outboxIntervalMs: env.outboxIntervalMs,
      retentionIntervalMs: env.retentionIntervalMs,
    });
  } catch (error) {
    sweeper?.stop();
    retentionSweeper?.stop();
    if (workers.length) {
      await Promise.allSettled(workers.map((worker) => worker.close()));
    }
    await realtime.close().catch(() => undefined);
    if (queues) {
      await Promise.allSettled(
        Object.values(queues).map((queue) => queue.close()),
      );
    }
    pub.disconnect();
    sub.disconnect();
    await sql.end({ timeout: 5 }).catch(() => undefined);
    throw error;
  }

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    log("info", "shutting down", { signal });
    sweeper?.stop();
    retentionSweeper?.stop();
    if (workers.length) {
      await Promise.allSettled(workers.map((worker) => worker.close()));
    }
    await realtime.close().catch(() => undefined);
    if (queues) {
      await Promise.allSettled(
        Object.values(queues).map((queue) => queue.close()),
      );
    }
    pub.disconnect();
    sub.disconnect();
    await sql.end({ timeout: 5 }).catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  log("fatal", "worker failed to start", {
    error: error instanceof Error ? error.message : "unknown error",
  });
  process.exit(1);
});
