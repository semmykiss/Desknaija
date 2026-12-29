/**
 * Multi-provider support mailbox OAuth + REST clients.
 *
 * Providers:
 *  - Microsoft 365 / Outlook.com (delegated Microsoft Graph: Mail.ReadWrite, Mail.Send)
 *  - Google Workspace / Gmail (Gmail API: gmail.modify, gmail.send)
 *  - Zoho Mail (Zoho Mail API: ZohoMail.messages.ALL, folders.READ, accounts.READ)
 *
 * All functions are dependency-free (global fetch) and accept an injectable
 * `fetchImpl` so tests never call a real provider. Tokens are handled by the
 * caller and stored AES-256-GCM encrypted in channel_connections.secret.
 */
import { createHash, randomBytes } from "node:crypto";
import { buildSmtpMessage } from "@/lib/email-smtp";
import { htmlToText, normalizeMessageId, parseAddressList, type FetchLike, type GraphMessage } from "./graph";
import {
  decodeHeader,
  parseMailbox,
  type RawMailHeader,
} from "./email-mime";

export type EmailProviderAppKey = "microsoft" | "google" | "zoho";
export const EMAIL_PROVIDER_APP_KEYS: EmailProviderAppKey[] = [
  "microsoft",
  "google",
  "zoho",
];

export type EmailOAuthProvider =
  | "microsoft"
  | "google"
  | "google_workspace"
  | "zoho";
export const EMAIL_OAUTH_PROVIDERS: EmailOAuthProvider[] = [
  "microsoft",
  "google",
  "google_workspace",
  "zoho",
];

export function isEmailOAuthProvider(value: unknown): value is EmailOAuthProvider {
  return (
    typeof value === "string" &&
    (EMAIL_OAUTH_PROVIDERS as string[]).includes(value)
  );
}

export function isEmailProviderAppKey(value: unknown): value is EmailProviderAppKey {
  return (
    typeof value === "string" &&
    (EMAIL_PROVIDER_APP_KEYS as string[]).includes(value)
  );
}

export function appKeyForEmailProvider(
  provider: EmailOAuthProvider,
): EmailProviderAppKey {
  if (provider === "google_workspace") return "google";
  return provider;
}

export function emailProviderLabel(provider: EmailOAuthProvider): string {
  switch (provider) {
    case "microsoft":
      return "Microsoft 365 / Outlook";
    case "google":
      return "Google (Gmail)";
    case "google_workspace":
      return "Google Workspace";
    case "zoho":
      return "Zoho Mail";
  }
}

export type EmailOAuthConfig = {
  appKey: EmailProviderAppKey;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Microsoft directory id / "common". */
  tenant: string;
  /** Microsoft: login base incl. /{tenant}/oauth2/v2.0; Google: accounts host; Zoho: accounts server. */
  accountsBaseUrl: string;
  tokenUrl: string;
  /** Microsoft Graph base, Gmail API base or Zoho Mail base. */
  apiBaseUrl: string;
};

function envValue(
  env: Record<string, string | undefined>,
  key: string,
): string {
  const raw = env[key];
  return typeof raw === "string" ? raw.trim() : "";
}

/** Shared browser callback URL; the state row identifies the tenant/admin/provider. */
export function emailOAuthRedirectUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = envValue(env, "EMAIL_OAUTH_REDIRECT_URL");
  if (explicit) return explicit;
  const base = (
    envValue(env, "NEXTAUTH_URL") || "http://localhost:3000"
  ).replace(/\/+$/, "");
  return `${base}/api/manage/channels/email/oauth/callback`;
}

