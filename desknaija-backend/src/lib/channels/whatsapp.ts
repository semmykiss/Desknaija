/**
 * WhatsApp Cloud API client - official Graph API, plain fetch.
 *
 * Configuration comes from a stored connection: `config.phoneNumberId` is
 * the phone-number-id and the encrypted `secret` is the WAAccessToken.
 */
export type WhatsAppConfig = {
  phoneNumberId: string;
  accessToken: string;
};

export function whatsappConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): WhatsAppConfig | null {
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const accessToken = env.WHATSAPP_ACCESS_TOKEN?.trim();
  if (!phoneNumberId || !accessToken) return null;
  return { phoneNumberId, accessToken };
}

/** Resolve a WhatsApp config from a stored connection (per-connection wins). */
export function resolveWhatsAppConfig(
  connection: {
    address: string;
    config: Record<string, unknown>;
    secret?: string | null;
  },
  env: Record<string, string | undefined> = process.env,
): WhatsAppConfig | null {
  const envConfig = whatsappConfigFromEnv(env);
  const phoneNumberId =
    typeof connection.config.phoneNumberId === "string" &&
    connection.config.phoneNumberId.trim()
      ? connection.config.phoneNumberId.trim()
      : envConfig?.phoneNumberId;
  const accessToken =
    connection.secret?.trim() || envConfig?.accessToken || null;
  if (!phoneNumberId || !accessToken) return null;
  return { phoneNumberId, accessToken };
}

export function graphApiBase(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.GRAPH_API_BASE ?? "https://graph.facebook.com";
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

import type { GraphMessage, SkipReason } from "./graph";

export type WhatsAppRawMessage = {
  id: string;
  from?: { wa_id?: string | null; name?: string | null } | null;
  timestamp: string | null;
  text?: { body?: string | null } | null;
  replyToId?: string | null;
  quotedMessage?: { id?: string | null } | null;
  isFromMe?: boolean | null;
};

export type WhatsAppPage = {
  messages: WhatsAppRawMessage[];
  /** Cursor for the next page, if any. */
  nextCursor: string | null;
};

/**
 * Normalize one WhatsApp Cloud message into the GraphMessage shape consumed
 * by the shared ingest pipeline (`normalizeGraphMessage`).
 */
export function normalizeWhatsAppMessage(
  raw: WhatsAppRawMessage,
  ownAddresses: string[],
): GraphMessage | { skip: SkipReason } {
  if (raw.isFromMe) {
    return { skip: "own_message" };
  }
  if (!raw.from?.wa_id || !raw.id) {
    return { skip: "no_sender" };
  }
  if (ownAddresses.includes(raw.from.wa_id)) {
    return { skip: "own_message" };
  }
  const fromAddress = raw.from.wa_id;
  return {
    id: raw.id,
    internetMessageId: null,
    conversationId: raw.replyToId ?? null,
    subject: raw.text?.body ?? "",
    from: {
      emailAddress: { address: fromAddress, name: raw.from.name ?? null },
    },
    receivedDateTime: raw.timestamp,
    body: { contentType: "text/plain", content: raw.text?.body ?? "" },
    isDraft: false,
  };
}

// ---------------------------------------------------------------------------
// Graph API calls
// ---------------------------------------------------------------------------

export class WhatsAppApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok)
    throw new WhatsAppApiError(
      `WhatsApp API ${res.status}: ${text.slice(0, 200)}`,
      res.status,
    );
  return JSON.parse(text) as T;
}

/** Fetch the latest WhatsApp Cloud messages (paginated). */
export async function listWhatsAppMessages(
  config: WhatsAppConfig,
  opts: { limit?: number; cursor?: string; fetchImpl?: FetchLike } = {},
  fetchImpl: FetchLike = fetch,
): Promise<WhatsAppPage> {
  const base = graphApiBase();
  const url = new URL(
    `${base}/${encodeURIComponent(config.phoneNumberId)}/messages`,
  );
  url.searchParams.set("limit", String(opts.limit ?? 100));
  if (opts.cursor) url.searchParams.set("after", opts.cursor);
  url.searchParams.set("access_token", config.accessToken);
  const res = await fetchImpl(url.toString(), {
    headers: { Authorization: `Bearer ${config.accessToken}` },
  });
  const body = await parseJson<{
    data?: WhatsAppRawMessage[];
    paging?: { next?: string | { c?: string } | null };
  }>(res);
  const next = body.paging?.next;
  return {
    messages: body.data ?? [],
    nextCursor:
      typeof next === "string"
        ? next
        : next && typeof next === "object"
          ? ((next as { c?: string }).c ?? null)
          : null,
  };
}

export type SendWhatsAppMessageInput = {
  to: string; // phone number, E.164
  type: "text" | "image" | "document" | "audio" | "video";
  text?: string;
  media?: { id: string; caption?: string | null };
};

export async function sendWhatsAppMessage(
  config: WhatsAppConfig,
  input: SendWhatsAppMessageInput,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const url = new URL(
    `${graphApiBase()}/${encodeURIComponent(config.phoneNumberId)}/messages`,
  );
  url.searchParams.set("access_token", config.accessToken);
  const payload: Record<string, unknown> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: input.to,
  };
  if (input.type === "text") {
    if (!input.text) throw new Error("Text messages require body text");
    payload.type = "text";
    payload.text = { body: input.text };
  } else {
    if (!input.media?.id)
      throw new Error(`${input.type} messages require a media id`);
    payload.type = input.type;
    payload.media = {
      id: input.media.id,
      caption: input.media.caption ?? null,
    };
  }
  const res = await fetchImpl(url.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new WhatsAppApiError(
      `WhatsApp API ${res.status}: ${text.slice(0, 200)}`,
      res.status,
    );
  }
}
