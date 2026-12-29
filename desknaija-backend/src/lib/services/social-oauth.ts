/**
 * Social OAuth connection service.
 *
 * Implements the Zoho Social-style flow: an admin starts an OAuth handshake,
 * the provider returns the Pages / Instagram Business accounts / profile they
 * manage, the admin selects which ones become channels, and tokens are stored
 * encrypted on the connection. Provider subscriptions are registered as part
 * of completion so the admin never pastes a webhook URL or secret.
 */
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  socialOAuthStates,
  tenants,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { hasPermission, hasTenantScope, type Actor } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import {
  decryptSecret,
  encryptSecret,
  encryptionConfigured,
  randomToken,
} from "@/lib/crypto/secrets";
import {
  buildMetaAuthorizationUrl,
  buildXAuthorizationUrl,
  createPkcePair,
  exchangeMetaAuthorizationCode,
  exchangeXAuthorizationCode,
  getMetaOAuthConfig,
  getXOAuthConfig,
  metaOAuthConfigured,
  parseSocialTokenGrant,
  refreshXAccessToken,
  serializeSocialTokenGrant,
  socialOAuthRedirectUrl,
  subscribeMetaPage,
  subscribeXAccount,
  xOAuthConfigured,
  type FetchLike,
  type SocialOAuthAccount,
  type SocialTokenGrant,
} from "@/lib/channels/social-oauth";
import {
  isSocialChannelType,
  type SocialPlatform,
} from "@/lib/channels/social";
import { serializeConnection, type ConnectionView } from "./channels";
import { ServiceError } from "./errors";
import {
  resolveMetaOAuthConfig,
  resolveXOAuthConfig,
} from "./provider-apps";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE_TTL_MS = 10 * 60_000;
const SELECTION_TTL_MS = 15 * 60_000;

export type SocialOAuthProviderStatus = Record<SocialPlatform, boolean>;

export function socialOAuthProviderStatus(
  env: Record<string, string | undefined> = process.env,
): SocialOAuthProviderStatus {
  const meta = metaOAuthConfigured(getMetaOAuthConfig(env));
  const x = xOAuthConfigured(getXOAuthConfig(env));
  return { facebook: meta, instagram: meta, x };
}

function requireChannelManage(actor: Actor): void {
  if (!hasPermission(actor, "channel.manage")) {
    throw new ServiceError(403, "Missing permission: channel.manage");
  }
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
}

async function requireSocialFlag(tenantId: string): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("socialChannels", tenant.settings)) {
    throw new ServiceError(403, "socialChannels flag is off");
  }
}

function hashState(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

function parseAccounts(value: unknown): SocialOAuthAccount[] {
  if (!Array.isArray(value)) return [];
  const out: SocialOAuthAccount[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const type = raw.type;
    const key = typeof raw.key === "string" ? raw.key : "";
    const accountId = typeof raw.accountId === "string" ? raw.accountId : "";
    const name = typeof raw.name === "string" ? raw.name : "";
    const address = typeof raw.address === "string" ? raw.address : "";
    if (
      !isSocialChannelType(type as string) ||
      !key ||
      !accountId ||
      !name ||
      !address
    )
      continue;
    out.push({
      key,
      type: type as SocialPlatform,
      accountId,
      name,
      address,
      username: typeof raw.username === "string" ? raw.username : null,
      pageId: typeof raw.pageId === "string" ? raw.pageId : null,
    });
  }
  return out;
}

export type StartSocialOAuthResult = {
  platform: SocialPlatform;
  authorizationUrl: string;
  expiresAt: string;
};

export async function startSocialOAuth(
  actor: Actor,
  platformInput: unknown,
): Promise<StartSocialOAuthResult> {
  requireChannelManage(actor);
  if (!isSocialChannelType(platformInput as string)) {
    throw new ServiceError(400, "Unsupported social platform");
  }
  const platform = platformInput as SocialPlatform;
  await requireSocialFlag(actor.tenantId);
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
    );
  }

  const redirectUri = socialOAuthRedirectUrl();
  let authorizationUrl: string;
  let codeVerifier: string | null = null;
  const state = randomToken(32);
  if (platform === "x") {
    const config = await resolveXOAuthConfig();
    if (!xOAuthConfigured(config)) {
      throw new ServiceError(
        503,
        "X sign-in is not enabled yet. Ask the platform owner to add the X provider app in the owner console.",
      );
    }
    const pkce = createPkcePair();
    codeVerifier = pkce.verifier;
    authorizationUrl = buildXAuthorizationUrl({
      config,
      state,
      redirectUri,
      codeChallenge: pkce.challenge,
    });
  } else {
    const config = await resolveMetaOAuthConfig();
    if (!metaOAuthConfigured(config)) {
      const invalidAppId = Boolean(config.appId && !/^\d+$/.test(config.appId));
      throw new ServiceError(
        503,
        invalidAppId
          ? "The saved Meta App ID is invalid. Ask the platform owner to update it in the owner console."
          : "Meta sign-in is not enabled yet. Ask the platform owner to add the Meta provider app in the owner console.",
      );
    }
    authorizationUrl = buildMetaAuthorizationUrl({
      config,
      state,
      redirectUri,
    });
  }

  const expiresAt = new Date(Date.now() + STATE_TTL_MS);
  const [row] = await db
    .insert(socialOAuthStates)
    .values({
      tenantId: actor.tenantId,
      userId: actor.userId,
      platform,
      stateHash: hashState(state),
      codeVerifier: codeVerifier ? encryptSecret(codeVerifier) : null,
      accounts: [],
      status: "pending",
      expiresAt,
    })
    .returning({
      id: socialOAuthStates.id,
      expiresAt: socialOAuthStates.expiresAt,
    });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.social_oauth_started",
    entityType: "social_oauth_state",
    entityId: row.id,
    details: { platform, expiresAt: expiresAt.toISOString() },
  });
  return {
    platform,
    authorizationUrl,
    expiresAt: new Date(row.expiresAt).toISOString(),
  };
}

