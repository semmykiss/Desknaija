/**
 * WhatsApp Cloud API webhook verification, signature checking and payload
 * parsing (official Meta Cloud API only).
 *
 * The public webhook is app-level: Meta signs every POST with the Meta app
 * secret (`X-Hub-Signature-256` over the raw request body), and each change
 * inside the payload names the business phone number id that received it.
 * The phone number id is resolved to one tenant connection only after the
 * signature has been verified.
 */
import { createHash, createHmac } from "node:crypto";
import { safeEqual } from "@/lib/crypto/secrets";
import { ServiceError } from "@/lib/services/errors";

export type WhatsAppWebhookConfig = {
  verifyToken: string | null;
  appSecret: string | null;
};

/** Read webhook credentials from the environment (never logged). */
export function getWhatsAppWebhookConfig(
  env: Record<string, string | undefined> = process.env,
): WhatsAppWebhookConfig {
  return {
    verifyToken: env.WHATSAPP_VERIFY_TOKEN?.trim() || null,
    appSecret:
      env.WHATSAPP_APP_SECRET?.trim() || env.META_APP_SECRET?.trim() || null,
  };
}

export type WhatsAppChallengeResult = {
  status: number;
  contentType: "text/plain";
  body: string;
};

/**
 * GET handshake: `hub.mode=subscribe`, matching `hub.verify_token`, and echo
 * `hub.challenge` as plain text.
 */
