/**
 * Shared SMS helpers and inbound webhook payload normalisation.
 *
 * Both SMS providers (TextBee and a generic HTTP SMS gateway) normalise
 * inbound messages into the GraphMessage shape consumed by the shared
 * `ingestMessages` pipeline, so idempotency, threading, customer lookup and
 * ticket creation/replies behave exactly as for the other channels.
 *
 * Pure module: no network, no DB, no framework imports.
 */
import { createHash } from "node:crypto";
import type { GraphMessage, SkipReason } from "./graph";

export const SMS_CHANNEL_TYPES = ["textbee", "sms_gateway"] as const;
export type SmsChannelType = (typeof SMS_CHANNEL_TYPES)[number];

export function isSmsChannelType(value: unknown): value is SmsChannelType {
  return value === "textbee" || value === "sms_gateway";
}

export function smsWebhookBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    env.INBOUND_SMS_URL?.trim() ||
    env.NEXTAUTH_URL?.trim() ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");
}

export function inboundSmsWebhookUrl(
  connectionId: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const override = env.INBOUND_SMS_URL?.trim();
  const path = override
    ? `/${connectionId}`
    : `/api/inbound/sms/${connectionId}`;
  return `${smsWebhookBaseUrl(env)}${path}`;
}

// ---------------------------------------------------------------------------
// Address / phone helpers
// ---------------------------------------------------------------------------

export function phoneDigits(value: string): string {
  return value.replace(/[^\d]/g, "");
}

/**
 * Normalise a phone number: keep a leading `+` and digits, dropping spaces,
 * dashes, dots and parentheses. Returns null when it does not look like a
 * phone number.
 */
export function normalizePhone(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\+?[0-9][0-9\s().-]{4,24}$/.test(trimmed)) return null;
  const digits = phoneDigits(trimmed);
  if (digits.length < 5) return null;
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}

/**
 * Normalise an SMS sender/recipient address. Phone numbers are canonicalised;
 * short alphanumeric sender IDs are kept as-is.
 */
export function normalizeSmsAddress(value: unknown): string | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    return normalizeSmsAddress(
      rec.phone ?? rec.number ?? rec.address ?? rec.id ?? rec.msisdn,
    );
  }
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64 || /[\r\n<>]/.test(trimmed))
    return null;
  return normalizePhone(trimmed) ?? trimmed;
}

/** Compare two phone-like addresses, tolerating country-code prefixes. */
export function phonesMatch(a: string, b: string): boolean {
  const da = phoneDigits(a);
  const db = phoneDigits(b);
  if (!da || !db) return false;
  if (da === db) return true;
  return da.length >= 9 && db.length >= 9 && da.slice(-9) === db.slice(-9);
}

function addressIsOwn(address: string, ownAddresses: string[]): boolean {
  const target = address.toLowerCase();
  return ownAddresses.some((own) => {
    const o = own.trim().toLowerCase();
    if (!o) return false;
    if (o === target) return true;
    if (normalizePhone(o) && normalizePhone(address))
      return phonesMatch(o, address);
    return false;
  });
}

// ---------------------------------------------------------------------------
// Raw message normalisation
// ---------------------------------------------------------------------------

export type SmsRawMessage = {
  id?: unknown;
  _id?: unknown;
  messageId?: unknown;
  smsId?: unknown;
  from?: unknown;
  sender?: unknown;
  address?: unknown;
  msisdn?: unknown;
  phone?: unknown;
  to?: unknown;
  recipient?: unknown;
  recipients?: unknown;
  message?: unknown;
  body?: unknown;
  text?: unknown;
  content?: unknown;
  direction?: unknown;
  type?: unknown;
  receivedAt?: unknown;
  createdAt?: unknown;
  timestamp?: unknown;
  date?: unknown;
  isFromMe?: unknown;
  deviceId?: unknown;
  [key: string]: unknown;
};

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value))
      return String(value);
  }
  return null;
}

export function smsRawId(raw: SmsRawMessage): string | null {
  return firstString(raw._id, raw.id, raw.messageId, raw.smsId);
}