export type SocialOAuthCallbackResult =
  | { kind: "connected"; platform: SocialPlatform; rows: ConnectionView[] }
  | {
      kind: "select";
      platform: SocialPlatform;
      pendingId: string;
      accounts: SocialOAuthAccount[];
      expiresAt: string;
    };

export async function handleSocialOAuthCallback(
  actor: Actor,
  params: URLSearchParams,
  fetchImpl?: FetchLike,
): Promise<SocialOAuthCallbackResult> {
  requireChannelManage(actor);
  await requireSocialFlag(actor.tenantId);

  const providerError = params.get("error");
  if (providerError) {
    throw new ServiceError(400, `Provider denied access: ${providerError}`);
  }
  const code = params.get("code")?.trim();
  const state = params.get("state")?.trim();
  if (!code || !state)
    throw new ServiceError(400, "Missing OAuth code or state");

  const now = new Date();
  const [pending] = await db
    .update(socialOAuthStates)
    .set({ status: "exchanging", updatedAt: now })
    .where(
      and(
        eq(socialOAuthStates.stateHash, hashState(state)),
        eq(socialOAuthStates.tenantId, actor.tenantId),
        eq(socialOAuthStates.userId, actor.userId),
        eq(socialOAuthStates.status, "pending"),
        gt(socialOAuthStates.expiresAt, now),
      ),
    )
    .returning();
  if (!pending)
    throw new ServiceError(
      400,
      "OAuth session is invalid or expired. Start again.",
    );
  if (!isSocialChannelType(pending.platform)) {
    throw new ServiceError(400, "Unsupported social platform");
  }
  const platform = pending.platform;
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
    );
  }

  try {
    const redirectUri = socialOAuthRedirectUrl();
    const exchange =
      platform === "x"
        ? await exchangeXAuthorizationCode({
            config: await resolveXOAuthConfig(),
            code,
            redirectUri,
            codeVerifier: pending.codeVerifier
              ? decryptSecret(pending.codeVerifier)
              : "",
            fetchImpl,
          })
        : await exchangeMetaAuthorizationCode({
            config: await resolveMetaOAuthConfig(),
            code,
            redirectUri,
            fetchImpl,
          });

    if (!exchange.accounts.length) {
      await db
        .update(socialOAuthStates)
        .set({ status: "failed", updatedAt: new Date() })
        .where(eq(socialOAuthStates.id, pending.id));
      throw new ServiceError(
        400,
        "No eligible social accounts were returned by the provider",
      );
    }

    const expiresAt = new Date(Date.now() + SELECTION_TTL_MS);
    await db
      .update(socialOAuthStates)
      .set({
        accounts: exchange.accounts,
        tokenSecret: encryptSecret(JSON.stringify(exchange.tokensByKey)),
        status: "awaiting_selection",
        expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(socialOAuthStates.id, pending.id));

    if (exchange.accounts.length === 1) {
      const rows = await completeSocialOAuth(
        actor,
        pending.id,
        [exchange.accounts[0].key],
        fetchImpl,
      );
      return { kind: "connected", platform, rows };
    }
    return {
      kind: "select",
      platform,
      pendingId: pending.id,
      accounts: exchange.accounts.map(
        ({ key, type, accountId, name, username, address, pageId }) => ({
          key,
          type,
          accountId,
          name,
          username,
          address,
          pageId,
        }),
      ),
      expiresAt: expiresAt.toISOString(),
    };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    await db
      .update(socialOAuthStates)
      .set({ status: "failed", updatedAt: new Date() })
      .where(eq(socialOAuthStates.id, pending.id));
    throw new ServiceError(
      502,
      error instanceof Error ? error.message : "OAuth exchange failed",
    );
  }
}

