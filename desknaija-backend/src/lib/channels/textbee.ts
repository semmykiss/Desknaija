/**
 * TextBee SMS client - official gateway API, plain fetch.
 *
 * Base URL: https://api.textbee.dev/api/v1/gateway
 * Auth header: x-api-key
 *
 * Endpoints used:
 *  - POST /send-sms       { deviceId, recipients: string[], message }
 *  - POST /send-bulk-sms  { deviceId, messages: [{ recipients, message }] }
 *  - GET  /messages       ?direction=received&page=1&limit=20
 *
 * Configuration comes from a stored connection: `config.deviceId` is the
 * TextBee device id and the encrypted `secret` is the TextBee API key.
 */
import type { GraphMessage, SkipReason } from "./graph";
import { normalizeSmsRawMessage, smsRawId, type SmsRawMessage } from "./sms";

export type TextBeeConfig = {
  deviceId: string;
  apiKey: string;
  baseUrl?: string;
};

export function textbeeApiBase(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    env.TEXTBEE_API_BASE?.trim() ||
    "https://api.textbee.dev/api/v1/gateway"
  ).replace(/\/+$/, "");
}

export function textbeeConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): TextBeeConfig | null {
  const deviceId = env.TEXTBEE_DEVICE_ID?.trim();
  const apiKey = env.TEXTBEE_API_KEY?.trim();
  if (!deviceId || !apiKey) return null;
  return { deviceId, apiKey, baseUrl: textbeeApiBase(env) };
}

/** Resolve a TextBee config from a stored connection (per-connection wins). */
export function resolveTextBeeConfig(
  connection: {
    address: string;
    config: Record<string, unknown>;
    secret?: string | null;
  },
  env: Record<string, string | undefined> = process.env,
): TextBeeConfig | null {
  const envConfig = textbeeConfigFromEnv(env);
  const deviceId =
    typeof connection.config.deviceId === "string" &&
    connection.config.deviceId.trim()
      ? connection.config.deviceId.trim()
      : envConfig?.deviceId;
  const apiKey = connection.secret?.trim() || envConfig?.apiKey;
  if (!deviceId || !apiKey) return null;
  return { deviceId, apiKey, baseUrl: textbeeApiBase(env) };
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------

export class TextBeeApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok)
    throw new TextBeeApiError(
      `TextBee API ${res.status}: ${text.slice(0, 200)}`,
      res.status,
    );
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new TextBeeApiError("TextBee API returned invalid JSON", res.status);
  }
}

function extractProviderId(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const rec = body as Record<string, unknown>;
  const data =
    rec.data && typeof rec.data === "object" && !Array.isArray(rec.data)
      ? (rec.data as Record<string, unknown>)
      : null;
  const candidates: unknown[] = [
    data?._id,
    data?.id,
    data?.messageId,
    rec._id,
    rec.id,
    rec.messageId,
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export type SendTextBeeResult = {
  providerMessageId: string | null;
  raw: unknown;
};

export type TextBeeSendInput = {
  /** Recipient phone numbers in international format. */
  recipients: string[];
  message: string;
};

/** Send one SMS (one or more recipients) through a TextBee device. */
export async function sendTextBeeSms(
  config: TextBeeConfig,
  input: TextBeeSendInput,
  fetchImpl: FetchLike = fetch,
): Promise<SendTextBeeResult> {
  const recipients = input.recipients
    .map((r) => r.trim())
    .filter(Boolean);
  if (!recipients.length) throw new Error("At least one recipient is required");
  if (!input.message.trim()) throw new Error("Message text is required");

  const base = (config.baseUrl ?? textbeeApiBase()).replace(/\/+$/, "");
  const res = await fetchImpl(`${base}/send-sms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
    },
    body: JSON.stringify({
      deviceId: config.deviceId,
      recipients,
      message: input.message,
    }),
  });
  const body = await parseJson<unknown>(res);
  return { providerMessageId: extractProviderId(body), raw: body };
}

export type TextBeeBulkMessage = {
  recipients: string[];
  message: string;
};

/** Send multiple distinct SMS messages in one bulk request. */
export async function sendTextBeeBulkSms(
  config: TextBeeConfig,
  messages: TextBeeBulkMessage[],
  fetchImpl: FetchLike = fetch,
): Promise<SendTextBeeResult> {
  if (!messages.length) throw new Error("At least one message is required");
  const payload = messages.map((entry) => {
    const recipients = entry.recipients
      .map((r) => r.trim())
      .filter(Boolean);
    if (!recipients.length)
      throw new Error("Every bulk message needs a recipient");
    if (!entry.message.trim())
      throw new Error("Every bulk message needs text");
    return { recipients, message: entry.message };
  });

  const base = (config.baseUrl ?? textbeeApiBase()).replace(/\/+$/, "");
  const res = await fetchImpl(`${base}/send-bulk-sms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
    },
    body: JSON.stringify({ deviceId: config.deviceId, messages: payload }),
  });
  const body = await parseJson<unknown>(res);
  return { providerMessageId: extractProviderId(body), raw: body };
}

