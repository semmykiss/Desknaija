/**
 * Social channel OAuth engine (Facebook Pages, Instagram Business, X).
 *
 * Mirrors the Zoho Social connection model: the deployment owns one provider
 * app, each admin authorises it through OAuth, and the provider returns the
 * Pages / Instagram Business accounts / X profile the admin can add. Tokens
 * are normalised into a small grant shape that the service encrypts at rest.
 *
 * Pure network helpers: every function takes an injectable fetch so provider
 * exchanges and subscription calls are unit-testable without live accounts.
 */
import { createHash, randomBytes } from "node:crypto";
import type { SocialPlatform } from "./social";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type MetaOAuthConfig = {
  appId: string | null;
  appSecret: string | null;
  verifyToken: string | null;
  /**
   * Facebook Login for Business configuration id. When set, the login dialog
   * is opened with `config_id` (permissions come from the Meta dashboard
   * configuration) instead of passing a `scope` list.
   */
  loginConfigId: string | null;
  graphVersion: string;
  graphBaseUrl: string;
};

export type XOAuthConfig = {
  clientId: string | null;
  clientSecret: string | null;
  consumerSecret: string | null;
  webhookEnv: string | null;
  apiBaseUrl: string;
};

function envValue(
  env: Record<string, string | undefined>,
  name: string,
): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

export function getMetaOAuthConfig(
  env: Record<string, string | undefined> = process.env,
): MetaOAuthConfig {
  return {
    appId: envValue(env, "META_APP_ID"),
    appSecret: envValue(env, "META_APP_SECRET"),
    verifyToken:
      envValue(env, "META_VERIFY_TOKEN") ??
      envValue(env, "META_WEBHOOK_VERIFY_TOKEN"),
    loginConfigId:
      envValue(env, "META_LOGIN_CONFIG_ID") ??
      envValue(env, "META_FB_LOGIN_CONFIG_ID"),
    graphVersion: envValue(env, "META_GRAPH_VERSION") ?? "v27.0",
    graphBaseUrl: (
      envValue(env, "META_GRAPH_BASE_URL") ?? "https://graph.facebook.com"
    ).replace(/\/+$/, ""),
  };
}

export function getXOAuthConfig(
  env: Record<string, string | undefined> = process.env,
): XOAuthConfig {
  return {
    clientId: envValue(env, "X_CLIENT_ID"),
    clientSecret: envValue(env, "X_CLIENT_SECRET"),
    consumerSecret:
      envValue(env, "X_CONSUMER_SECRET") ?? envValue(env, "X_CLIENT_SECRET"),
    webhookEnv: envValue(env, "X_WEBHOOK_ENV"),
    apiBaseUrl: (
      envValue(env, "X_API_BASE_URL") ?? "https://api.twitter.com"
    ).replace(/\/+$/, ""),
  };
}

export function metaOAuthConfigured(config: MetaOAuthConfig): boolean {
  // Facebook app IDs are numeric. Reject mock/placeholder values here so the
  // admin sees an in-app configuration hint instead of Facebook's "Invalid
  // app ID" page.
  return Boolean(
    config.appId && /^\d+$/.test(config.appId) && config.appSecret,
  );
}

export function xOAuthConfigured(config: XOAuthConfig): boolean {
  return Boolean(config.clientId && config.clientSecret);
}

/** All providers share one callback URL; the signed state row identifies the platform. */
export function socialOAuthRedirectUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = envValue(env, "SOCIAL_OAUTH_REDIRECT_URL");
  if (explicit) return explicit;
  const base = (
    envValue(env, "NEXTAUTH_URL") ?? "http://localhost:3000"
  ).replace(/\/+$/, "");
  return `${base}/api/manage/channels/social/oauth/callback`;
}

/** Public app-level webhook URL; providers send all tenants' events here. */
export function socialWebhookUrl(
  platform: SocialPlatform,
  env: Record<string, string | undefined> = process.env,
): string {
  const endpoint = platform === "x" ? "x" : "meta";
  const override = envValue(env, "SOCIAL_WEBHOOK_URL");
  if (override) return `${override.replace(/\/+$/, "")}/${endpoint}`;
  const base = (
    envValue(env, "NEXTAUTH_URL") ?? "http://localhost:3000"
  ).replace(/\/+$/, "");
  return `${base}/api/inbound/social/${endpoint}`;
}

export type SocialTokenGrant = {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: string | null;
  tokenType?: string | null;
  scopes?: string[];
  accountId?: string | null;
  pageId?: string | null;
};