export type PendingSocialOAuthView = {
  id: string;
  platform: SocialPlatform;
  accounts: SocialOAuthAccount[];
  expiresAt: string;
};

export async function listPendingSocialOAuth(
  actor: Actor,
): Promise<PendingSocialOAuthView[]> {
  requireChannelManage(actor);
  const rows = await db
    .select()
    .from(socialOAuthStates)
    .where(
      and(
        eq(socialOAuthStates.tenantId, actor.tenantId),
        eq(socialOAuthStates.userId, actor.userId),
        eq(socialOAuthStates.status, "awaiting_selection"),
        gt(socialOAuthStates.expiresAt, new Date()),
      ),
    )
    .orderBy(socialOAuthStates.createdAt);
  return rows
    .filter((row) => isSocialChannelType(row.platform))
    .map((row) => ({
      id: row.id,
      platform: row.platform as SocialPlatform,
      accounts: parseAccounts(row.accounts),
      expiresAt: new Date(row.expiresAt).toISOString(),
    }));
}

export async function completeSocialOAuth(
  actor: Actor,
  pendingId: string,
  accountKeys: string[],
  fetchImpl?: FetchLike,
): Promise<ConnectionView[]> {
  requireChannelManage(actor);
  await requireSocialFlag(actor.tenantId);
  if (!UUID_RE.test(pendingId))
    throw new ServiceError(400, "Invalid OAuth session");
  const keys = [
    ...new Set(accountKeys.map((key) => key.trim()).filter(Boolean)),
  ];
  if (!keys.length)
    throw new ServiceError(400, "Select at least one account to connect");

  const now = new Date();
  const [pending] = await db
    .update(socialOAuthStates)
    .set({ status: "completing", updatedAt: now })
    .where(
      and(
        eq(socialOAuthStates.id, pendingId),
        eq(socialOAuthStates.tenantId, actor.tenantId),
        eq(socialOAuthStates.userId, actor.userId),
        eq(socialOAuthStates.status, "awaiting_selection"),
        gt(socialOAuthStates.expiresAt, now),
      ),
    )
    .returning();
  if (!pending)
    throw new ServiceError(
      400,
      "OAuth selection is invalid or expired. Connect again.",
    );
  if (!isSocialChannelType(pending.platform)) {
    throw new ServiceError(400, "Unsupported social platform");
  }
  const platform = pending.platform;

  try {
    if (!encryptionConfigured()) {
      throw new ServiceError(
        503,
        "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
      );
    }
    const accounts = parseAccounts(pending.accounts);
    const byKey = new Map(accounts.map((account) => [account.key, account]));
    for (const key of keys) {
      if (!byKey.has(key))
        throw new ServiceError(
          400,
          "Selected account is not part of this OAuth session",
        );
    }

    let tokensByKey: Record<string, SocialTokenGrant> = {};
    try {
      const parsed = JSON.parse(
        pending.tokenSecret ? decryptSecret(pending.tokenSecret) : "{}",
      );
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        tokensByKey = parsed as Record<string, SocialTokenGrant>;
      }
    } catch {
      throw new ServiceError(500, "Stored OAuth grant could not be read");
    }

    const [metaOAuthConfig, xOAuthConfig] = await Promise.all([
      resolveMetaOAuthConfig(),
      resolveXOAuthConfig(),
    ]);
    const connected: ConnectionView[] = [];
    for (const key of keys) {
      const account = byKey.get(key)!;
      const grant = tokensByKey[key];
      if (!grant?.accessToken) {
        throw new ServiceError(
          500,
          "OAuth grant is incomplete for the selected account",
        );
      }
      const config: Record<string, unknown> = { accountId: account.accountId };
      if (account.pageId) config.pageId = account.pageId;
      if (account.username) config.username = account.username;

      const [existing] = await db
        .select()
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.tenantId, actor.tenantId),
            eq(channelConnections.type, account.type),
            eq(channelConnections.address, account.address),
          ),
        )
        .limit(1);

      let connectionId: string;
      if (existing) {
        await db
          .update(channelConnections)
          .set({
            name: account.name,
            config,
            secret: encryptSecret(serializeSocialTokenGrant(grant)),
            status: "active",
            lastError: null,
            updatedAt: new Date(),
          })
          .where(eq(channelConnections.id, existing.id));
        connectionId = existing.id;
      } else {
        const [inserted] = await db
          .insert(channelConnections)
          .values({
            tenantId: actor.tenantId,
            type: account.type,
            name: account.name,
            address: account.address,
            status: "active",
            config,
            secret: encryptSecret(serializeSocialTokenGrant(grant)),
            clientState: randomToken(),
            createdBy: actor.userId,
          })
          .returning({ id: channelConnections.id });
        connectionId = inserted.id;
      }

      let subscriptionError: string | null = null;
      try {
        if (account.type === "x") {
          await subscribeXAccount({
            config: xOAuthConfig,
            accessToken: grant.accessToken,
            fetchImpl,
          });
        } else {
          await subscribeMetaPage({
            config: metaOAuthConfig,
            account,
            accessToken: grant.accessToken,
            fetchImpl,
          });
        }
      } catch (error) {
        subscriptionError =
          error instanceof Error
            ? error.message.slice(0, 1000)
            : "Subscription failed";
      }

      const [row] = await db
        .update(channelConnections)
        .set(
          subscriptionError
            ? {
                status: "error",
                lastError: subscriptionError,
                updatedAt: new Date(),
              }
            : { status: "active", lastError: null, updatedAt: new Date() },
        )
        .where(eq(channelConnections.id, connectionId))
        .returning();

      await writeAudit({
        tenantId: actor.tenantId,
        actorId: actor.userId,
        actorName: actor.name,
        action: existing
          ? "channel.social_reconnected"
          : "channel.social_connected",
        entityType: "channel_connection",
        entityId: connectionId,
        details: {
          platform: account.type,
          accountId: account.accountId,
          address: account.address,
          name: account.name,
          subscriptionError,
        },
      });
      if (subscriptionError) {
        await writeAudit({
          tenantId: actor.tenantId,
          actorId: actor.userId,
          actorName: actor.name,
          action: "channel.social_subscription_failed",
          entityType: "channel_connection",
          entityId: connectionId,
          details: { platform: account.type, error: subscriptionError },
        });
      }
      connected.push(serializeConnection(row));
    }

    await db
      .update(socialOAuthStates)
      .set({
        status: "completed",
        tokenSecret: null,
        codeVerifier: null,
        updatedAt: new Date(),
      })
      .where(eq(socialOAuthStates.id, pending.id));
    return connected;
  } catch (error) {
    await db
      .update(socialOAuthStates)
      .set({ status: "awaiting_selection", updatedAt: new Date() })
      .where(eq(socialOAuthStates.id, pending.id));
    throw error;
  }
}

