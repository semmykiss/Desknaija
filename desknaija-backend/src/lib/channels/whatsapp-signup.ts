/**
 * WhatsApp Embedded Signup (Phase 6) — pure helpers.
 *
 * Meta's Embedded Signup lets a Tech Provider onboard a business customer's
 * WhatsApp Business API in one flow: the admin authenticates in Meta's
 * dialog, Meta redirects back with an authorization code, and the app
 * exchanges it for a long-lived token, enumerates the WhatsApp Business
 * Accounts / phone numbers the admin manages, and connects the chosen number
 * as a `channel_connections` row (token encrypted at rest).
 *
 * This module holds the pure/config-driven parts (dialog URL, state hashing,
 * code exchange, asset enumeration/parsing). Every network call takes an
 * injectable fetch so the flow is unit-testable without live Meta credentials.
 * The DB orchestration lives in `@/lib/services/whatsapp-signup`.
 */
import { createHash } from "node:crypto";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type EmbeddedSignupConfig = {
  appId: string | null;
  appSecret: string | null;
  /** Meta app dashboard: Embedded Signup / Tech Provider configuration id. */
  configId: string | null;
  graphVersion: string;
  graphBaseUrl: string;
};

function envValue(
  env: Record<string, string | undefined>,
  name: string,
): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

export function getEmbeddedSignupConfig(
  env: Record<string, string | undefined> = process.env,
): EmbeddedSignupConfig {
  return {
    appId: envValue(env, "META_APP_ID"),
    appSecret: envValue(env, "META_APP_SECRET"),
    configId:
      envValue(env, "META_EMBEDDED_SIGNUP_CONFIG_ID") ??
      envValue(env, "WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID"),
    graphVersion: envValue(env, "WHATSAPP_GRAPH_API_VERSION") ?? "v27.0",
    graphBaseUrl: (
      envValue(env, "GRAPH_API_BASE") ?? "https://graph.facebook.com"
    ).replace(/\/+$/, ""),
  };
}

/** Facebook app IDs and Embedded Signup config ids are numeric. */
export function embeddedSignupConfigured(
  config: EmbeddedSignupConfig,
): boolean {
  return Boolean(
    config.appId &&
      /^\d+$/.test(config.appId) &&
      config.appSecret &&
      config.configId &&
      /^\d+$/.test(config.configId),
  );
}

/** Public callback URL Meta redirects the admin's browser to. */
export function whatsappSignupRedirectUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = envValue(env, "WHATSAPP_SIGNUP_REDIRECT_URL");
  if (explicit) return explicit;
  const base = (
    envValue(env, "NEXTAUTH_URL") ?? "http://localhost:3000"
  ).replace(/\/+$/, "");
  return `${base}/api/manage/channels/whatsapp/embedded-signup/callback`;
}

/** Single-use CSRF state for the handshake (hashed before storage). */
export function hashSignupState(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

/**
 * Build the Meta Embedded Signup dialog URL. Scopes cover messaging, business
 * management and the catalog permission Meta requires for onboarding flows.
 */
export function buildWhatsAppEmbeddedSignupUrl(input: {
  config: EmbeddedSignupConfig;
  state: string;
  redirectUri: string;
}): string {
  const { config, state, redirectUri } = input;
  if (!embeddedSignupConfigured(config)) {
    throw new Error("WhatsApp Embedded Signup is not configured");
  }
  const url = new URL(
    `https://www.facebook.com/${config.graphVersion}/dialog/oauth`,
  );
  url.searchParams.set("client_id", config.appId!);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("config_id", config.configId!);
  url.searchParams.set(
    "scope",
    [
      "whatsapp_business_messaging",
      "whatsapp_business_management",
      "catalog_management",
      "business_management",
    ].join(","),
  );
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
  data: Record<string, unknown>,
  status: number,
): Error {
  const nested = asRecord(data.error);
  const message =
    str(nested?.message) ??
    str(data.error_description) ??
    str(data.error) ??
    `HTTP ${status}`;
  return new Error(`WhatsApp Embedded Signup failed: ${message}`);
}

/**
 * Exchange the authorization code for a long-lived user token (best effort:
 * the short-lived token is returned if the long-lived exchange fails).
 */
export async function exchangeWhatsAppSignupCode(input: {
  config: EmbeddedSignupConfig;
  code: string;
  redirectUri: string;
  fetchImpl?: FetchLike;
}): Promise<{ accessToken: string }> {
  const { config, code, redirectUri, fetchImpl = fetch } = input;
  if (!embeddedSignupConfigured(config)) {
    throw new Error("WhatsApp Embedded Signup is not configured");
  }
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
  if (!tokenRes.ok) throw providerError(tokenData, tokenRes.status);
  const shortLived = str(tokenData.access_token);
  if (!shortLived) {
    throw new Error(
      "WhatsApp Embedded Signup did not return an access token",
    );
  }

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
    if (longRes.ok && longToken) return { accessToken: longToken };
  } catch {
    // Keep the short-lived token; the admin can reconnect to refresh.
  }
  return { accessToken: shortLived };
}

