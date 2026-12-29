import { createHash } from "node:crypto";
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
  return (env.GRAPH_API_BASE ?? "https://graph.facebook.com").replace(
    /\/+$/,
    "",
  );
}

/** Graph API version used by WhatsApp calls (Meta's current stable version). */
export function whatsappGraphVersion(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.WHATSAPP_GRAPH_API_VERSION?.trim() || "v27.0";
}

/** Versioned Graph URL for a phone-number-id resource. */
export function whatsappGraphUrl(
  config: Pick<WhatsAppConfig, "phoneNumberId">,
  resource: "messages" | "media",
  env: Record<string, string | undefined> = process.env,
): URL {
  return new URL(
    `${graphApiBase(env)}/${whatsappGraphVersion(env)}/${encodeURIComponent(config.phoneNumberId)}/${resource}`,
  );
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
  const url = whatsappGraphUrl(config, "messages");
  url.searchParams.set("limit", String(opts.limit ?? 100));
  if (opts.cursor) url.searchParams.set("after", opts.cursor);
  // Never put the access token in the URL/query string: URLs leak into logs
  // and proxies. Meta accepts the bearer token in the Authorization header.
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
  to: string; // phone number, E.164 digits
  type: "text" | "image" | "document" | "audio" | "video";
  text?: string;
  media?: { id: string; caption?: string | null };
};

export type SendWhatsAppMessageResult = {
  /** Provider message id (wamid). Null if Meta omitted it in the response. */
  messageId: string | null;
};

export async function sendWhatsAppMessage(
  config: WhatsAppConfig,
  input: SendWhatsAppMessageInput,
  fetchImpl: FetchLike = fetch,
): Promise<SendWhatsAppMessageResult> {
  const url = whatsappGraphUrl(config, "messages");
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
    payload[input.type] = {
      id: input.media.id,
      ...(input.media.caption ? { caption: input.media.caption } : {}),
    };
  }
  const res = await fetchImpl(url.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.accessToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new WhatsAppApiError(
      `WhatsApp API ${res.status}: ${text.slice(0, 200)}`,
      res.status,
    );
  }
  const body = await res.json().catch(() => null);
  const messageId =
    body &&
    typeof body === "object" &&
    Array.isArray((body as { messages?: unknown }).messages)
      ? ((body as { messages: Array<{ id?: unknown }> }).messages[0]?.id ??
        null)
      : null;
  return {
    messageId: typeof messageId === "string" && messageId ? messageId : null,
  };
}

// ---------------------------------------------------------------------------
// Media (official Cloud API media metadata + binary download)
// ---------------------------------------------------------------------------

/** Generic versioned Graph object URL for a media id or WABA id. */
export function whatsappGraphObjectUrl(
  objectId: string,
  resource = "",
  env: Record<string, string | undefined> = process.env,
): URL {
  const suffix = resource ? `/${resource.replace(/^\/+/, "")}` : "";
  return new URL(
    `${graphApiBase(env)}/${whatsappGraphVersion(env)}/${encodeURIComponent(objectId)}${suffix}`,
  );
}

export type WhatsAppMediaInfo = {
  id: string;
  url: string;
  mimeType: string | null;
  sha256: string | null;
  fileSize: number | null;
};

/** Fetch time-limited media download URL + metadata for a media id. */
export async function getWhatsAppMediaInfo(
  config: WhatsAppConfig,
  mediaId: string,
  opts: { env?: Record<string, string | undefined>; fetchImpl?: FetchLike } = {},
): Promise<WhatsAppMediaInfo> {
  const id = mediaId.trim();
  if (!id) throw new Error("WhatsApp media id is required");
  const url = whatsappGraphObjectUrl(id, "", opts.env);
  const res = await (opts.fetchImpl ?? fetch)(url.toString(), {
    headers: { Authorization: `Bearer ${config.accessToken}` },
  });
  const body = await parseJson<{
    id?: unknown;
    url?: unknown;
    mime_type?: unknown;
    sha256?: unknown;
    file_size?: unknown;
  }>(res);
  if (typeof body.url !== "string" || !body.url) {
    throw new WhatsAppApiError(
      "WhatsApp media metadata response did not include a download URL",
      502,
    );
  }
  const fileSize =
    typeof body.file_size === "number" && Number.isFinite(body.file_size)
      ? body.file_size
      : typeof body.file_size === "string" && /^\d+$/.test(body.file_size)
        ? Number(body.file_size)
        : null;
  return {
    id: typeof body.id === "string" ? body.id : id,
    url: body.url,
    mimeType: typeof body.mime_type === "string" ? body.mime_type : null,
    sha256: typeof body.sha256 === "string" ? body.sha256 : null,
    fileSize,
  };
}