/** Serialise the grant before AES-256-GCM encryption at rest. */
export function serializeSocialTokenGrant(grant: SocialTokenGrant): string {
  return JSON.stringify(grant);
}

/** Decode a stored grant; returns null for malformed or legacy manual secrets. */
export function parseSocialTokenGrant(
  plain: string | null | undefined,
): SocialTokenGrant | null {
  const value = plain?.trim();
  if (!value || !value.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    const accessToken = str(parsed.accessToken);
    if (!accessToken) return null;
    return {
      accessToken,
      refreshToken: str(parsed.refreshToken),
      expiresAt: str(parsed.expiresAt),
      tokenType: str(parsed.tokenType),
      scopes: asArray(parsed.scopes).flatMap((item) =>
        typeof item === "string" ? [item] : [],
      ),
      accountId: str(parsed.accountId),
      pageId: str(parsed.pageId),
    };
  } catch {
    return null;
  }
}

export type SocialOAuthAccount = {
  key: string;
  type: SocialPlatform;
  accountId: string;
  name: string;
  username?: string | null;
  address: string;
  pageId?: string | null;
};

export type SocialOAuthExchange = {
  accounts: SocialOAuthAccount[];
  tokensByKey: Record<string, SocialTokenGrant>;
};

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256")
    .update(verifier, "ascii")
    .digest("base64url");
  return { verifier, challenge };
}

/**
 * Permissions requested when the Meta app is not driven by a Facebook Login
 * for Business configuration. Kept to what the Pages + Instagram messaging
 * connector actually uses: page discovery, Page metadata/webhook subscription,
 * Messenger DMs, linked Instagram Business account discovery, Instagram DMs
 * and comment/mention webhooks. `business_management` is intentionally omitted
 * because no Business Manager endpoints are called.
 */
export const META_OAUTH_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_metadata",
  "pages_messaging",
  "instagram_basic",
  "instagram_manage_messages",
  "instagram_manage_comments",
] as const;

export function buildMetaAuthorizationUrl(input: {
  config: MetaOAuthConfig;
  state: string;
  redirectUri: string;
}): string {
  const { config, state, redirectUri } = input;
  if (!metaOAuthConfigured(config))
    throw new Error("Meta OAuth is not configured");
  const url = new URL(
    `https://www.facebook.com/${config.graphVersion}/dialog/oauth`,
  );
  url.searchParams.set("client_id", config.appId!);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  if (config.loginConfigId) {
    // Facebook Login for Business apps reject bare scope lists; the saved
    // configuration defines the permissions and assets the dialog presents.
    url.searchParams.set("config_id", config.loginConfigId);
  } else {
    url.searchParams.set("scope", META_OAUTH_SCOPES.join(","));
  }
  return url.toString();
}

export function buildXAuthorizationUrl(input: {
  config: XOAuthConfig;
  state: string;
  redirectUri: string;
  codeChallenge: string;
}): string {
  const { config, state, redirectUri, codeChallenge } = input;
  if (!xOAuthConfigured(config)) throw new Error("X OAuth is not configured");
  const url = new URL("https://twitter.com/i/oauth2/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId!);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", "tweet.read users.read dm.read offline.access");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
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

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const data = await res.json().catch(() => null);
  return asRecord(data) ?? {};
}

function providerError(
  provider: string,
  data: Record<string, unknown>,
  status: number,
): Error {
  const nested = asRecord(data.error);
  const message =
    str(nested?.message) ??
    str(data.error_description) ??
    str(data.error) ??
    `HTTP ${status}`;
  return new Error(`${provider} OAuth failed: ${message}`);
}

async function getMetaAccounts(
  graph: string,
  userToken: string,
  fetchImpl: FetchLike,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let next: string | null =
    `${graph}/me/accounts?` +
    new URLSearchParams({
      fields:
        "id,name,access_token,instagram_business_account{id,username,name}",
      limit: "100",
      access_token: userToken,
    }).toString();

  for (let page = 0; next && page < 20; page += 1) {
    const res = await fetchImpl(next);
    const data = await readJson(res);
    if (!res.ok) throw providerError("Meta", data, res.status);
    for (const item of asArray(data.data)) {
      const record = asRecord(item);
      if (record) out.push(record);
    }
    const paging = asRecord(data.paging);
    const pagingNext = str(paging?.next);
    next = pagingNext && /^https?:\/\//i.test(pagingNext) ? pagingNext : null;
  }
  return out;
}

/**
 * Exchange a Meta authorization code for long-lived user + Page tokens and
 * enumerate every Facebook Page and linked Instagram Business account.
 */