/**
 * Cron helper: refresh X OAuth tokens that expire within the next 10 minutes.
 * Meta Page tokens are long-lived; a reconnect replaces them if Meta revokes.
 */
export async function refreshExpiringSocialConnections(
  fetchImpl?: FetchLike,
): Promise<{ refreshed: number; failed: number; checked: number }> {
  const rows = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.type, "x"));
  const xConfig = await resolveXOAuthConfig();
  let refreshed = 0;
  let failed = 0;
  const horizon = Date.now() + 10 * 60_000;
  for (const row of rows) {
    if (!row.secret) continue;
    let grant: SocialTokenGrant | null = null;
    try {
      grant = parseSocialTokenGrant(decryptSecret(row.secret));
    } catch {
      grant = null;
    }
    if (!grant) continue;
    const expiresAt = grant.expiresAt
      ? new Date(grant.expiresAt).getTime()
      : NaN;
    if (!Number.isFinite(expiresAt) || expiresAt > horizon) continue;
    if (!grant.refreshToken) continue;
    try {
      const next = await refreshXAccessToken({
        config: xConfig,
        refreshToken: grant.refreshToken,
        fetchImpl,
      });
      const merged: SocialTokenGrant = {
        ...grant,
        ...next,
        accountId: grant.accountId,
        refreshToken: next.refreshToken ?? grant.refreshToken,
      };
      await db
        .update(channelConnections)
        .set({
          secret: encryptSecret(serializeSocialTokenGrant(merged)),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, row.id));
      await writeAudit({
        tenantId: row.tenantId,
        actorName: "x-oauth",
        action: "channel.social_refreshed",
        entityType: "channel_connection",
        entityId: row.id,
        details: { platform: "x", address: row.address },
      });
      refreshed += 1;
    } catch (error) {
      failed += 1;
      await db
        .update(channelConnections)
        .set({
          status: "error",
          lastError:
            `X token refresh failed: ${error instanceof Error ? error.message : "unknown error"}`.slice(
              0,
              1000,
            ),
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, row.id));
    }
  }
  return { checked: rows.length, refreshed, failed };
}
