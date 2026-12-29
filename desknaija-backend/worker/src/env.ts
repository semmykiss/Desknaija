export interface WorkerEnv {
  databaseUrl: string;
  redisUrl: string;
  appInternalUrl: string;
  internalSecret: string;
  host: string;
  port: number;
  allowedOrigins: string[];
  /** How often the worker polls the DB outbox for pending WhatsApp work. */
  outboxIntervalMs: number;
  /** How often the worker triggers the WhatsApp retention sweep (Phase 5). */
  retentionIntervalMs: number;
}

export function readEnv(
  env: Record<string, string | undefined> = process.env,
): WorkerEnv {
  const missing: string[] = [];
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) missing.push(name);
    return value ?? "";
  };

  const databaseUrl = required("DATABASE_URL");
  const redisUrl = required("REDIS_URL");
  const appInternalUrl = required("APP_INTERNAL_URL");
  const internalSecret = required("WORKER_INTERNAL_SECRET");

  if (missing.length) {
    throw new Error(
      `Missing required environment variables: ${missing.join(", ")}`,
    );
  }

  if (!/^rediss?:\/\//i.test(redisUrl)) {
    throw new Error("REDIS_URL must start with redis:// or rediss://");
  }

  let appUrl: URL;
  try {
    appUrl = new URL(appInternalUrl);
  } catch {
    throw new Error("APP_INTERNAL_URL must be a valid http(s) URL");
  }
  if (appUrl.protocol !== "http:" && appUrl.protocol !== "https:") {
    throw new Error("APP_INTERNAL_URL must be a valid http(s) URL");
  }

  if (internalSecret.length < 16) {
    throw new Error("WORKER_INTERNAL_SECRET must be at least 16 characters");
  }

  const port = env.WORKER_PORT?.trim() ? Number(env.WORKER_PORT) : 4200;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("WORKER_PORT must be an integer between 1 and 65535");
  }

  const host = env.WORKER_HOST?.trim() || "127.0.0.1";

  const outboxIntervalMs = env.WHATSAPP_OUTBOX_INTERVAL_MS?.trim()
    ? Number(env.WHATSAPP_OUTBOX_INTERVAL_MS)
    : 2_000;
  if (
    !Number.isInteger(outboxIntervalMs) ||
    outboxIntervalMs < 250 ||
    outboxIntervalMs > 60_000
  ) {
    throw new Error(
      "WHATSAPP_OUTBOX_INTERVAL_MS must be an integer between 250 and 60000",
    );
  }

  const retentionIntervalMs = env.WHATSAPP_RETENTION_INTERVAL_MS?.trim()
    ? Number(env.WHATSAPP_RETENTION_INTERVAL_MS)
    : 86_400_000;
  if (
    !Number.isInteger(retentionIntervalMs) ||
    retentionIntervalMs < 60_000 ||
    retentionIntervalMs > 604_800_000
  ) {
    throw new Error(
      "WHATSAPP_RETENTION_INTERVAL_MS must be an integer between 60000 and 604800000",
    );
  }

  const originsRaw =
    env.WORKER_ALLOWED_ORIGINS?.trim() || env.NEXTAUTH_URL?.trim() || "";
  const allowedOrigins: string[] = [];
  for (const raw of originsRaw.split(",")) {
    const value = raw.trim();
    if (!value) continue;
    let origin: URL;
    try {
      origin = new URL(value);
    } catch {
      throw new Error(`Invalid allowed origin: ${value}`);
    }
    if (origin.protocol !== "http:" && origin.protocol !== "https:") {
      throw new Error(`Invalid allowed origin: ${value}`);
    }
    if (!allowedOrigins.includes(origin.origin)) {
      allowedOrigins.push(origin.origin);
    }
  }

  return {
    databaseUrl,
    redisUrl,
    appInternalUrl: appUrl.origin,
    internalSecret,
    host,
    port,
    allowedOrigins,
    outboxIntervalMs,
    retentionIntervalMs,
  };
}
