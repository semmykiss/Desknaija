/**
 * Microsoft Graph mail client.
 *
 * Official APIs used (Microsoft Learn):
 *  - Client credentials token:  POST /{tenant}/oauth2/v2.0/token
 *  - Send mail:                 POST /v1.0/users/{id|UPN}/sendMail
 *  - Delta query on messages:   GET  /v1.0/users/{id|UPN}/mailFolders('inbox')/messages/delta
 *  - Change subscriptions:      POST /v1.0/subscriptions
 *
 * The client is deliberately small and dependency-free (global fetch) and takes
 * an injectable `fetchImpl` so tests never call Microsoft.
 */

export type GraphConfig = {
  /** Entra directory (tenant) id. */
  tenantId: string;
  /** Application (client) id of the app registration. */
  clientId: string;
  /** Client secret value. Never logged. */
  clientSecret: string;
  /** Mailbox UPN the app is allowed to access (EXO application access policy). */
  mailbox: string;
  /** Graph base URL; overridden only by tests. */
  baseUrl?: string;
  /** Login base URL; overridden only by tests. */
  loginBaseUrl?: string;
};

export type GraphRecipient = {
  emailAddress?: { address?: string | null; name?: string | null };
};

export type GraphMessage = {
  id: string;
  internetMessageId?: string | null;
  conversationId?: string | null;
  subject?: string | null;
  from?: {
    emailAddress?: { address?: string | null; name?: string | null };
  } | null;
  toRecipients?: GraphRecipient[] | null;
  ccRecipients?: GraphRecipient[] | null;
  receivedDateTime?: string | null;
  body?: { contentType?: string | null; content?: string | null } | null;
  bodyPreview?: string | null;
  internetMessageHeaders?: Array<{
    name?: string | null;
    value?: string | null;
  }> | null;
  isDraft?: boolean | null;
};

export type NormalizedInboundMessage = {
  externalId: string;
  internetMessageId: string | null;
  conversationId: string | null;
  fromAddress: string;
  fromName: string | null;
  /** To addresses observed on the inbound mail (lowercased, deduped). */
  toAddresses: string[];
  /** Cc addresses observed on the inbound mail (lowercased, deduped). */
  ccAddresses: string[];
  subject: string;
  body: string;
  receivedAt: Date | null;
  inReplyTo: string | null;
  references: string[];
};

export type SkipReason =
  "draft" | "no_sender" | "own_message" | "auto_reply" | "no_id";

export type NormalizeResult =
  | { ok: true; message: NormalizedInboundMessage }
  | { ok: false; reason: SkipReason };

const DEFAULT_GRAPH = "https://graph.microsoft.com/v1.0";
const DEFAULT_LOGIN = "https://login.microsoftonline.com";
const GRAPH_SCOPE = "https://graph.microsoft.com/.default";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export function graphConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): GraphConfig | null {
  const tenantId = env.GRAPH_TENANT_ID?.trim();
  const clientId = env.GRAPH_CLIENT_ID?.trim();
  const clientSecret = env.GRAPH_CLIENT_SECRET?.trim();
  const mailbox = env.GRAPH_MAILBOX?.trim();
  if (!tenantId || !clientId || !clientSecret || !mailbox) return null;
  return { tenantId, clientId, clientSecret, mailbox };
}

/**
 * Build a Graph config from a stored connection. Per-connection values win over
 * deployment env vars, so a workspace can bring its own app registration while
 * a single-tenant deployment can configure everything through env.
 */