export type WhatsAppSignupAsset = {
  wabaId: string;
  wabaName: string | null;
  phoneNumberId: string;
  displayNumber: string | null;
  verifiedName: string | null;
};

/** Parse a Graph list response into records. Pure. */
export function parseWhatsAppGraphList(
  data: unknown,
): Record<string, unknown>[] {
  const record = asRecord(data);
  return asArray(record?.data)
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item));
}

/** Parse `/me/businesses` rows. Pure. */
export function parseWhatsAppSignupBusinesses(
  data: unknown,
): Array<{ id: string; name: string | null }> {
  const out: Array<{ id: string; name: string | null }> = [];
  for (const item of parseWhatsAppGraphList(data)) {
    const id = str(item.id);
    if (!id) continue;
    out.push({ id, name: str(item.name) });
  }
  return out;
}

/** Parse `/{wabaId}/phone_numbers` rows for one WABA. Pure. */
export function parseWhatsAppSignupPhoneNumbers(
  data: unknown,
  wabaId: string,
  wabaName: string | null,
): WhatsAppSignupAsset[] {
  const out: WhatsAppSignupAsset[] = [];
  for (const item of parseWhatsAppGraphList(data)) {
    const phoneNumberId = str(item.id);
    if (!phoneNumberId) continue;
    out.push({
      wabaId,
      wabaName,
      phoneNumberId,
      displayNumber: str(item.display_phone_number),
      verifiedName: str(item.verified_name),
    });
  }
  return out;
}

/**
 * Enumerate every WhatsApp phone number the authorised admin can manage:
 * businesses -> owned WhatsApp Business Accounts -> phone numbers. Bearer
 * auth only; the token never appears in a URL.
 */
export async function listWhatsAppSignupAssets(input: {
  config: EmbeddedSignupConfig;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<WhatsAppSignupAsset[]> {
  const { config, accessToken, fetchImpl = fetch } = input;
  const graph = `${config.graphBaseUrl}/${config.graphVersion}`;
  const headers = { authorization: `Bearer ${accessToken}` };

  const businessesRes = await fetchImpl(
    `${graph}/me/businesses?${new URLSearchParams({
      fields: "id,name",
      limit: "100",
    }).toString()}`,
    { headers },
  );
  const businessesData = await readJson(businessesRes);
  if (!businessesRes.ok) {
    throw providerError(businessesData, businessesRes.status);
  }
  const businesses = parseWhatsAppSignupBusinesses(businessesData);

  const assets: WhatsAppSignupAsset[] = [];
  for (const business of businesses) {
    const wabasRes = await fetchImpl(
      `${graph}/${encodeURIComponent(business.id)}/owned_whatsapp_business_accounts?${new URLSearchParams({
        fields: "id,name",
        limit: "100",
      }).toString()}`,
      { headers },
    );
    const wabasData = await readJson(wabasRes);
    if (!wabasRes.ok) continue; // A business without WABA access is not fatal.
    for (const waba of parseWhatsAppGraphList(wabasData)) {
      const wabaId = str(waba.id);
      if (!wabaId) continue;
      const phonesRes = await fetchImpl(
        `${graph}/${encodeURIComponent(wabaId)}/phone_numbers?${new URLSearchParams({
          fields: "id,display_phone_number,verified_name",
          limit: "100",
        }).toString()}`,
        { headers },
      );
      const phonesData = await readJson(phonesRes);
      if (!phonesRes.ok) continue;
      assets.push(
        ...parseWhatsAppSignupPhoneNumbers(
          phonesData,
          wabaId,
          str(waba.name),
        ),
      );
    }
  }
  return assets;
}
