/**
 * Deployment-level OAuth provider apps configured from the owner console.
 *
 * Meta (covers Facebook Pages + Instagram Business) and X each need one app
 * registration per deployment. Platform owners save the client id + secret
 * here once; workspace admins then only click Connect and approve access on
 * the provider's own login page. Secrets are AES-256-GCM encrypted with
 * APP_ENCRYPTION_KEY and never returned by the API.
 *
 * Environment variables remain a fallback for existing deployments. A saved
 * row always wins over the environment.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  platformAuditLogs,
  platformOwners,
  platformProviderApps,
  type PlatformOwner,
} from "@/lib/db/schema";
import {
  decryptSecret,
  encryptSecret,
  encryptionConfigured,
} from "@/lib/crypto/secrets";
import {
  getMetaOAuthConfig,
  getXOAuthConfig,
  metaOAuthConfigured,
  socialOAuthRedirectUrl,
  socialWebhookUrl,
  xOAuthConfigured,
  type MetaOAuthConfig,
  type XOAuthConfig,
} from "@/lib/channels/social-oauth";
import type { SocialPlatform } from "@/lib/channels/social";
import {
  EMAIL_PROVIDER_APP_KEYS,
  appKeyForEmailProvider,
  emailOAuthConfigured,
  emailOAuthRedirectUrl,
  emailOAuthScopes,
  getEmailOAuthBaseConfig,
  isEmailProviderAppKey,
  type EmailOAuthConfig,
  type EmailOAuthProvider,
  type EmailProviderAppKey,
} from "@/lib/channels/email-providers";
import { ServiceError } from "./errors";

export const PROVIDER_APP_KEYS = [
  "meta",
  "x",
  ...EMAIL_PROVIDER_APP_KEYS,
] as const;
export type ProviderAppKey = (typeof PROVIDER_APP_KEYS)[number];
export type ProviderAppSource = "database" | "environment" | "none";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const META_APP_ID_RE = /^\d{5,32}$/;
const META_LOGIN_CONFIG_ID_RE = /^\d{5,32}$/;

export function isProviderAppKey(value: unknown): value is ProviderAppKey {
  return value === "meta" || value === "x" || isEmailProviderAppKey(value);
}

function isEmailProviderKey(value: ProviderAppKey): value is EmailProviderAppKey {
  return isEmailProviderAppKey(value);
}

function requireProviderAppKey(value: unknown): ProviderAppKey {
  if (!isProviderAppKey(value)) {
    throw new ServiceError(404, "Unknown provider app");
  }
  return value;
}

function safeDecrypt(
  value: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!value) return null;
  try {
    return decryptSecret(value, env);
  } catch {
    // Wrong/rotated APP_ENCRYPTION_KEY or tampered ciphertext: fail closed and
    // let the owner re-enter the secret.
    return null;
  }
}

async function storedProviderApp(
  provider: ProviderAppKey,
): Promise<typeof platformProviderApps.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(platformProviderApps)
    .where(eq(platformProviderApps.provider, provider))
    .limit(1);
  return row ?? null;
}

/** Resolve the effective Meta app config: saved owner config, then env. */
export async function resolveMetaOAuthConfig(
  env: Record<string, string | undefined> = process.env,
): Promise<MetaOAuthConfig> {
  const base = getMetaOAuthConfig(env);
  const row = await storedProviderApp("meta");
  if (!row) return base;
  return {
    ...base,
    appId: row.clientId,
    appSecret: safeDecrypt(row.clientSecret, env),
    verifyToken: row.verifyToken
      ? safeDecrypt(row.verifyToken, env)
      : base.verifyToken,
    loginConfigId: row.loginConfigId?.trim() || base.loginConfigId,
  };
}

/** Resolve the effective X app config: saved owner config, then env. */
export async function resolveXOAuthConfig(
  env: Record<string, string | undefined> = process.env,
): Promise<XOAuthConfig> {
  const base = getXOAuthConfig(env);
  const row = await storedProviderApp("x");
  if (!row) return base;
  const clientSecret = safeDecrypt(row.clientSecret, env);
  const envConsumerSecret = env.X_CONSUMER_SECRET?.trim();
  return {
    ...base,
    clientId: row.clientId,
    clientSecret,
    // X webhook signatures use the app's consumer secret. An explicit
    // X_CONSUMER_SECRET still overrides; otherwise use the saved app secret.
    consumerSecret: envConsumerSecret || clientSecret,
  };
}