export async function exchangeMetaAuthorizationCode(input: {
  config: MetaOAuthConfig;
  code: string;
  redirectUri: string;
  fetchImpl?: FetchLike;
}): Promise<SocialOAuthExchange> {
  const { config, code, redirectUri, fetchImpl = fetch } = input;
  if (!metaOAuthConfigured(config))
    throw new Error("Meta OAuth is not configured");
  const graph = `${config.graphBaseUrl}/${config.graphVersion}`;

  const tokenUrl =
    `${graph}/oauth/access_token?` +
    new URLSearchParams({
      client_id: config.appId!,
      client_secret: config.appSecret!,
      redirect_uri: redirectUri,
      code,
    }).toString();
  const tokenRes = await fetchImpl(tokenUrl);
  const tokenData = await readJson(tokenRes);
  if (!tokenRes.ok) throw providerError("Meta", tokenData, tokenRes.status);
  const shortLived = str(tokenData.access_token);
  if (!shortLived) throw new Error("Meta OAuth did not return an access token");

  let userToken = shortLived;
  try {
    const longUrl =
      `${graph}/oauth/access_token?` +
      new URLSearchParams({
        grant_type: "fb_exchange_token",
        client_id: config.appId!,
        client_secret: config.appSecret!,
        fb_exchange_token: shortLived,
      }).toString();
    const longRes = await fetchImpl(longUrl);
    const longData = await readJson(longRes);
    const longToken = str(longData.access_token);
    if (longRes.ok && longToken) userToken = longToken;
  } catch {
    // The short-lived token still lets the admin finish connecting; a later
    // reconnect refreshes it. Page tokens are what inbound subscriptions use.
  }

  const pages = await getMetaAccounts(graph, userToken, fetchImpl);
  const accounts: SocialOAuthAccount[] = [];
  const tokensByKey: Record<string, SocialTokenGrant> = {};

  for (const page of pages) {
    const pageId = str(page.id);
    if (!pageId) continue;
    const pageName = str(page.name) ?? `Facebook Page ${pageId}`;
    const pageToken = str(page.access_token) ?? userToken;

    const fbKey = `facebook:${pageId}`;
    if (!tokensByKey[fbKey]) {
      accounts.push({
        key: fbKey,
        type: "facebook",
        accountId: pageId,
        name: pageName,
        address: pageId,
      });
      tokensByKey[fbKey] = { accessToken: pageToken, accountId: pageId };
    }

    const ig = asRecord(page.instagram_business_account);
    const igId = str(ig?.id);
    if (!igId) continue;
    const igUsername = str(ig?.username);
    const igName = str(ig?.name) ?? igUsername ?? pageName;
    const igKey = `instagram:${igId}`;
    if (tokensByKey[igKey]) continue;
    accounts.push({
      key: igKey,
      type: "instagram",
      accountId: igId,
      name: igName,
      username: igUsername,
      address: igId,
      pageId,
    });
    tokensByKey[igKey] = { accessToken: pageToken, accountId: igId, pageId };
  }

  return { accounts, tokensByKey };
}