export function whatsappMaxMediaBytes(
  env: Record<string, string | undefined> = process.env,
): number {
  const rawMb = Number(env.WHATSAPP_MEDIA_MAX_MB);
  const mb = Number.isFinite(rawMb) && rawMb > 0 ? rawMb : 16;
  return Math.round(mb * 1024 * 1024);
}

/**
 * Only follow media download URLs on Meta properties (or the configured Graph
 * host for local mock/tests / explicit allow-list). Prevents SSRF via a forged
 * or compromised metadata URL.
 */
export function isAllowedWhatsAppMediaUrl(
  rawUrl: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  const base = new URL(graphApiBase(env));
  const isHttps = url.protocol === "https:";
  const sameAsGraphBase = url.host.toLowerCase() === base.host.toLowerCase();
  if (!isHttps) {
    if (!(base.protocol === "http:" && sameAsGraphBase)) return false;
  }
  const host = url.hostname.toLowerCase();
  if (sameAsGraphBase) return true;
  const allowedSuffixes = [
    "facebook.com",
    "fbcdn.net",
    "fbsbx.com",
    "whatsapp.net",
    "whatsapp.com",
  ];
  if (allowedSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
    return true;
  }
  const extra = (env.WHATSAPP_MEDIA_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return extra.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

export type WhatsAppMediaDownload = {
  data: Buffer;
  contentType: string | null;
  sha256: string;
};

/**
 * Download media bytes from Meta's time-limited URL with bearer auth, manual
 * redirects (each hop re-checked against the allow-list) and a hard byte cap.
 */
export async function downloadWhatsAppMedia(
  config: WhatsAppConfig,
  mediaUrl: string,
  opts: {
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
    maxBytes?: number;
  } = {},
): Promise<WhatsAppMediaDownload> {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxBytes = opts.maxBytes ?? whatsappMaxMediaBytes(env);
  let current = mediaUrl;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!isAllowedWhatsAppMediaUrl(current, env)) {
      throw new WhatsAppApiError(
        "WhatsApp media URL is not on an allowed Meta host",
        400,
      );
    }
    const res = await fetchImpl(current, {
      headers: { Authorization: `Bearer ${config.accessToken}` },
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        throw new WhatsAppApiError(
          "WhatsApp media redirect was missing a Location header",
          502,
        );
      }
      current = new URL(location, current).toString();
      continue;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new WhatsAppApiError(
        `WhatsApp media download ${res.status}: ${text.slice(0, 200)}`,
        res.status,
      );
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      if (res.body) await res.body.cancel().catch(() => {});
      throw new WhatsAppApiError(
        `WhatsApp media exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit`,
        413,
      );
    }
    if (typeof res.arrayBuffer === "function") {
      const chunks: Uint8Array[] = [];
      let total = 0;
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new WhatsAppApiError(
              `WhatsApp media exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit`,
              413,
            );
          }
          chunks.push(value);
        }
      }
      const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      return {
        data: buffer,
        contentType: res.headers.get("content-type"),
        sha256: createHash("sha256").update(buffer).digest("hex"),
      };
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > maxBytes) {
      throw new WhatsAppApiError(
        `WhatsApp media exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit`,
        413,
      );
    }
    return {
      data: buffer,
      contentType: res.headers.get("content-type"),
      sha256: createHash("sha256").update(buffer).digest("hex"),
    };
  }
  throw new WhatsAppApiError("WhatsApp media had too many redirects", 502);
}

// ---------------------------------------------------------------------------
// Message templates (WABA-scoped list + send)
// ---------------------------------------------------------------------------