export type TextBeePage = {
  messages: SmsRawMessage[];
  page: number;
  limit: number;
  hasMore: boolean;
  total: number | null;
};

function asMessageList(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return [];
  const rec = body as Record<string, unknown>;
  for (const key of ["data", "messages", "items", "results"]) {
    const value = rec[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const nested = asMessageList(value);
      if (nested.length) return nested;
    }
  }
  return [];
}

function readNumber(body: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const v = body[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && Number.isFinite(Number(v)))
      return Number(v);
  }
  return null;
}

/**
 * List SMS message history from TextBee.
 *
 * Defaults to received messages (`direction=received`) for inbound sync;
 * pass `direction: "sent"` or omit for history browsing.
 */
export async function listTextBeeMessages(
  config: TextBeeConfig,
  opts: {
    direction?: "received" | "sent";
    page?: number;
    limit?: number;
  } = {},
  fetchImpl: FetchLike = fetch,
): Promise<TextBeePage> {
  const base = (config.baseUrl ?? textbeeApiBase()).replace(/\/+$/, "");
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const limit = Math.min(100, Math.max(1, Math.floor(opts.limit ?? 20)));
  const url = new URL(`${base}/messages`);
  if (opts.direction) url.searchParams.set("direction", opts.direction);
  url.searchParams.set("page", String(page));
  url.searchParams.set("limit", String(limit));

  const res = await fetchImpl(url.toString(), {
    headers: { "x-api-key": config.apiKey, Accept: "application/json" },
  });
  const body = await parseJson<unknown>(res);
  const rawList = asMessageList(body).filter(
    (item): item is SmsRawMessage =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );

  const root =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const meta =
    root.meta && typeof root.meta === "object"
      ? (root.meta as Record<string, unknown>)
      : root;
  const total = readNumber(meta, ["total", "count", "totalCount"]);
  const totalPages = readNumber(meta, ["totalPages", "pages"]);
  const hasMore =
    totalPages !== null
      ? page < totalPages
      : total !== null
        ? page * limit < total
        : rawList.length >= limit;

  return {
    messages: rawList,
    page,
    limit,
    hasMore: rawList.length > 0 && hasMore,
    total,
  };
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Convert raw TextBee messages to GraphMessage, dropping skipped ones. */
export function textbeeMessagesToGraphMessages(
  messages: SmsRawMessage[],
  ownAddresses: string[],
): {
  messages: GraphMessage[];
  skipped: Partial<Record<SkipReason, number>>;
} {
  const out: GraphMessage[] = [];
  const skipped: Partial<Record<SkipReason, number>> = {};
  for (const raw of messages) {
    const normalized = normalizeSmsRawMessage(raw, ownAddresses);
    if ("skip" in normalized) {
      skipped[normalized.skip] = (skipped[normalized.skip] ?? 0) + 1;
      continue;
    }
    out.push(normalized);
  }
  return { messages: out, skipped };
}

export { smsRawId };