export function resolveGraphConfig(
  connection: {
    address: string;
    config: Record<string, unknown>;
    secret?: string | null;
  },
  env: Record<string, string | undefined> = process.env,
): GraphConfig | null {
  const envConfig = graphConfigFromEnv(env);
  const tenantId =
    typeof connection.config.tenantId === "string" &&
    connection.config.tenantId.trim()
      ? connection.config.tenantId.trim()
      : envConfig?.tenantId;
  const clientId =
    typeof connection.config.clientId === "string" &&
    connection.config.clientId.trim()
      ? connection.config.clientId.trim()
      : envConfig?.clientId;
  const clientSecret = connection.secret?.trim() || envConfig?.clientSecret;
  const mailbox = connection.address?.trim() || envConfig?.mailbox;
  if (!tenantId || !clientId || !clientSecret || !mailbox) return null;
  return { tenantId, clientId, clientSecret, mailbox };
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const hex = entity[1]?.toLowerCase() === "x";
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/** Convert a Graph HTML body to readable plain text (no external dependency). */
export function htmlToText(html: string): string {
  if (!html) return "";
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function headerValue(
  headers:
    Array<{ name?: string | null; value?: string | null }> | null | undefined,
  name: string,
): string | null {
  if (!headers?.length) return null;
  const wanted = name.toLowerCase();
  const found = headers.find((h) => (h.name ?? "").toLowerCase() === wanted);
  return found?.value?.trim() || null;
}

/** Normalise a Message-ID: strip angle brackets and surrounding whitespace. */
export function normalizeMessageId(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const trimmed = value.trim().replace(/^<+/, "").replace(/>+$/, "").trim();
  return trimmed || null;
}

const ADDRESS_IN_TEXT_RE = /[^\s<>(),;]+@[^\s<>(),;]+\.[^\s<>(),;]+/g;

/**
 * Pull every email address out of a comma/semicolon-separated address list
 * such as `Ada <ada@x.ng>, support@y.ng`. Lowercased and deduped, order kept.
 */
export function parseAddressList(
  value: string | null | undefined,
): string[] {
  if (!value) return [];
  const matches = value.match(ADDRESS_IN_TEXT_RE) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of matches) {
    const email = match.toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/** Flatten Graph recipient collections (toRecipients / ccRecipients). */
export function recipientAddresses(
  recipients: GraphRecipient[] | null | undefined,
): string[] {
  if (!Array.isArray(recipients)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const recipient of recipients) {
    const address = recipient?.emailAddress?.address?.trim().toLowerCase();
    if (!address || seen.has(address)) continue;
    seen.add(address);
    out.push(address);
  }
  return out;
}

function isAutoReply(
  headers:
    Array<{ name?: string | null; value?: string | null }> | null | undefined,
  from: string,
): boolean {
  const autoSubmitted = headerValue(headers, "auto-submitted");
  if (autoSubmitted && autoSubmitted.toLowerCase() !== "no") return true;
  if (headerValue(headers, "x-auto-response-suppress")) return true;
  if (
    headerValue(headers, "x-autoreply") ||
    headerValue(headers, "x-autorespond")
  )
    return true;
  const local = from.split("@")[0]?.toLowerCase();
  return (
    local === "postmaster" ||
    local === "mailer-daemon" ||
    local === "mail-daemon"
  );
}

/**
 * Turn a Graph message into the fields the ticket pipeline needs, or explain
 * why it must be skipped. Pure: no network, no DB.
 */
export function normalizeGraphMessage(
  message: GraphMessage,
  ownAddresses: string[] = [],
): NormalizeResult {
  if (!message?.id) return { ok: false, reason: "no_id" };
  if (message.isDraft) return { ok: false, reason: "draft" };
  const fromAddress = (message.from?.emailAddress?.address ?? "")
    .trim()
    .toLowerCase();
  if (!fromAddress) return { ok: false, reason: "no_sender" };
  const own = new Set(
    ownAddresses.map((a) => a.trim().toLowerCase()).filter(Boolean),
  );
  if (own.has(fromAddress)) return { ok: false, reason: "own_message" };
  if (isAutoReply(message.internetMessageHeaders, fromAddress))
    return { ok: false, reason: "auto_reply" };

  const rawBody =
    message.body?.contentType?.toLowerCase() === "html"
      ? htmlToText(message.body?.content ?? "")
      : (message.body?.content ?? "").trim();
  const body = rawBody || message.bodyPreview?.trim() || "(empty message)";

  const references = (
    headerValue(message.internetMessageHeaders, "references") ?? ""
  )
    .split(/\s+/)
    .map((v) => normalizeMessageId(v))
    .filter((v): v is string => Boolean(v));

  // To/Cc: prefer structured Graph recipients, fall back to raw To/Cc headers
  // (Gmail, Zoho, IMAP and webhook payloads all carry them as headers).
  const toAddresses = recipientAddresses(message.toRecipients);
  const ccAddresses = recipientAddresses(message.ccRecipients);
  if (!toAddresses.length) {
    const fromHeader = parseAddressList(
      headerValue(message.internetMessageHeaders, "to"),
    ).filter((a) => a !== fromAddress);
    toAddresses.push(...fromHeader);
  }
  if (!ccAddresses.length) {
    ccAddresses.push(
      ...parseAddressList(
        headerValue(message.internetMessageHeaders, "cc"),
      ).filter((a) => a !== fromAddress),
    );
  }

  return {
    ok: true,
    message: {
      externalId: message.id,
      internetMessageId: normalizeMessageId(message.internetMessageId),
      conversationId: message.conversationId?.trim() || null,
      fromAddress,
      fromName: message.from?.emailAddress?.name?.trim() || null,
      toAddresses,
      ccAddresses,
      subject: message.subject?.trim() || "(no subject)",
      body,
      receivedAt: message.receivedDateTime
        ? new Date(message.receivedDateTime)
        : null,
      inReplyTo: normalizeMessageId(
        headerValue(message.internetMessageHeaders, "in-reply-to"),
      ),
      references,
    },
  };
}

/** First Message-ID a reply should thread onto: In-Reply-To, then References. */
export function threadParentId(
  message: NormalizedInboundMessage,
): string | null {
  return (
    message.inReplyTo ??
    message.references[message.references.length - 1] ??
    null
  );
}

/**
 * Every Message-ID a reply may thread onto, most specific first: In-Reply-To,
 * then References from newest to oldest. Used when an intermediate reply was
 * not recorded (for example an outbound message from another provider), so a
 * reply that only cites the original message in References still threads.
 */
export function threadCandidateIds(
  message: NormalizedInboundMessage,
): string[] {
  const ids = [message.inReplyTo, ...[...message.references].reverse()].filter(
    (v): v is string => Boolean(v),
  );
  return [...new Set(ids)];
}

// ---------------------------------------------------------------------------
// Token handling
// ---------------------------------------------------------------------------

type CachedToken = { token: string; expiresAt: number };
const tokenCache = new Map<string, CachedToken>();

export function clearGraphTokenCache(): void {
  tokenCache.clear();
}

function tokenCacheKey(config: GraphConfig): string {
  return `${config.tenantId}|${config.clientId}|${config.mailbox}`;
}

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export async function getGraphAccessToken(
  config: GraphConfig,
  fetchImpl: FetchLike = fetch,
  now: () => number = Date.now,
): Promise<string> {
  const key = tokenCacheKey(config);
  const cached = tokenCache.get(key);
  const current = now();
  // Refresh a minute before expiry to avoid edge-of-window failures.
  if (cached && cached.expiresAt - 60_000 > current) return cached.token;

  const loginBase = (config.loginBaseUrl ?? DEFAULT_LOGIN).replace(/\/+$/, "");
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    scope: GRAPH_SCOPE,
  });
  const res = await fetchImpl(
    `${loginBase}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Graph token request failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
    );
  }
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token)
    throw new Error("Graph token response did not include an access token");
  const ttlSeconds = Number.isFinite(json.expires_in)
    ? Number(json.expires_in)
    : 3600;
  tokenCache.set(key, {
    token: json.access_token,
    expiresAt: current + ttlSeconds * 1000,
  });
  return json.access_token;
}

async function graphFetch(
  config: GraphConfig,
  pathOrUrl: string,
  init: RequestInit = {},
  fetchImpl: FetchLike = fetch,
): Promise<Response> {
  const base = (config.baseUrl ?? DEFAULT_GRAPH).replace(/\/+$/, "");
  const url = pathOrUrl.startsWith("http")
    ? pathOrUrl
    : `${base}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
  const doFetch = async (token: string) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    if (init.body && !headers.has("content-type"))
      headers.set("content-type", "application/json");
    return fetchImpl(url, { ...init, headers });
  };
  let res = await doFetch(await getGraphAccessToken(config, fetchImpl));
  if (res.status === 401) {
    // Token may have been revoked or the cache is stale: refresh once.
    clearGraphTokenCache();
    res = await doFetch(await getGraphAccessToken(config, fetchImpl));
  }
  return res;
}

// ---------------------------------------------------------------------------
// Send mail
// ---------------------------------------------------------------------------

export type SendGraphMailInput = {
  to: string;
  /** Carbon-copy addresses (Reply All). */
  cc?: string[];
  subject: string;
  body: string;
  /** Optional pre-rendered HTML body; defaults to escaped plain text. */
  html?: string;
  replyTo?: string;
  /** Message-ID to thread this reply onto (no angle brackets needed). */
  inReplyTo?: string | null;
  references?: string[];
  /** Generated when absent so the message can be recorded for threading. */
  messageId?: string;
};

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"]/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string,
  );
}