/** Resolve an email provider app config: saved owner config, then env. */
export async function resolveEmailProviderAppConfig(
  appKey: EmailProviderAppKey,
  env: Record<string, string | undefined> = process.env,
): Promise<EmailOAuthConfig> {
  const base = getEmailOAuthBaseConfig(appKey, env);
  const row = await storedProviderApp(appKey);
  if (!row) return base;
  return {
    ...base,
    clientId: row.clientId,
    clientSecret: safeDecrypt(row.clientSecret, env) ?? "",
  };
}

export type EmailOAuthProviderStatus = Record<EmailOAuthProvider, boolean>;

/** Effective per-provider Connect availability for support mailboxes. */
export async function getEmailOAuthProviderStatus(
  env: Record<string, string | undefined> = process.env,
): Promise<EmailOAuthProviderStatus> {
  const [microsoft, google, zoho] = await Promise.all([
    resolveEmailProviderAppConfig("microsoft", env),
    resolveEmailProviderAppConfig("google", env),
    resolveEmailProviderAppConfig("zoho", env),
  ]);
  const googleReady = emailOAuthConfigured(google);
  return {
    microsoft: emailOAuthConfigured(microsoft),
    google: googleReady,
    google_workspace: googleReady,
    zoho: emailOAuthConfigured(zoho),
  };
}

export type SocialOAuthProviderStatus = Record<SocialPlatform, boolean>;

/** Effective per-platform Connect availability for server-rendered pages. */
export async function getSocialOAuthProviderStatus(
  env: Record<string, string | undefined> = process.env,
): Promise<SocialOAuthProviderStatus> {
  const [meta, x] = await Promise.all([
    resolveMetaOAuthConfig(env),
    resolveXOAuthConfig(env),
  ]);
  const metaReady = metaOAuthConfigured(meta);
  return { facebook: metaReady, instagram: metaReady, x: xOAuthConfigured(x) };
}

export type ProviderAppKind = "social" | "email";

export type ProviderAppView = {
  provider: ProviderAppKey;
  label: string;
  kind: ProviderAppKind;
  configured: boolean;
  source: ProviderAppSource;
  /** App ID (Meta) or OAuth 2.0 client id (X / email providers). Public identifier, safe to show. */
  clientId: string | null;
  hasClientSecret: boolean;
  hasVerifyToken: boolean;
  /** Facebook Login for Business configuration id (Meta only, public). */
  loginConfigId: string | null;
  /** A saved secret could not be decrypted with the current master key. */
  needsSecretUpdate: boolean;
  redirectUri: string;
  webhookUrl: string;
  /** OAuth scopes requested during Connect (shown in the owner console). */
  scopes: string[];
  docsUrl: string;
  updatedAt: string | null;
  updatedBy: string | null;
};

function providerLabel(provider: ProviderAppKey): string {
  switch (provider) {
    case "meta":
      return "Meta (Facebook & Instagram)";
    case "x":
      return "X (Twitter)";
    case "microsoft":
      return "Microsoft 365 / Outlook";
    case "google":
      return "Google / Google Workspace";
    case "zoho":
      return "Zoho Mail";
  }
}

const SOCIAL_SCOPES = {
  meta: [
    "pages_show_list",
    "pages_read_engagement",
    "pages_manage_metadata",
    "pages_messaging",
    "instagram_basic",
    "instagram_manage_messages",
    "instagram_manage_comments",
  ],
  x: ["tweet.read", "users.read", "dm.read", "offline.access"],
};

const EMAIL_DOCS: Record<EmailProviderAppKey, string> = {
  microsoft: "https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
  google: "https://console.cloud.google.com/apis/credentials",
  zoho: "https://api-console.zoho.com/",
};

type StoredRow = typeof platformProviderApps.$inferSelect;