export function parseSmsTimestamp(value: unknown): Date | null {
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      const ms = n < 1e12 ? n * 1000 : n;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function isOutboundDirection(raw: SmsRawMessage): boolean {
  if (raw.isFromMe === true) return true;
  const direction = firstString(raw.direction, raw.type)?.toLowerCase() ?? "";
  if (!direction) return false;
  return /(outbound|outgoing|sent|send)/.test(direction);
}

export function smsRawBody(raw: SmsRawMessage): string {
  return firstString(raw.message, raw.body, raw.text, raw.content) ?? "";
}

/**
 * Normalise a raw SMS message into the GraphMessage shape consumed by the
 * shared ingest pipeline. Outbound/own messages are skipped.
 */
export function normalizeSmsRawMessage(
  raw: SmsRawMessage,
  ownAddresses: string[] = [],
  opts: { assumeInbound?: boolean } = {},
): GraphMessage | { skip: SkipReason } {
  if (!raw || typeof raw !== "object") return { skip: "no_sender" };
  if (isOutboundDirection(raw)) return { skip: "own_message" };
  if (!opts.assumeInbound && raw.isFromMe === true)
    return { skip: "own_message" };

  const id = smsRawId(raw);
  if (!id) return { skip: "no_id" };

  const fromAddress = normalizeSmsAddress(
    raw.from ?? raw.sender ?? raw.address ?? raw.msisdn ?? raw.phone,
  );
  if (!fromAddress) return { skip: "no_sender" };
  if (addressIsOwn(fromAddress, ownAddresses))
    return { skip: "own_message" };

  const body = smsRawBody(raw);
  const received = parseSmsTimestamp(
    raw.receivedAt ?? raw.createdAt ?? raw.timestamp ?? raw.date,
  );
  const cleanBody = body.trim() || "(empty message)";
  const subject =
    cleanBody
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || `SMS from ${fromAddress}`;

  return {
    id: id.slice(0, 512),
    internetMessageId: null,
    conversationId: null,
    subject,
    from: { emailAddress: { address: fromAddress, name: null } },
    receivedDateTime: received ? received.toISOString() : null,
    body: { contentType: "text/plain", content: cleanBody },
    isDraft: false,
  };
}

// ---------------------------------------------------------------------------
// Webhook payload normalisation (generic gateway + TextBee-shaped payloads)
// ---------------------------------------------------------------------------

export type SmsPayloadNormalizeResult =
  | {
      ok: true;
      messages: GraphMessage[];
      skipped: Partial<Record<SkipReason | "invalid", number>>;
    }
  | { ok: false; reason: "invalid_payload" };

function looksLikeMessage(raw: Record<string, unknown>): boolean {
  return (
    "message" in raw ||
    "body" in raw ||
    "text" in raw ||
    "content" in raw ||
    "from" in raw ||
    "sender" in raw ||
    "msisdn" in raw
  );
}

function collectRawMessages(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
  }
  if (!payload || typeof payload !== "object") return [];
  const root = payload as Record<string, unknown>;

  for (const key of ["messages", "items", "results", "entries"]) {
    if (Array.isArray(root[key])) {
      const list = root[key] as unknown[];
      return list.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === "object" && !Array.isArray(item),
      );
    }
  }

  if (root.data !== undefined && root.data !== null) {
    if (Array.isArray(root.data) || typeof root.data === "object") {
      const nested = collectRawMessages(root.data);
      if (nested.length || !looksLikeMessage(root)) return nested;
    }
  }

  if (looksLikeMessage(root)) return [root];
  return [];
}

/**
 * Turn an inbound SMS webhook payload into GraphMessages. Accepts a single
 * message object, an array of messages, or an envelope
 * (`{ messages: [...] }`, `{ data: [...] }`, `{ data: { ... } }`,
 * `{ success: true, data: { ... } }`, or TextBee-shaped fields).
 *
 * Messages without a provider id get a deterministic SHA-256 id from the
 * connection, sender, body and timestamp so provider retries dedupe.
 */
export function normalizeInboundSmsPayload(
  payload: unknown,
  opts: { connectionId: string },
): SmsPayloadNormalizeResult {
  if (
    !payload ||
    (typeof payload !== "object" && !Array.isArray(payload))
  ) {
    return { ok: false, reason: "invalid_payload" };
  }
  const raws = collectRawMessages(payload);
  if (!raws.length) return { ok: false, reason: "invalid_payload" };

  const messages: GraphMessage[] = [];
  const skipped: Partial<Record<SkipReason | "invalid", number>> = {};

  for (const rawRecord of raws) {
    const raw = rawRecord as SmsRawMessage;
    let id = smsRawId(raw);
    const fromAddress = normalizeSmsAddress(
      raw.from ?? raw.sender ?? raw.address ?? raw.msisdn ?? raw.phone,
    );
    const body = smsRawBody(raw);
    const date = parseSmsTimestamp(
      raw.receivedAt ?? raw.createdAt ?? raw.timestamp ?? raw.date,
    );
    if (!id) {
      id = `sha256:${createHash("sha256")
        .update(
          [
            opts.connectionId,
            fromAddress ?? "",
            body,
            date ? date.toISOString() : "",
          ].join("\n"),
        )
        .digest("hex")}`;
    }
    const normalized = normalizeSmsRawMessage(
      { ...raw, _id: id },
      [],
      { assumeInbound: true },
    );
    if ("skip" in normalized) {
      skipped[normalized.skip] = (skipped[normalized.skip] ?? 0) + 1;
      continue;
    }
    messages.push(normalized);
  }

  return { ok: true, messages, skipped };
}