function bodyToHtml(text: string): string {
  return `<div style="font-family:\"Geist\",ui-sans-serif,system-ui,-apple-system,\"Segoe UI\",Arial,sans-serif;font-size:14px;line-height:1.6;color:#1C1230">${text
    .split("\n")
    .map(
      (line) =>
        `<p style="margin:0 0 10px">${escapeHtml(line) || "&nbsp;"}</p>`,
    )
    .join(
      "",
    )}<hr style="border:none;border-top:1px solid #E3DFEC;margin:18px 0"/><p style="color:#635B76;font-size:12px">Sent via DeskNaija</p></div>`;
}

function angle(value: string): string {
  const normalized = normalizeMessageId(value) ?? value;
  return normalized.startsWith("<") ? normalized : `<${normalized}>`;
}

async function readJsonObject(
  res: Response,
): Promise<Record<string, any>> {
  try {
    const data = await res.json();
    return data && typeof data === "object" ? (data as Record<string, any>) : {};
  } catch {
    return {};
  }
}

/**
 * Send a message through Graph.
 *
 * Exchange rejects custom `Message-ID`, `In-Reply-To` and `References`
 * headers on sendMail ("InvalidInternetMessageHeader") because only `x-`
 * headers are allowed through internetMessageHeaders. Instead we create a
 * draft (or reply draft when threading onto a known parent), let Exchange
 * assign the real RFC Message-ID, and then send that draft. The returned
 * messageId is the actual internetMessageId so inbound replies thread back.
 */