function safeConfiguredSecret(
  row: StoredRow,
  env: Record<string, string | undefined>,
): string | null {
  return safeDecrypt(row.clientSecret, env);
}

function buildSocialView(
  provider: "meta" | "x",
  row: StoredRow | null,
  updatedByName: string | null,
  metaConfig: MetaOAuthConfig,
  xConfig: XOAuthConfig,
  metaBase: MetaOAuthConfig,
  xBase: XOAuthConfig,
  env: Record<string, string | undefined>,
): ProviderAppView {
  const baseConfigured =
    provider === "meta"
      ? metaOAuthConfigured(metaBase)
      : xOAuthConfigured(xBase);
  const resolvedConfigured =
    provider === "meta"
      ? metaOAuthConfigured(metaConfig)
      : xOAuthConfigured(xConfig);
  const source: ProviderAppSource = row
    ? "database"
    : baseConfigured
      ? "environment"
      : "none";
  const hasClientSecret =
    provider === "meta"
      ? Boolean(metaConfig.appSecret)
      : Boolean(xConfig.clientSecret);
  const hasVerifyToken =
    provider === "meta" ? Boolean(metaConfig.verifyToken) : false;
  return {
    provider,
    label: providerLabel(provider),
    kind: "social",
    // A broken saved row must not be hidden by a still-working env fallback.
    configured: row ? resolvedConfigured : baseConfigured,
    source,
    clientId:
      provider === "meta"
        ? metaConfig.appId ?? null
        : xConfig.clientId ?? null,
    hasClientSecret,
    hasVerifyToken,
    loginConfigId: provider === "meta" ? metaConfig.loginConfigId : null,
    needsSecretUpdate: Boolean(row && !safeConfiguredSecret(row, env)),
    redirectUri: socialOAuthRedirectUrl(env),
    webhookUrl: socialWebhookUrl(
      provider === "meta" ? "facebook" : "x",
      env,
    ),
    scopes: SOCIAL_SCOPES[provider],
    docsUrl:
      provider === "meta"
        ? "https://developers.facebook.com/apps/"
        : "https://developer.x.com/en/portal/dashboard",
    updatedAt: row ? new Date(row.updatedAt).toISOString() : null,
    updatedBy: updatedByName,
  };
}

function buildEmailView(
  provider: EmailProviderAppKey,
  row: StoredRow | null,
  updatedByName: string | null,
  base: EmailOAuthConfig,
  resolved: EmailOAuthConfig,
  env: Record<string, string | undefined>,
): ProviderAppView {
  const baseConfigured = emailOAuthConfigured(base);
  const resolvedConfigured = emailOAuthConfigured(resolved);
  const source: ProviderAppSource = row
    ? "database"
    : baseConfigured
      ? "environment"
      : "none";
  return {
    provider,
    label: providerLabel(provider),
    kind: "email",
    configured: row ? resolvedConfigured : baseConfigured,
    source,
    clientId: resolved.clientId || null,
    hasClientSecret: Boolean(resolved.clientSecret),
    hasVerifyToken: false,
    loginConfigId: null,
    needsSecretUpdate: Boolean(row && !safeConfiguredSecret(row, env)),
    redirectUri: emailOAuthRedirectUrl(env),
    webhookUrl: "",
    scopes: emailOAuthScopes(appKeyForEmailProvider(provider), env),
    docsUrl: EMAIL_DOCS[provider],
    updatedAt: row ? new Date(row.updatedAt).toISOString() : null,
    updatedBy: updatedByName,
  };
}