export function verifyWhatsAppChallenge(
  params: URLSearchParams,
  env: Record<string, string | undefined> = process.env,
): WhatsAppChallengeResult {
  const config = getWhatsAppWebhookConfig(env);
  if (!config.verifyToken) {
    return {
      status: 503,
      contentType: "text/plain",
      body: "WhatsApp verify token is not configured",
    };
  }
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  if (
    mode === "subscribe" &&
    token !== null &&
    safeEqual(token, config.verifyToken) &&
    challenge !== null
  ) {
    return { status: 200, contentType: "text/plain", body: challenge };
  }
  return {
    status: 403,
    contentType: "text/plain",
    body: "Verification failed",
  };
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Verify `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256(rawBody, app secret)
 * in constant time. Missing config/header or malformed values fail closed.
 */
export function verifyWhatsAppSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string | null | undefined,
): boolean {
  if (!appSecret || !signatureHeader) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(signatureHeader.trim());
  if (!match) return false;
  const expected = createHmac("sha256", appSecret)
    .update(rawBody, "utf8")
    .digest();
  const provided = Buffer.from(match[1], "hex");
  return provided.length === expected.length && safeEqualHex(provided, expected);
}

function safeEqualHex(a: Buffer, b: Buffer): boolean {
  // safeEqual compares UTF-8 strings; hex keeps the byte comparison exact.
  return safeEqual(a.toString("hex"), b.toString("hex"));
}

/* -------------------------------------------------------------------------- */
/* Parsed payload types                                                       */
/* -------------------------------------------------------------------------- */

export type WhatsAppMediaPayload = {
  /** Meta media id used to request the download URL. */
  id: string;
  mimeType: string | null;
  fileName: string | null;
  caption: string | null;
  sha256: string | null;
  voice: boolean | null;
};

export type WhatsAppInboundMessage = {
  /** Provider message id (wamid). */
  id: string;
  /** Sender phone number in international digits (Meta `from`). */
  from: string;
  /** Business-scoped user id when supplied by Meta. */
  bsuid: string | null;
  /** Meta message type (text, image, interactive, ...). */
  type: string;
  /** Display body: text, interactive title, location or safe marker. */
  body: string;
  /** Media descriptor for image/video/audio/document/sticker messages. */
  media?: WhatsAppMediaPayload;
  customerName: string | null;
  replyToExternalId: string | null;
  timestamp: Date | null;
  raw: Record<string, unknown>;
};

export type WhatsAppStatusUpdate = {
  id: string;
  status: string;
  timestamp: Date | null;
  recipientId: string | null;
  errors: unknown;
  raw: Record<string, unknown>;
};

export type WhatsAppWebhookChange = {
  field: string | null;
  phoneNumberId: string | null;
  displayPhoneNumber: string | null;
  messages: WhatsAppInboundMessage[];
  statuses: WhatsAppStatusUpdate[];
};

export type ParsedWhatsAppWebhook = {
  object: string | null;
  field: string | null;
  changes: WhatsAppWebhookChange[];
  messageCount: number;
  statusCount: number;
};

type Rec = Record<string, unknown>;

function asRecord(value: unknown): Rec | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function parseTimestamp(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value < 1e12 ? value * 1000 : value);
  }
  const text = str(value);
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) {
    const numeric = Number(text);
    if (!Number.isFinite(numeric)) return null;
    return new Date(numeric < 1e12 ? numeric * 1000 : numeric);
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const SAFE_MEDIA_LABEL: Record<string, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  document: "Document",
  sticker: "Sticker",
};

/** Remove control characters that could corrupt logs/display. */
function cleanDisplayText(value: string, max = 4096): string {
  const cleaned = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .slice(0, max);
  return cleaned;
}

function safeTypeLabel(type: string): string {
  const label = type.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 30);
  return label || "unknown";
}

export function extractWhatsAppMedia(
  type: string,
  raw: Rec,
): WhatsAppMediaPayload | null {
  if (!Object.prototype.hasOwnProperty.call(SAFE_MEDIA_LABEL, type)) return null;
  const payload = asRecord(raw[type]);
  if (!payload) return null;
  const id = str(payload.id);
  if (!id) return null;
  return {
    id,
    mimeType: str(payload.mime_type),
    fileName: str(payload.filename),
    caption: str(payload.caption),
    sha256: str(payload.sha256) ?? str(payload.enc_sha256),
    voice: typeof payload.voice === "boolean" ? payload.voice : null,
  };
}

function mediaPlaceholder(
  type: string,
  media: WhatsAppMediaPayload | null,
  raw: Rec,
): string {
  const label = SAFE_MEDIA_LABEL[type] ?? "Media";
  const parts: string[] = [];
  if (media?.mimeType) parts.push(media.mimeType);
  if (media?.fileName && type === "document") parts.push(media.fileName);
  const caption =
    media?.caption ??
    str(asRecord(raw[type])?.caption) ??
    null;
  let marker = `[${label}${parts.length ? `: ${parts.join(" - ")}` : ""}]`;
  if (type === "audio" && media?.voice) marker = "[Voice note]";
  if (type === "sticker") marker = "[Sticker]";
  if (caption) marker = `${marker} ${caption}`;
  return marker;
}

export function whatsappMessageBody(
  type: string,
  raw: Rec,
): string {
  switch (type) {
    case "text": {
      const text = asRecord(raw.text);
      const body = str(text?.body);
      return body ? cleanDisplayText(body) : "(empty message)";
    }
    case "button": {
      const button = asRecord(raw.button);
      return (
        str(button?.text)?.slice(0, 1024) ??
        `[Unsupported WhatsApp ${safeTypeLabel(type)} message]`
      );
    }
    case "interactive": {
      const interactive = asRecord(raw.interactive);
      const reply =
        asRecord(interactive?.button_reply) ??
        asRecord(interactive?.list_reply) ??
        asRecord(interactive?.nfm_reply);
      const title =
        str(reply?.title) ??
        str(reply?.response_json);
      return (
        title?.slice(0, 2048) ??
        `[Unsupported WhatsApp ${safeTypeLabel(type)} message]`
      );
    }
    case "location": {
      const location = asRecord(raw.location);
      const lat = location?.latitude;
      const lng = location?.longitude;
      if (
        typeof lat === "number" &&
        typeof lng === "number" &&
        Number.isFinite(lat) &&
        Number.isFinite(lng)
      ) {
        const name = str(location?.name);
        const address = str(location?.address);
        const details = [name, address].filter(Boolean).join(", ");
        return `[Location: ${lat}, ${lng}${details ? ` - ${details}` : ""}]`;
      }
      return `[Unsupported WhatsApp ${safeTypeLabel(type)} message]`;
    }
    case "image":
    case "video":
    case "audio":
    case "document":
    case "sticker": {
      const media = extractWhatsAppMedia(type, raw);
      return mediaPlaceholder(type, media, raw);
    }
    case "reaction": {
      const reaction = asRecord(raw.reaction);
      const emoji = str(reaction?.emoji)?.slice(0, 32);
      return emoji ? `[Reaction: ${emoji}]` : "[Reaction]";
    }
    case "contacts": {
      const contacts = asArray(raw.contacts)
        .map((entry) => {
          const contact = asRecord(entry);
          if (!contact) return null;
          const nameObj = asRecord(contact.name);
          const name =
            str(nameObj?.formatted_name) ??
            [str(nameObj?.first_name), str(nameObj?.last_name)]
              .filter(Boolean)
              .join(" ");
          const phones = asArray(contact.phones)
            .map((p) => str(asRecord(p)?.phone))
            .filter((p): p is string => Boolean(p))
            .join(", ");
          if (!name && !phones) return null;
          return `${name || "Contact"}${phones ? ` (${phones})` : ""}`;
        })
        .filter((entry): entry is string => Boolean(entry));
      return contacts.length
        ? `[Contact${contacts.length > 1 ? "s" : ""}: ${contacts.join("; ")}]`
        : "[Contact card]";
    }
    case "order": {
      const order = asRecord(raw.order);
      const items = asArray(order?.product_items)
        .map((entry) => {
          const item = asRecord(entry);
          if (!item) return null;
          const id = str(item.product_retailer_id) ?? "item";
          const qty = str(item.quantity) ?? "1";
          return `${id} x${qty}`;
        })
        .filter((entry): entry is string => Boolean(entry));
      const text = str(order?.text);
      return `[Order${items.length ? `: ${items.join(", ")}` : ""}]${text ? ` ${text}` : ""}`;
    }
    case "system": {
      const system = asRecord(raw.system);
      const text = str(system?.body);
      return text
        ? `[System: ${text.slice(0, 1024)}]`
        : "[System message]";
    }
    default:
      // Never echo arbitrary provider keys into visible ticket text.
      return `[Unsupported WhatsApp ${safeTypeLabel(type)} message]`;
  }
}
function parseStatus(raw: unknown): WhatsAppStatusUpdate | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = str(rec.id);
  const status = str(rec.status);
  if (!id || !status) return null;
  return {
    id,
    status: status.toLowerCase(),
    timestamp: parseTimestamp(rec.timestamp),
    recipientId: str(rec.recipient_id),
    errors: rec.errors ?? null,
    raw: rec,
  };
}

/**
 * Parse and normalise a WhatsApp webhook JSON body. Throws a 400 ServiceError
 * when the body is not a JSON object. Individual malformed messages/statuses
 * are ignored rather than failing the whole batch.
 */
export function parseWhatsAppWebhook(rawBody: string): ParsedWhatsAppWebhook {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawBody);
  } catch {
    throw new ServiceError(400, "WhatsApp webhook payload must be valid JSON");
  }
  const root = asRecord(decoded);
  if (!root) {
    throw new ServiceError(
      400,
      "WhatsApp webhook payload must be a JSON object",
    );
  }

  const changes: WhatsAppWebhookChange[] = [];
  let messageCount = 0;
  let statusCount = 0;
  let firstField: string | null = null;

  for (const rawEntry of asArray(root.entry)) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    for (const rawChange of asArray(entry.changes)) {
      const change = asRecord(rawChange);
      if (!change) continue;
      const field = str(change.field);
      if (!firstField && field) firstField = field;
      const value = asRecord(change.value);
      if (!value) continue;
      const metadata = asRecord(value.metadata);
      const phoneNumberId = str(metadata?.phone_number_id);
      const displayPhoneNumber = str(metadata?.display_phone_number);

      const names = new Map<string, string>();
      for (const rawContact of asArray(value.contacts)) {
        const contact = asRecord(rawContact);
        const waId = str(contact?.wa_id);
        const profile = asRecord(contact?.profile);
        const name = str(profile?.name);
        if (waId && name) names.set(waId, name);
      }

      const messages: WhatsAppInboundMessage[] = [];
      for (const rawMessage of asArray(value.messages)) {
        const message = asRecord(rawMessage);
        if (!message) continue;
        const id = str(message.id);
        const from = str(message.from);
        if (!id || !from) continue;
        const type = str(message.type)?.toLowerCase() ?? "unknown";
        const context = asRecord(message.context);
        const media = extractWhatsAppMedia(type, message);
        messages.push({
          id,
          from,
          bsuid:
            str(message.from_user_id) ??
            str(message.user_id) ??
            str(message.bsuid),
          type,
          body: whatsappMessageBody(type, message),
          ...(media ? { media } : {}),
          customerName: names.get(from) ?? null,
          replyToExternalId: str(context?.id),
          timestamp: parseTimestamp(message.timestamp),
          raw: message,
        });
      }

      const statuses: WhatsAppStatusUpdate[] = [];
      for (const rawStatus of asArray(value.statuses)) {
        const parsed = parseStatus(rawStatus);
        if (parsed) statuses.push(parsed);
      }

      messageCount += messages.length;
      statusCount += statuses.length;
      changes.push({
        field,
        phoneNumberId,
        displayPhoneNumber,
        messages,
        statuses,
      });
    }
  }

  return {
    object: str(root.object),
    field: firstField,
    changes,
    messageCount,
    statusCount,
  };
}

/** Cheap routing hint for the webhook inbox row (first phone number id). */
export function firstPhoneNumberId(
  payload: ParsedWhatsAppWebhook,
): string | null {
  for (const change of payload.changes) {
    if (change.phoneNumberId) return change.phoneNumberId;
  }
  return null;
}

/**
 * Validate the raw Meta payload for storage and return the parsed summary.
 * Used by both the webhook route and the worker-driven processor.
 */
export function inspectWhatsAppWebhook(rawBody: string): ParsedWhatsAppWebhook {
  if (!rawBody.trim()) {
    throw new ServiceError(400, "WhatsApp webhook body is empty");
  }
  return parseWhatsAppWebhook(rawBody);
}