export async function sendGraphMail(
  config: GraphConfig,
  input: SendGraphMailInput,
  fetchImpl: FetchLike = fetch,
): Promise<{ messageId: string }> {
  const fallbackId =
    normalizeMessageId(input.messageId) ??
    `${globalThis.crypto.randomUUID()}@desknaija.local`;
  const mailboxPath = `/users/${encodeURIComponent(config.mailbox)}`;
  const messageBody = {
    subject: input.subject,
    body: {
      contentType: "HTML",
      content: input.html ?? bodyToHtml(input.body),
    },
    toRecipients: [{ emailAddress: { address: input.to } }],
    ...(input.cc?.length
      ? {
          ccRecipients: input.cc.map((address) => ({
            emailAddress: { address },
          })),
        }
      : {}),
    ...(input.replyTo
      ? { replyTo: [{ emailAddress: { address: input.replyTo } }] }
      : {}),
  };

  // Preferred: create a reply draft on the parent message so Exchange sets
  // In-Reply-To/References and conversationId correctly.
  if (input.inReplyTo) {
    let draftId: string | null = null;
    let draftMessageId: string | null = null;
    try {
      const escaped = input.inReplyTo.replace(/'/g, "''");
      const filter = encodeURIComponent(`internetMessageId eq '${escaped}'`);
      const findRes = await graphFetch(
        config,
        `${mailboxPath}/messages?$filter=${filter}&$select=id&$top=1`,
        {},
        fetchImpl,
      );
      if (findRes.ok) {
        const found = await readJsonObject(findRes);
        const parentId = Array.isArray(found.value)
          ? (found.value[0]?.id as string | undefined)
          : undefined;
        if (parentId) {
          const draftRes = await graphFetch(
            config,
            `${mailboxPath}/messages/${encodeURIComponent(parentId)}/createReply`,
            { method: "POST" },
            fetchImpl,
          );
          if (draftRes.ok) {
            const draft = await readJsonObject(draftRes);
            const id = typeof draft.id === "string" ? draft.id : null;
            if (id) {
              const patchRes = await graphFetch(
                config,
                `${mailboxPath}/messages/${encodeURIComponent(id)}`,
                { method: "PATCH", body: JSON.stringify(messageBody) },
                fetchImpl,
              );
              if (patchRes.ok) {
                draftId = id;
                draftMessageId =
                  normalizeMessageId(draft.internetMessageId as string) ?? null;
              }
            }
          }
        }
      }
    } catch {
      draftId = null;
    }
    if (draftId) {
      const sendRes = await graphFetch(
        config,
        `${mailboxPath}/messages/${encodeURIComponent(draftId)}/send`,
        { method: "POST" },
        fetchImpl,
      );
      if (!sendRes.ok) {
        const detail = await sendRes.text().catch(() => "");
        throw new Error(
          `Graph sendMail failed (${sendRes.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
        );
      }
      return { messageId: draftMessageId ?? fallbackId };
    }
  }

  // Plain new message: create a draft so Exchange assigns the real Message-ID.
  const createRes = await graphFetch(
    config,
    `${mailboxPath}/messages`,
    { method: "POST", body: JSON.stringify(messageBody) },
    fetchImpl,
  );
  if (createRes.ok) {
    const draft = await readJsonObject(createRes);
    const draftId = typeof draft.id === "string" ? draft.id : null;
    if (draftId) {
      const sendRes = await graphFetch(
        config,
        `${mailboxPath}/messages/${encodeURIComponent(draftId)}/send`,
        { method: "POST" },
        fetchImpl,
      );
      if (!sendRes.ok) {
        const detail = await sendRes.text().catch(() => "");
        throw new Error(
          `Graph sendMail failed (${sendRes.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
        );
      }
      const actual =
        normalizeMessageId(draft.internetMessageId as string) ?? fallbackId;
      return { messageId: actual };
    }
  }

  // Fallback for app registrations without draft permissions: sendMail with
  // no custom headers (Exchange would reject non x- headers).
  const res = await graphFetch(
    config,
    `${mailboxPath}/sendMail`,
    {
      method: "POST",
      body: JSON.stringify({ message: messageBody, saveToSentItems: true }),
    },
    fetchImpl,
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Graph sendMail failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
    );
  }
  return { messageId: fallbackId };
}

// ---------------------------------------------------------------------------
// Delta sync
// ---------------------------------------------------------------------------

const DELTA_SELECT = [
  "id",
  "internetMessageId",
  "conversationId",
  "subject",
  "from",
  "toRecipients",
  "ccRecipients",
  "receivedDateTime",
  "body",
  "bodyPreview",
  "internetMessageHeaders",
  "isDraft",
].join(",");

export function graphDeltaPath(mailbox: string): string {
  return `/users/${encodeURIComponent(mailbox)}/mailFolders('inbox')/messages/delta?$select=${encodeURIComponent(DELTA_SELECT)}&$top=50`;
}

/**
 * Read the inbox delta. Follows @odata.nextLink (bounded) and returns the
 * @odata.deltaLink to persist for the next run.
 */
export async function listGraphDelta(
  config: GraphConfig,
  deltaLink: string | null | undefined,
  fetchImpl: FetchLike = fetch,
  maxPages = 10,
): Promise<{
  messages: GraphMessage[];
  deltaLink: string | null;
  pages: number;
}> {
  let url: string | null = deltaLink || graphDeltaPath(config.mailbox);
  const messages: GraphMessage[] = [];
  let pages = 0;
  let nextDeltaLink: string | null = null;

  while (url && pages < maxPages) {
    const res = await graphFetch(
      config,
      url,
      { method: "GET", headers: { prefer: "odata.maxpagesize=50" } },
      fetchImpl,
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Graph delta query failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      );
    }
    const json = (await res.json()) as {
      value?: GraphMessage[];
      "@odata.nextLink"?: string;
      "@odata.deltaLink"?: string;
    };
    pages += 1;
    if (Array.isArray(json.value)) messages.push(...json.value);
    nextDeltaLink = json["@odata.deltaLink"] ?? nextDeltaLink;
    url = json["@odata.nextLink"] ?? null;
  }

  return { messages, deltaLink: nextDeltaLink, pages };
}

// ---------------------------------------------------------------------------
// Change subscriptions
// ---------------------------------------------------------------------------

export type GraphSubscription = {
  id: string;
  expirationDateTime: string;
  clientState?: string | null;
};

export async function createGraphSubscription(
  config: GraphConfig,
  input: { notificationUrl: string; clientState: string; minutes?: number },
  fetchImpl: FetchLike = fetch,
): Promise<GraphSubscription> {
  const minutes = Math.min(Math.max(input.minutes ?? 60, 5), 4230);
  const payload = {
    changeType: "created",
    notificationUrl: input.notificationUrl,
    lifecycleNotificationUrl: input.notificationUrl,
    resource: `/users/${encodeURIComponent(config.mailbox)}/mailFolders('inbox')/messages`,
    expirationDateTime: new Date(Date.now() + minutes * 60_000).toISOString(),
    clientState: input.clientState,
  };
  const res = await graphFetch(
    config,
    "/subscriptions",
    { method: "POST", body: JSON.stringify(payload) },
    fetchImpl,
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Graph subscription failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
    );
  }
  return (await res.json()) as GraphSubscription;
}

export async function renewGraphSubscription(
  config: GraphConfig,
  subscriptionId: string,
  minutes = 60,
  fetchImpl: FetchLike = fetch,
): Promise<GraphSubscription> {
  const res = await graphFetch(
    config,
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        expirationDateTime: new Date(
          Date.now() + minutes * 60_000,
        ).toISOString(),
      }),
    },
    fetchImpl,
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Graph subscription renewal failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
    );
  }
  return (await res.json()) as GraphSubscription;
}

export async function deleteGraphSubscription(
  config: GraphConfig,
  subscriptionId: string,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const res = await graphFetch(
    config,
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: "DELETE" },
    fetchImpl,
  );
  if (!res.ok && res.status !== 404) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Graph subscription deletion failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
    );
  }
}