/** Owner-console list: status + public identifiers, never secret values. */
export async function listProviderApps(
  env: Record<string, string | undefined> = process.env,
): Promise<ProviderAppView[]> {
  const rows = await db
    .select({ app: platformProviderApps, ownerName: platformOwners.name })
    .from(platformProviderApps)
    .leftJoin(
      platformOwners,
      eq(platformProviderApps.updatedBy, platformOwners.id),
    );
  const byProvider = new Map<string, { app: StoredRow; ownerName: string | null }>();
  for (const row of rows) {
    byProvider.set(row.app.provider, {
      app: row.app,
      ownerName: row.ownerName,
    });
  }
  const [metaBase, xBase, metaConfig, xConfig] = await Promise.all([
    Promise.resolve(getMetaOAuthConfig(env)),
    Promise.resolve(getXOAuthConfig(env)),
    resolveMetaOAuthConfig(env),
    resolveXOAuthConfig(env),
  ]);
  const emailBase = {} as Record<EmailProviderAppKey, EmailOAuthConfig>;
  const emailResolved = {} as Record<EmailProviderAppKey, EmailOAuthConfig>;
  for (const key of EMAIL_PROVIDER_APP_KEYS) {
    emailBase[key] = getEmailOAuthBaseConfig(key, env);
    emailResolved[key] = await resolveEmailProviderAppConfig(key, env);
  }
  return PROVIDER_APP_KEYS.map((provider) => {
    const stored = byProvider.get(provider);
    if (isEmailProviderKey(provider)) {
      return buildEmailView(
        provider,
        stored?.app ?? null,
        stored?.ownerName ?? null,
        emailBase[provider],
        emailResolved[provider],
        env,
      );
    }
    return buildSocialView(
      provider as "meta" | "x",
      stored?.app ?? null,
      stored?.ownerName ?? null,
      metaConfig,
      xConfig,
      metaBase,
      xBase,
      env,
    );
  });
}

export type ProviderAppInput = {
  clientId: string;
  /** Blank/absent means keep the existing saved secret on update. */
  clientSecret: string | null;
  verifyToken: string | null;
  /** Meta login configuration id; "" clears, absent preserves, value replaces. */
  loginConfigId: string | null;
  clientSecretProvided: boolean;
  verifyTokenProvided: boolean;
  loginConfigIdProvided: boolean;
};

export type ProviderAppValidation =
  | { ok: true; value: ProviderAppInput }
  | { ok: false; error: string };

/**
 * Pure validation for the owner console form. Secrets are trimmed but never
 * logged; blank secrets are returned as null so updates can preserve them.
 */
export function validateProviderAppInput(
  provider: ProviderAppKey,
  body: unknown,
): ProviderAppValidation {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid input" };
  }
  const raw = body as Record<string, unknown>;
  const read = (
    key: string,
    label: string,
  ): { ok: true; value: string; provided: boolean } | { ok: false; error: string } => {
    const value = raw[key];
    if (value === undefined || value === null) {
      return { ok: true, value: "", provided: false };
    }
    if (typeof value !== "string") {
      return { ok: false, error: `${label} must be text` };
    }
    const trimmed = value.trim();
    return { ok: true, value: trimmed, provided: Boolean(trimmed) };
  };

  const clientId = read("clientId", "Client ID");
  if (!clientId.ok) return clientId;
  if (!clientId.value) {
    return {
      ok: false,
      error: provider === "meta" ? "Meta App ID is required" : "Client ID is required",
    };
  }
  if (clientId.value.length > 500) {
    return { ok: false, error: "Client ID is too long" };
  }
  if (provider === "meta" && !META_APP_ID_RE.test(clientId.value)) {
    return {
      ok: false,
      error:
        "Meta App ID must be the numeric App ID from Meta app settings (Settings > Basic).",
    };
  }
  if (provider !== "meta" && /\s/.test(clientId.value)) {
    return { ok: false, error: "Client ID cannot contain spaces" };
  }

  const secret = read("clientSecret", "Client secret");
  if (!secret.ok) return secret;
  if (secret.value.length > 2000) {
    return { ok: false, error: "Client secret is too long" };
  }

  const verify = read("verifyToken", "Webhook verify token");
  if (!verify.ok) return verify;
  if (verify.value.length > 500) {
    return { ok: false, error: "Webhook verify token is too long" };
  }

  const loginConfig = read("loginConfigId", "Meta login configuration ID");
  if (!loginConfig.ok) return loginConfig;
  const loginConfigSpecified =
    raw.loginConfigId !== undefined && raw.loginConfigId !== null;
  if (
    provider === "meta" &&
    loginConfig.provided &&
    !META_LOGIN_CONFIG_ID_RE.test(loginConfig.value)
  ) {
    return {
      ok: false,
      error:
        "Meta login configuration ID must be the numeric ID from Facebook Login for Business > Configurations.",
    };
  }

  return {
    ok: true,
    value: {
      clientId: clientId.value,
      clientSecret: secret.provided ? secret.value : null,
      verifyToken:
        provider === "meta" && verify.provided ? verify.value : null,
      loginConfigId:
        provider === "meta" && loginConfigSpecified
          ? loginConfig.value || null
          : null,
      clientSecretProvided: secret.provided,
      verifyTokenProvided: provider === "meta" && verify.provided,
      loginConfigIdProvided: provider === "meta" && loginConfigSpecified,
    },
  };
}