/** Exchange an X OAuth 2.0 (PKCE) code and resolve the authorised profile. */
export async function exchangeXAuthorizationCode(input: {
  config: XOAuthConfig;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  fetchImpl?: FetchLike;
}): Promise<SocialOAuthExchange> {
  const { config, code, redirectUri, codeVerifier, fetchImpl = fetch } = input;
  if (!xOAuthConfigured(config)) throw new Error("X OAuth is not configured");
  const basic = Buffer.from(
    `${config.clientId}:${config.clientSecret}`,
    "utf8",
  ).toString("base64");

  const tokenRes = await fetchImpl(`${config.apiBaseUrl}/2/oauth2/token`, {
    method: "POST",
    headers: {
      authorization: `Basic ${basic}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }).toString(),
  });
  const tokenData = await readJson(tokenRes);
  if (!tokenRes.ok) throw providerError("X", tokenData, tokenRes.status);
  const accessToken = str(tokenData.access_token);
  if (!accessToken) throw new Error("X OAuth did not return an access token");

  const meRes = await fetchImpl(
    `${config.apiBaseUrl}/2/users/me?user.fields=username,name`,
    {
      headers: { authorization: `Bearer ${accessToken}` },
    },
  );
  const meData = await readJson(meRes);
  if (!meRes.ok) throw providerError("X", meData, meRes.status);
  const user = asRecord(meData.data);
  const accountId = str(user?.id);
  if (!accountId)
    throw new Error("X OAuth did not return the authorised profile");
  const username = str(user?.username);
  const name = str(user?.name) ?? (username ? `@${username}` : accountId);
  const expiresIn = Number(tokenData.expires_in);

  const key = `x:${accountId}`;
  return {
    accounts: [
      {
        key,
        type: "x",
        accountId,
        name,
        username,
        address: username ? `@${username}` : accountId,
      },
    ],
    tokensByKey: {
      [key]: {
        accessToken,
        refreshToken: str(tokenData.refresh_token),
        expiresAt:
          Number.isFinite(expiresIn) && expiresIn > 0
            ? new Date(Date.now() + expiresIn * 1000).toISOString()
            : null,
        tokenType: str(tokenData.token_type),
        scopes: str(tokenData.scope)?.split(/\s+/).filter(Boolean) ?? [],
        accountId,
      },
    },
  };
}

/** Refresh an expiring X OAuth 2.0 access token. */
export async function refreshXAccessToken(input: {
  config: XOAuthConfig;
  refreshToken: string;
  fetchImpl?: FetchLike;
}): Promise<SocialTokenGrant> {
  const { config, refreshToken, fetchImpl = fetch } = input;
  if (!xOAuthConfigured(config)) throw new Error("X OAuth is not configured");
  const basic = Buffer.from(
    `${config.clientId}:${config.clientSecret}`,
    "utf8",
  ).toString("base64");
  const res = await fetchImpl(`${config.apiBaseUrl}/2/oauth2/token`, {
    method: "POST",
    headers: {
      authorization: `Basic ${basic}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }).toString(),
  });
  const data = await readJson(res);
  if (!res.ok) throw providerError("X", data, res.status);
  const accessToken = str(data.access_token);
  if (!accessToken)
    throw new Error("X token refresh did not return an access token");
  const expiresIn = Number(data.expires_in);
  return {
    accessToken,
    refreshToken: str(data.refresh_token) ?? refreshToken,
    expiresAt:
      Number.isFinite(expiresIn) && expiresIn > 0
        ? new Date(Date.now() + expiresIn * 1000).toISOString()
        : null,
    tokenType: str(data.token_type),
    scopes: str(data.scope)?.split(/\s+/).filter(Boolean),
  };
}

export type SocialSubscriptionResult = {
  subscribed: boolean;
  skipped?: boolean;
  fields?: string[];
};

/**
 * Subscribe the deployment's webhook app to a Page (also carries Instagram
 * Business messaging/comments for the linked Page). Throws on provider error
 * so the service can surface a reconnectable error state.
 */
export async function subscribeMetaPage(input: {
  config: MetaOAuthConfig;
  account: SocialOAuthAccount;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<SocialSubscriptionResult> {
  const { config, account, accessToken, fetchImpl = fetch } = input;
  if (!metaOAuthConfigured(config))
    throw new Error("Meta OAuth is not configured");
  const graph = `${config.graphBaseUrl}/${config.graphVersion}`;
  const pageId = account.pageId ?? account.accountId;
  const fields =
    account.type === "instagram"
      ? [
          "messages",
          "messaging_postbacks",
          "messaging_handoffs",
          "message_echoes",
          "message_reactions",
          "comments",
          "mentions",
        ]
      : [
          "messages",
          "messaging_postbacks",
          "messaging_optins",
          "message_echoes",
          "message_reactions",
          "feed",
          "mention",
        ];

  const res = await fetchImpl(
    `${graph}/${encodeURIComponent(pageId)}/subscribed_apps`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        subscribed_fields: fields.join(","),
        access_token: accessToken,
      }).toString(),
    },
  );
  const data = await readJson(res);
  if (!res.ok || data.error)
    throw providerError("Meta subscription", data, res.status);
  return { subscribed: true, fields };
}

/**
 * Subscribe an X account to the app's Account Activity environment. X only
 * exposes this to apps with elevated access; when X_WEBHOOK_ENV is unset the
 * step is skipped and the connection still relies on the app-level webhook.
 */
export async function subscribeXAccount(input: {
  config: XOAuthConfig;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<SocialSubscriptionResult> {
  const { config, accessToken, fetchImpl = fetch } = input;
  if (!config.webhookEnv) return { subscribed: false, skipped: true };
  const res = await fetchImpl(
    `${config.apiBaseUrl}/1.1/account_activity/all/${encodeURIComponent(config.webhookEnv)}/subscriptions.json`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}` },
    },
  );
  const data = await readJson(res);
  if (!res.ok) throw providerError("X subscription", data, res.status);
  return { subscribed: true };
}