/** Deployment env fallback config for an email provider app. */
export function getEmailOAuthBaseConfig(
  appKey: EmailProviderAppKey,
  env: Record<string, string | undefined> = process.env,
): EmailOAuthConfig {
  const redirectUri = emailOAuthRedirectUrl(env);
  if (appKey === "microsoft") {
    const tenant = envValue(env, "MICROSOFT_TENANT_ID") || "common";
    const loginBase = (
      envValue(env, "MICROSOFT_LOGIN_BASE_URL") ||
      "https://login.microsoftonline.com"
    ).replace(/\/+$/, "");
    const oauthBase = `${loginBase}/${encodeURIComponent(tenant)}/oauth2/v2.0`;
    return {
      appKey,
      clientId: envValue(env, "MICROSOFT_CLIENT_ID"),
      clientSecret: envValue(env, "MICROSOFT_CLIENT_SECRET"),
      redirectUri,
      tenant,
      accountsBaseUrl: oauthBase,
      tokenUrl: `${oauthBase}/token`,
      apiBaseUrl: (
        envValue(env, "MICROSOFT_GRAPH_BASE_URL") ||
        "https://graph.microsoft.com/v1.0"
      ).replace(/\/+$/, ""),
    };
  }
  if (appKey === "google") {
    return {
      appKey,
      clientId: envValue(env, "GOOGLE_CLIENT_ID"),
      clientSecret: envValue(env, "GOOGLE_CLIENT_SECRET"),
      redirectUri,
      tenant: "",
      accountsBaseUrl: (
        envValue(env, "GOOGLE_ACCOUNTS_BASE_URL") ||
        "https://accounts.google.com"
      ).replace(/\/+$/, ""),
      tokenUrl:
        envValue(env, "GOOGLE_TOKEN_URL") ||
        "https://oauth2.googleapis.com/token",
      apiBaseUrl: (
        envValue(env, "GMAIL_API_BASE_URL") || "https://gmail.googleapis.com"
      ).replace(/\/+$/, ""),
    };
  }
  const accountsBaseUrl = (
    envValue(env, "ZOHO_ACCOUNTS_BASE") || "https://accounts.zoho.com"
  ).replace(/\/+$/, "");
  return {
    appKey: "zoho",
    clientId: envValue(env, "ZOHO_CLIENT_ID"),
    clientSecret: envValue(env, "ZOHO_CLIENT_SECRET"),
    redirectUri,
    tenant: "",
    accountsBaseUrl,
    tokenUrl: `${accountsBaseUrl}/oauth/v2/token`,
    apiBaseUrl: (
      envValue(env, "ZOHO_MAIL_BASE") || "https://mail.zoho.com"
    ).replace(/\/+$/, ""),
  };
}

export function emailOAuthConfigured(config: EmailOAuthConfig): boolean {
  return Boolean(config.clientId && config.clientSecret);
}

/** OAuth scopes requested for each provider flow. */
export function emailOAuthScopes(
  provider: EmailOAuthProvider,
  env: Record<string, string | undefined> = process.env,
): string[] {
  switch (provider) {
    case "microsoft":
      return ["offline_access", "Mail.ReadWrite", "Mail.Send", "User.Read"];
    case "google":
    case "google_workspace":
      return [
        "openid",
        "email",
        "profile",
        "https://www.googleapis.com/auth/gmail.modify",
        "https://www.googleapis.com/auth/gmail.send",
      ];
    case "zoho": {
      const custom = envValue(env, "ZOHO_OAUTH_SCOPES");
      return (custom ||
        "ZohoMail.messages.ALL,ZohoMail.folders.READ,ZohoMail.accounts.READ")
        .split(/[,\s]+/)
        .filter(Boolean);
    }
  }
}

export function createEmailPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function buildEmailAuthorizationUrl(input: {
  provider: EmailOAuthProvider;
  config: EmailOAuthConfig;
  state: string;
  codeChallenge: string;
  env?: Record<string, string | undefined>;
}): string {
  const { provider, config, state, codeChallenge } = input;
  const env = input.env ?? process.env;
  const scopes = emailOAuthScopes(provider, env);
  if (provider === "microsoft") {
    const url = new URL(`${config.accountsBaseUrl}/authorize`);
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", config.redirectUri);
    url.searchParams.set("response_mode", "query");
    url.searchParams.set("scope", scopes.join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("prompt", "select_account");
    return url.toString();
  }
  if (provider === "google" || provider === "google_workspace") {
    const url = new URL(`${config.accountsBaseUrl}/o/oauth2/v2/auth`);
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", config.redirectUri);
    url.searchParams.set("scope", scopes.join(" "));
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent select_account");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    return url.toString();
  }
  const url = new URL(`${config.accountsBaseUrl}/oauth/v2/auth`);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", scopes.join(","));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

// ---------------------------------------------------------------------------
// Token grants
// ---------------------------------------------------------------------------

export type EmailTokenGrant = {
  accessToken: string;
  refreshToken: string | null;
  /** ISO timestamp; null when the provider did not return expires_in. */
  expiresAt: string | null;
  scope: string | null;
  tokenType: string | null;
};

export function parseEmailTokenGrant(raw: string | null | undefined): EmailTokenGrant | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const accessToken =
      typeof parsed.accessToken === "string"
        ? parsed.accessToken
        : typeof parsed.access_token === "string"
          ? parsed.access_token
          : "";
    if (!accessToken) return null;
    return {
      accessToken,
      refreshToken:
        typeof parsed.refreshToken === "string"
          ? parsed.refreshToken
          : typeof parsed.refresh_token === "string"
            ? parsed.refresh_token
            : null,
      expiresAt:
        typeof parsed.expiresAt === "string" ? parsed.expiresAt : null,
      scope: typeof parsed.scope === "string" ? parsed.scope : null,
      tokenType:
        typeof parsed.tokenType === "string"
          ? parsed.tokenType
          : typeof parsed.token_type === "string"
            ? parsed.token_type
            : null,
    };
  } catch {
    return null;
  }
}