async function writeProviderAudit(params: {
  actor: PlatformOwner;
  action: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(platformAuditLogs).values({
      actorOwnerId: params.actor.id,
      actorName: `${params.actor.name} (${params.actor.email})`,
      action: params.action,
      entityType: "provider_app",
      entityId:
        params.entityId && UUID_RE.test(params.entityId)
          ? params.entityId
          : null,
      details: params.details ?? {},
    });
  } catch (err) {
    console.error("platform audit write failed", params.action, err);
  }
}

/** Create or update a saved provider app. Blank secrets keep the saved value. */
export async function saveProviderApp(
  actor: PlatformOwner,
  providerInput: unknown,
  body: unknown,
): Promise<ProviderAppView> {
  const provider = requireProviderAppKey(providerInput);
  const parsed = validateProviderAppInput(provider, body);
  if (!parsed.ok) throw new ServiceError(400, parsed.error);
  const input = parsed.value;

  const existing = await storedProviderApp(provider);
  const existingSecretOk = Boolean(
    existing && safeDecrypt(existing.clientSecret),
  );
  if (!input.clientSecret && !existingSecretOk) {
    throw new ServiceError(400, "App secret is required");
  }
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured on the server, so provider apps cannot be stored safely.",
    );
  }

  const now = new Date();
  const clientSecret = input.clientSecret
    ? encryptSecret(input.clientSecret)
    : existing!.clientSecret;
  const verifyToken =
    provider === "meta"
      ? input.verifyToken
        ? encryptSecret(input.verifyToken)
        : existing?.verifyToken ?? null
      : null;
  const loginConfigId =
    provider === "meta"
      ? input.loginConfigIdProvided
        ? input.loginConfigId
        : existing?.loginConfigId ?? null
      : null;

  const [saved] = await db
    .insert(platformProviderApps)
    .values({
      provider,
      clientId: input.clientId,
      clientSecret,
      verifyToken,
      loginConfigId,
      updatedBy: actor.id,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: platformProviderApps.provider,
      set: {
        clientId: input.clientId,
        clientSecret,
        verifyToken,
        loginConfigId,
        updatedBy: actor.id,
        updatedAt: now,
      },
    })
    .returning({ id: platformProviderApps.id });

  await writeProviderAudit({
    actor,
    action: "provider_app.saved",
    entityId: saved?.id ?? null,
    details: {
      provider,
      clientIdChanged: existing ? existing.clientId !== input.clientId : true,
      clientSecretChanged: input.clientSecretProvided,
      verifyTokenChanged: input.verifyTokenProvided,
      loginConfigIdChanged:
        provider === "meta"
          ? (existing?.loginConfigId ?? null) !== loginConfigId
          : false,
    },
  });

  const apps = await listProviderApps();
  return apps.find((app) => app.provider === provider)!;
}

/** Remove the saved override; env-based configuration remains active. */
export async function removeProviderApp(
  actor: PlatformOwner,
  providerInput: unknown,
): Promise<ProviderAppView> {
  const provider = requireProviderAppKey(providerInput);
  const [removed] = await db
    .delete(platformProviderApps)
    .where(eq(platformProviderApps.provider, provider))
    .returning({ id: platformProviderApps.id });
  if (removed) {
    await writeProviderAudit({
      actor,
      action: "provider_app.removed",
      entityId: removed.id,
      details: { provider },
    });
  }
  const apps = await listProviderApps();
  return apps.find((app) => app.provider === provider)!;
}