export type WhatsAppTemplateRecord = {
  id: string | null;
  name: string;
  language: string;
  category: string | null;
  status: string;
  parameterFormat: string | null;
  components: Array<Record<string, unknown>>;
  rejectedReason: string | null;
  qualityScore: Record<string, unknown> | null;
};

export function normalizeMetaTemplate(
  raw: unknown,
): WhatsAppTemplateRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const name = typeof rec.name === "string" ? rec.name.trim() : "";
  const language = typeof rec.language === "string" ? rec.language.trim() : "";
  if (!name || !language) return null;
  const components = Array.isArray(rec.components)
    ? rec.components.filter(
        (c): c is Record<string, unknown> =>
          Boolean(c) && typeof c === "object" && !Array.isArray(c),
      )
    : [];
  const quality =
    rec.quality_score && typeof rec.quality_score === "object"
      ? (rec.quality_score as Record<string, unknown>)
      : null;
  return {
    id: typeof rec.id === "string" ? rec.id : null,
    name,
    language,
    category: typeof rec.category === "string" ? rec.category : null,
    status:
      typeof rec.status === "string" && rec.status.trim()
        ? rec.status.trim().toLowerCase()
        : "pending",
    parameterFormat:
      typeof rec.parameter_format === "string" ? rec.parameter_format : null,
    components,
    rejectedReason:
      typeof rec.rejected_reason === "string" ? rec.rejected_reason : null,
    qualityScore: quality,
  };
}

/** List Meta message templates for a WABA id (paginated). */
export async function listWhatsAppTemplates(
  input: { accessToken: string; businessAccountId: string },
  opts: {
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
    limit?: number;
  } = {},
): Promise<WhatsAppTemplateRecord[]> {
  const wabaId = input.businessAccountId.trim();
  if (!wabaId) throw new Error("WhatsApp business account id is required");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const templates: WhatsAppTemplateRecord[] = [];
  let after: string | null = null;
  for (let page = 0; page < 20; page++) {
    const url = whatsappGraphObjectUrl(wabaId, "message_templates", opts.env);
    url.searchParams.set("limit", String(opts.limit ?? 100));
    url.searchParams.set(
      "fields",
      "id,name,language,category,status,parameter_format,components,rejected_reason,quality_score",
    );
    if (after) url.searchParams.set("after", after);
    const res = await fetchImpl(url.toString(), {
      headers: { Authorization: `Bearer ${input.accessToken}` },
    });
    const body = await parseJson<{
      data?: unknown[];
      paging?: { next?: string | null; cursors?: { after?: string | null } };
    }>(res);
    for (const raw of body.data ?? []) {
      const normalized = normalizeMetaTemplate(raw);
      if (normalized) templates.push(normalized);
    }
    const cursor = body.paging?.cursors?.after ?? null;
    if (!body.paging?.next || !cursor || cursor === after) break;
    after = cursor;
    if (templates.length >= 2000) break;
  }
  return templates;
}

/** Send an approved template message. Parameters are text body variables only. */
export async function sendWhatsAppTemplate(
  config: WhatsAppConfig,
  input: {
    to: string;
    name: string;
    language: string;
    parameters?: string[];
  },
  fetchImpl: FetchLike = fetch,
): Promise<SendWhatsAppMessageResult> {
  const name = input.name.trim();
  const language = input.language.trim();
  if (!name || !language) {
    throw new Error("Template name and language are required");
  }
  const parameters = input.parameters ?? [];
  const template: Record<string, unknown> = {
    name,
    language: { code: language },
  };
  if (parameters.length > 0) {
    template.components = [
      {
        type: "body",
        parameters: parameters.map((text) => ({ type: "text", text })),
      },
    ];
  }
  const url = whatsappGraphUrl(config, "messages");
  const res = await fetchImpl(url.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to,
      type: "template",
      template,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new WhatsAppApiError(
      `WhatsApp API ${res.status}: ${text.slice(0, 200)}`,
      res.status,
    );
  }
  const body = await res.json().catch(() => null);
  const messageId =
    body &&
    typeof body === "object" &&
    Array.isArray((body as { messages?: unknown }).messages)
      ? ((body as { messages: Array<{ id?: unknown }> }).messages[0]?.id ?? null)
      : null;
  return {
    messageId: typeof messageId === "string" && messageId ? messageId : null,
  };
}