export function serializeEmailTokenGrant(grant: EmailTokenGrant): string {
  return JSON.stringify({
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    expiresAt: grant.expiresAt,
    scope: grant.scope,
    tokenType: grant.tokenType,
  });
}

type TokenJson = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number | string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
  errorMessage?: string;
};

function tokenGrantFromJson(json: TokenJson, fallbackRefresh: string | null): EmailTokenGrant {
  if (json.error || !json.access_token) {
    const message =
      json.error_description || json.errorMessage || json.error || "No access token returned";
    throw new Error(message);
  }
  const expiresIn = Number(json.expires_in);
  const expiresAt = Number.isFinite(expiresIn)
    ? new Date(Date.now() + expiresIn * 1000).toISOString()
    : null;
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || fallbackRefresh,
    expiresAt,
    scope: json.scope ?? null,
    tokenType: json.token_type ?? null,
  };
}

async function postTokenRequest(
  provider: EmailOAuthProvider,
  config: EmailOAuthConfig,
  params: Record<string, string>,
  fetchImpl: FetchLike,
  fallbackRefresh: string | null = null,
): Promise<EmailTokenGrant> {
  const res = await fetchImpl(config.tokenUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: new URLSearchParams(params),
  });
  const json = (await res.json().catch(() => ({}))) as TokenJson;
  if (!res.ok) {
    const message =
      json.error_description || json.errorMessage || json.error || `HTTP ${res.status}`;
    throw new Error(`${emailProviderLabel(provider)} token exchange failed: ${message}`);
  }
  return tokenGrantFromJson(json, fallbackRefresh);
}

export async function exchangeEmailAuthorizationCode(input: {
  provider: EmailOAuthProvider;
  config: EmailOAuthConfig;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  fetchImpl?: FetchLike;
}): Promise<EmailTokenGrant> {
  const { provider, config, code, redirectUri, codeVerifier } = input;
  const params: Record<string, string> = {
    grant_type: "authorization_code",
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  };
  return postTokenRequest(provider, config, params, input.fetchImpl ?? fetch);
}

export async function refreshEmailAccessToken(input: {
  provider: EmailOAuthProvider;
  config: EmailOAuthConfig;
  refreshToken: string;
  fetchImpl?: FetchLike;
}): Promise<EmailTokenGrant> {
  const { provider, config, refreshToken } = input;
  const params: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  };
  if (provider === "microsoft") {
    params.scope = emailOAuthScopes(provider).join(" ");
  }
  return postTokenRequest(
    provider,
    config,
    params,
    input.fetchImpl ?? fetch,
    refreshToken,
  );
}

// ---------------------------------------------------------------------------
// Account profile
// ---------------------------------------------------------------------------

export type EmailAccountProfile = {
  address: string;
  name: string | null;
  accountId: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function zohoHeaders(accessToken: string): Record<string, string> {
  return {
    authorization: `Zoho-oauthtoken ${accessToken}`,
    accept: "application/json",
  };
}

export async function fetchEmailProfile(input: {
  provider: EmailOAuthProvider;
  config: EmailOAuthConfig;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<EmailAccountProfile> {
  const { provider, config, accessToken } = input;
  const fetchImpl = input.fetchImpl ?? fetch;
  if (provider === "microsoft") {
    const res = await fetchImpl(
      `${config.apiBaseUrl}/me?$select=id,displayName,mail,userPrincipalName`,
      { headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" } },
    );
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(`Microsoft profile request failed (${res.status})`);
    }
    const address = (text(json.mail) || text(json.userPrincipalName)).toLowerCase();
    if (!address) throw new Error("Microsoft did not return a mailbox address");
    return {
      address,
      name: text(json.displayName) || null,
      accountId: text(json.id) || null,
    };
  }
  if (provider === "google" || provider === "google_workspace") {
    const res = await fetchImpl(
      `${config.apiBaseUrl}/gmail/v1/users/me/profile`,
      { headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" } },
    );
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(`Google profile request failed (${res.status})`);
    }
    const address = text(json.emailAddress).toLowerCase();
    if (!address) throw new Error("Google did not return a mailbox address");
    return { address, name: null, accountId: null };
  }
  const res = await fetchImpl(`${config.apiBaseUrl}/api/accounts`, {
    headers: zohoHeaders(accessToken),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(`Zoho Mail account request failed (${res.status})`);
  }
  const accounts = asArray(json.data).map(asRecord).filter((a): a is Record<string, unknown> => Boolean(a));
  const account =
    accounts.find((a) => text(a.emailAddress) || text(a.mailboxAddress)) ?? accounts[0];
  if (!account) throw new Error("Zoho Mail did not return an account");
  const address = (
    text(account.emailAddress) ||
    text(account.mailboxAddress) ||
    text(account.primaryEmailAddress)
  ).toLowerCase();
  if (!address) throw new Error("Zoho Mail did not return a mailbox address");
  return {
    address,
    name: text(account.displayName) || text(account.accountDisplayName) || null,
    accountId: text(account.accountId) || text(account.zuid) || null,
  };
}

// ---------------------------------------------------------------------------
// Inbound listing (normalised into GraphMessage so the ingest pipeline is shared)
// ---------------------------------------------------------------------------

export type ProviderInboxBatch = {
  messages: GraphMessage[];
  /** Cursor to persist (Microsoft deltaLink or ISO timestamp). */
  cursor: string | null;
};

function headerArrayToMap(
  headers: Array<{ name?: string | null; value?: string | null }> | undefined,
): RawMailHeader[] {
  return (headers ?? [])
    .filter((h) => typeof h?.name === "string" && typeof h?.value === "string")
    .map((h) => ({ name: h.name as string, value: h.value as string }));
}

function headersToGraph(
  headers: RawMailHeader[],
): Array<{ name: string; value: string }> {
  return headers.map((h) => ({ name: h.name, value: h.value }));
}

function collectGmailBodies(
  payload: Record<string, unknown> | null,
  out: { text: string[]; html: string[] },
  depth: number,
): void {
  if (!payload || depth > 8) return;
  const mime = text(payload.mimeType).toLowerCase();
  const body = asRecord(payload.body);
  if ((mime === "text/plain" || mime === "text/html") && typeof body?.data === "string") {
    const decoded = Buffer.from(body.data, "base64url").toString("utf8");
    if (mime === "text/plain") out.text.push(decoded);
    else out.html.push(decoded);
  }
  for (const part of asArray(payload.parts)) {
    collectGmailBodies(asRecord(part), out, depth + 1);
  }
}

function parseGmailMessage(id: string, json: Record<string, unknown>): GraphMessage {
  const payload = asRecord(json.payload);
  const rawHeaders = headerArrayToMap(
    asArray(payload?.headers).map(asRecord).filter((h): h is Record<string, unknown> => Boolean(h)) as Array<{ name?: string; value?: string }>,
  );
  const map = new Map(rawHeaders.map((h) => [h.name.toLowerCase(), h.value]));
  const bodies = { text: [] as string[], html: [] as string[] };
  collectGmailBodies(payload, bodies, 0);
  let bodyText = bodies.text.join("\n\n").trim();
  const html = bodies.html.join("\n");
  if (!bodyText && html) bodyText = htmlToText(html);
  if (!bodyText) bodyText = text(json.snippet);
  const fromRaw = map.get("from") ?? "";
  const mailbox = parseMailbox(fromRaw);
  const internalDate = text(json.internalDate);
  const labelIds = asArray(json.labelIds).map(text);
  const toRecipients = parseAddressList(decodeHeader(map.get("to"))).map(
    (address) => ({ emailAddress: { address } }),
  );
  const ccRecipients = parseAddressList(decodeHeader(map.get("cc"))).map(
    (address) => ({ emailAddress: { address } }),
  );
  return {
    id,
    internetMessageId: normalizeMessageId(map.get("message-id")),
    conversationId: text(json.threadId) || null,
    subject: decodeHeader(map.get("subject")) || "(no subject)",
    from: mailbox
      ? { emailAddress: { address: mailbox.address, name: mailbox.name } }
      : null,
    ...(toRecipients.length ? { toRecipients } : {}),
    ...(ccRecipients.length ? { ccRecipients } : {}),
    receivedDateTime: internalDate
      ? new Date(Number(internalDate)).toISOString()
      : null,
    body: { contentType: "text", content: bodyText || "(empty message)" },
    bodyPreview: (bodyText || text(json.snippet)).slice(0, 300),
    internetMessageHeaders: headersToGraph(rawHeaders),
    isDraft: labelIds.includes("DRAFT"),
  };
}

function parseZohoReceivedTime(value: unknown): Date | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Zoho returns epoch milliseconds.
    const ms = value > 1e12 ? value : value * 1000;
    return new Date(ms);
  }
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return new Date(n > 1e12 ? n : n * 1000);
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function androidOrHtmlToText(content: string): string {
  if (!content) return "";
  return /<[a-z][\s\S]*>/i.test(content) ? htmlToText(content) : content.trim();
}

async function zohoFindInboxFolder(
  config: EmailOAuthConfig,
  accessToken: string,
  accountId: string,
  fetchImpl: FetchLike,
): Promise<string> {
  const res = await fetchImpl(
    `${config.apiBaseUrl}/api/accounts/${encodeURIComponent(accountId)}/folders`,
    { headers: zohoHeaders(accessToken) },
  );
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(`Zoho folder list failed (${res.status})`);
  }
  const folders = asArray(json.data).map(asRecord).filter((f): f is Record<string, unknown> => Boolean(f));
  const inbox =
    folders.find((f) => text(f.folderName).toLowerCase() === "inbox") ??
    folders.find((f) => text(f.folderType).toLowerCase() === "inbox") ??
    folders[0];
  const folderId = text(inbox?.folderId);
  if (!folderId) throw new Error("Zoho Mail inbox folder was not found");
  return folderId;
}

async function listZohoMessages(
  config: EmailOAuthConfig,
  accessToken: string,
  accountId: string,
  cursor: string | null,
  fetchImpl: FetchLike,
): Promise<ProviderInboxBatch> {
  if (!accountId) throw new Error("Zoho Mail account id is missing; reconnect the mailbox");
  const folderId = await zohoFindInboxFolder(config, accessToken, accountId, fetchImpl);
  const sinceParsed = cursor ? new Date(cursor) : null;
  const since =
    sinceParsed && !Number.isNaN(sinceParsed.getTime())
      ? sinceParsed
      : new Date(Date.now() - 24 * 60 * 60_000);
  const listUrl =
    `${config.apiBaseUrl}/api/accounts/${encodeURIComponent(accountId)}` +
    `/folders/${encodeURIComponent(folderId)}/messages` +
    `?start=1&limit=30&sortBy=date&sortOrder=desc`;
  const listRes = await fetchImpl(listUrl, { headers: zohoHeaders(accessToken) });
  const listJson = (await listRes.json().catch(() => ({}))) as Record<string, unknown>;
  if (!listRes.ok) {
    throw new Error(`Zoho message list failed (${listRes.status})`);
  }
  const items = asArray(listJson.data)
    .map(asRecord)
    .filter((i): i is Record<string, unknown> => Boolean(i));

  const messages: GraphMessage[] = [];
  for (const item of items) {
    const messageId = text(item.messageId) || text(item.mailId);
    if (!messageId) continue;
    const received =
      parseZohoReceivedTime(item.receivedTime) ??
      parseZohoReceivedTime(item.sentTime) ??
      parseZohoReceivedTime(item.receivedDate);
    if (received && received.getTime() < since.getTime() - 60_000) continue;

    let content = "";
    let detail: Record<string, unknown> | null = null;
    try {
      const detailRes = await fetchImpl(
        `${config.apiBaseUrl}/api/accounts/${encodeURIComponent(accountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}`,
        { headers: zohoHeaders(accessToken) },
      );
      const detailJson = (await detailRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (detailRes.ok) detail = asRecord(detailJson.data);
    } catch {
      detail = null;
    }
    try {
      const contentRes = await fetchImpl(
        `${config.apiBaseUrl}/api/accounts/${encodeURIComponent(accountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}/content`,
        { headers: zohoHeaders(accessToken) },
      );
      const contentJson = (await contentRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (contentRes.ok) {
        const data = asRecord(contentJson.data);
        content = typeof contentJson.data === "string"
          ? contentJson.data
          : text(data?.content);
      }
    } catch {
      content = "";
    }

    const senderRaw =
      text(detail?.fromAddress) ||
      text(item.fromAddress) ||
      text(detail?.sender) ||
      text(item.sender);
    const mailbox = parseMailbox(senderRaw);
    const subject =
      decodeHeader(text(detail?.subject) || text(item.subject)) || "(no subject)";
    const rawHeaders: RawMailHeader[] = [];
    const detailHeaders = asArray(detail?.headers);
    for (const entry of detailHeaders) {
      const rec = asRecord(entry);
      const name = text(rec?.name) || text(rec?.header);
      const value = text(rec?.value) || text(rec?.content);
      if (name && value) rawHeaders.push({ name, value });
    }
    const inReplyTo =
      text(detail?.inReplyTo) || text(item.inReplyTo) || "";
    const references = text(detail?.references) || text(item.references) || "";
    if (inReplyTo) rawHeaders.push({ name: "In-Reply-To", value: inReplyTo });
    if (references) rawHeaders.push({ name: "References", value: references });
    const messageHeaderId =
      text(detail?.messageId) || text(item.messageIdHeader) || text(item.messageId);

    const bodyText = androidOrHtmlToText(content) || text(item.summary) || "(empty message)";
    // Best-effort To/Cc from Zoho metadata fields; the To/Cc headers (when
    // present) are picked up as a fallback during normalization.
    const zohoTo = parseAddressList(
      [text(detail?.toAddress), text(item.toAddress)].filter(Boolean).join(", "),
    );
    const zohoCc = parseAddressList(
      [text(detail?.ccAddress), text(item.ccAddress)].filter(Boolean).join(", "),
    );
    messages.push({
      id: messageId,
      internetMessageId: normalizeMessageId(messageHeaderId),
      conversationId: text(detail?.threadId) || text(item.threadId) || null,
      subject,
      from: mailbox
        ? { emailAddress: { address: mailbox.address, name: mailbox.name } }
        : null,
      ...(zohoTo.length
        ? { toRecipients: zohoTo.map((address) => ({ emailAddress: { address } })) }
        : {}),
      ...(zohoCc.length
        ? { ccRecipients: zohoCc.map((address) => ({ emailAddress: { address } })) }
        : {}),
      receivedDateTime: received ? received.toISOString() : null,
      body: { contentType: "text", content: bodyText },
      bodyPreview: bodyText.slice(0, 300),
      internetMessageHeaders: headersToGraph(rawHeaders),
      isDraft: false,
    });
  }
  return { messages, cursor: new Date().toISOString() };
}

const MICROSOFT_DELTA_SELECT = [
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

async function listMicrosoftMessages(
  config: EmailOAuthConfig,
  accessToken: string,
  cursor: string | null,
  fetchImpl: FetchLike,
): Promise<ProviderInboxBatch> {
  const initial =
    `${config.apiBaseUrl}/me/mailFolders('inbox')/messages/delta` +
    `?$select=${encodeURIComponent(MICROSOFT_DELTA_SELECT)}&$top=50`;
  let url: string | null =
    cursor && /^https?:\/\//i.test(cursor) ? cursor : initial;
  let usedInitial = url === initial;
  const messages: GraphMessage[] = [];
  let nextCursor: string | null = null;
  let pages = 0;

  while (url && pages < 8) {
    const res = await fetchImpl(url, {
      headers: {
        authorization: `Bearer ${accessToken}`,
        prefer: "odata.maxpagesize=50",
      },
    });
    if ((res.status === 410 || res.status === 400) && !usedInitial) {
      // The stored delta cursor expired or belongs to an old mailbox state.
      url = initial;
      usedInitial = true;
      continue;
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Microsoft mail delta failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      );
    }
    const json = (await res.json()) as Record<string, unknown>;
    const values = asArray(json.value) as GraphMessage[];
    messages.push(...values);
    const delta = text(json["@odata.deltaLink"]);
    if (delta) nextCursor = delta;
    const next = text(json["@odata.nextLink"]);
    url = next || null;
    pages += 1;
  }
  return { messages, cursor: nextCursor ?? cursor };
}

export async function listProviderInbox(input: {
  provider: EmailOAuthProvider;
  config: EmailOAuthConfig;
  accessToken: string;
  cursor: string | null;
  accountId: string | null;
  fetchImpl?: FetchLike;
}): Promise<ProviderInboxBatch> {
  const { provider, config, accessToken, cursor, accountId } = input;
  const fetchImpl = input.fetchImpl ?? fetch;
  if (provider === "microsoft") {
    return listMicrosoftMessages(config, accessToken, cursor, fetchImpl);
  }
  if (provider === "google" || provider === "google_workspace") {
    const sinceParsed = cursor ? new Date(cursor) : null;
    const since =
      sinceParsed && !Number.isNaN(sinceParsed.getTime())
        ? sinceParsed
        : new Date(Date.now() - 24 * 60 * 60_000);
    const query = `in:inbox after:${Math.floor((since.getTime() - 60_000) / 1000)}`;
    const listUrl =
      `${config.apiBaseUrl}/gmail/v1/users/me/messages` +
      `?q=${encodeURIComponent(query)}&maxResults=30`;
    const listRes = await fetchImpl(listUrl, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    });
    const listJson = (await listRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!listRes.ok) {
      throw new Error(`Gmail message list failed (${listRes.status})`);
    }
    const ids = asArray(listJson.messages)
      .map((m) => text(asRecord(m)?.id))
      .filter(Boolean);
    const messages: GraphMessage[] = [];
    for (const id of ids) {
      const msgRes = await fetchImpl(
        `${config.apiBaseUrl}/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`,
        { headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" } },
      );
      if (!msgRes.ok) continue;
      const msgJson = (await msgRes.json().catch(() => ({}))) as Record<string, unknown>;
      messages.push(parseGmailMessage(id, msgJson));
    }
    return { messages, cursor: new Date().toISOString() };
  }
  return listZohoMessages(config, accessToken, accountId ?? "", cursor, fetchImpl);
}

// ---------------------------------------------------------------------------
// Outbound sending
// ---------------------------------------------------------------------------

export type ProviderMailInput = {
  /** From header, e.g. `Support <support@example.com>`. */
  from: string;
  to: string;
  /** Carbon-copy addresses (Reply All). */
  cc?: string[];
  subject: string;
  /** Plain-text body. */
  text: string;
  /** Rendered HTML body; defaults to escaped text. */
  html?: string;
  replyTo?: string;
  inReplyTo?: string | null;
  references?: string[];
  messageId?: string;
};

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string,
  );
}

function htmlFromText(textBody: string): string {
  return `<div style="font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.6">${textBody
    .split("\n")
    .map((line) => `<p style="margin:0 0 10px">${escapeHtml(line) || "&nbsp;"}</p>`)
    .join("")}</div>`;
}

function angleId(value: string): string {
  const normalized = normalizeMessageId(value) ?? value;
  return `<${normalized}>`;
}

export async function sendProviderMail(input: {
  provider: EmailOAuthProvider;
  config: EmailOAuthConfig;
  accessToken: string;
  accountId: string | null;
  mailbox: string;
  mail: ProviderMailInput;
  fetchImpl?: FetchLike;
}): Promise<{ messageId: string }> {
  const { provider, config, accessToken, accountId, mailbox, mail } = input;
  const fetchImpl = input.fetchImpl ?? fetch;
  const domain = mailbox.split("@")[1] || "desknaija.local";
  const messageId =
    normalizeMessageId(mail.messageId) ??
    `${globalThis.crypto.randomUUID()}@${domain}`;
  const html = mail.html ?? htmlFromText(mail.text);

  if (provider === "microsoft") {
    // Exchange rejects custom Message-ID / In-Reply-To / References headers
    // on sendMail ("InvalidInternetMessageHeader": only x- headers are
    // allowed). Create a draft (or reply draft on the parent message) so
    // Exchange assigns the real Message-ID and threading headers, then send.
    const jsonHeaders = {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json",
    };
    const authHeaders = {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
    };
    const messageBody = {
      subject: mail.subject,
      body: { contentType: "HTML", content: html },
      toRecipients: [{ emailAddress: { address: mail.to } }],
      ...(mail.cc?.length
        ? {
            ccRecipients: mail.cc.map((address) => ({
              emailAddress: { address },
            })),
          }
        : {}),
      ...(mail.replyTo
        ? { replyTo: [{ emailAddress: { address: mail.replyTo } }] }
        : {}),
    };
    const readJson = async (res: Response): Promise<Record<string, any>> => {
      try {
        const data = await res.json();
        return data && typeof data === "object"
          ? (data as Record<string, any>)
          : {};
      } catch {
        return {};
      }
    };
    const sendDraft = async (draftId: string) => {
      const res = await fetchImpl(
        `${config.apiBaseUrl}/me/messages/${encodeURIComponent(draftId)}/send`,
        { method: "POST", headers: authHeaders },
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(
          `Microsoft send failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
        );
      }
    };

    // Preferred: native reply draft keeps In-Reply-To / References correct.
    if (mail.inReplyTo) {
      let draftId: string | null = null;
      let draftMessageId: string | null = null;
      try {
        const escaped = mail.inReplyTo.replace(/'/g, "''");
        const filter = encodeURIComponent(`internetMessageId eq '${escaped}'`);
        const findRes = await fetchImpl(
          `${config.apiBaseUrl}/me/messages?$filter=${filter}&$select=id&$top=1`,
          { headers: authHeaders },
        );
        if (findRes.ok) {
          const found = await readJson(findRes);
          const parentId = Array.isArray(found.value)
            ? (found.value[0]?.id as string | undefined)
            : undefined;
          if (parentId) {
            const draftRes = await fetchImpl(
              `${config.apiBaseUrl}/me/messages/${encodeURIComponent(parentId)}/createReply`,
              { method: "POST", headers: authHeaders },
            );
            if (draftRes.ok) {
              const draft = await readJson(draftRes);
              const id = typeof draft.id === "string" ? draft.id : null;
              if (id) {
                const patchRes = await fetchImpl(
                  `${config.apiBaseUrl}/me/messages/${encodeURIComponent(id)}`,
                  {
                    method: "PATCH",
                    headers: jsonHeaders,
                    body: JSON.stringify(messageBody),
                  },
                );
                if (patchRes.ok) {
                  draftId = id;
                  draftMessageId =
                    normalizeMessageId(draft.internetMessageId as string) ??
                    null;
                }
              }
            }
          }
        }
      } catch {
        draftId = null;
      }
      if (draftId) {
        await sendDraft(draftId);
        return { messageId: draftMessageId ?? messageId };
      }
    }

    // Plain draft: Exchange assigns the real Message-ID.
    const createRes = await fetchImpl(`${config.apiBaseUrl}/me/messages`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(messageBody),
    });
    if (createRes.ok) {
      const draft = await readJson(createRes);
      const draftId = typeof draft.id === "string" ? draft.id : null;
      if (draftId) {
        await sendDraft(draftId);
        const actual =
          normalizeMessageId(draft.internetMessageId as string) ?? messageId;
        return { messageId: actual };
      }
    }

    // Fallback for tokens without draft permissions: sendMail with no custom
    // headers (Exchange would reject non x- headers).
    const res = await fetchImpl(`${config.apiBaseUrl}/me/sendMail`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ message: messageBody, saveToSentItems: true }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Microsoft sendMail failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      );
    }
    return { messageId };
  }

  if (provider === "google" || provider === "google_workspace") {
    const built = buildSmtpMessage({
      from: mail.from,
      to: mail.to,
      cc: mail.cc,
      subject: mail.subject,
      text: mail.text,
      html,
      replyTo: mail.replyTo,
      messageId,
      inReplyTo: mail.inReplyTo ?? undefined,
      references: mail.references,
    });
    const raw = Buffer.from(built.raw, "utf8").toString("base64url");
    const res = await fetchImpl(
      `${config.apiBaseUrl}/gmail/v1/users/me/messages/send`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ raw }),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Gmail send failed (${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      );
    }
    return { messageId };
  }

  if (!accountId) {
    throw new Error("Zoho Mail account id is missing; reconnect the mailbox");
  }
  const fromAddress = parseMailbox(mail.from)?.address ?? mailbox;
  const payload = {
    fromAddress,
    toAddress: mail.to,
    subject: mail.subject,
    content: html,
    mailFormat: "html",
    encoding: "UTF-8",
    ...(mail.cc?.length ? { ccAddress: mail.cc.join(", ") } : {}),
    ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
    ...(mail.inReplyTo ? { inReplyTo: angleId(mail.inReplyTo) } : {}),
    ...(mail.references?.length
      ? { references: mail.references.map(angleId).join(" ") }
      : {}),
  };
  const res = await fetchImpl(
    `${config.apiBaseUrl}/api/accounts/${encodeURIComponent(accountId)}/messages`,
    {
      method: "POST",
      headers: {
        ...zohoHeaders(accessToken),
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const statusCode = Number(asRecord(json.status)?.code);
  if (!res.ok || (Number.isFinite(statusCode) && statusCode >= 400)) {
    const detail =
      text(json.error) ||
      text(asRecord(json.status)?.description) ||
      text(json.message) ||
      `HTTP ${res.status}`;
    throw new Error(`Zoho Mail send failed: ${detail}`);
  }
  return { messageId };
}
