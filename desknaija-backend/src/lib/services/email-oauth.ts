/**
 * Support mailbox OAuth service.
 *
 * Workspace admins connect a support mailbox by signing in on the provider's
 * own authorization page:
 *  - Microsoft 365 / Outlook (delegated Microsoft Graph)
 *  - Google (Gmail) and Google Workspace (same Google OAuth app)
 *  - Zoho Mail
 *
 * The single-use state row binds the callback to the tenant and admin who
 * started the handshake; PKCE protects the code exchange. The resulting token
 * grant is encrypted (AES-256-GCM) on the channel connection and refreshed by
 * sync + cron. Provider apps are configured once by the platform owner in the
 * owner console (or via env vars).
 */
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  channelConnections,
  emailOAuthStates,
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
  appKeyForEmailProvider,
  buildEmailAuthorizationUrl,
  createEmailPkce,
  emailOAuthConfigured,
  emailProviderLabel,
  exchangeEmailAuthorizationCode,
  fetchEmailProfile,
  isEmailOAuthProvider,
  refreshEmailAccessToken,
  serializeEmailTokenGrant,
  type EmailOAuthProvider,
  type EmailTokenGrant,
} from "@/lib/channels/email-providers";
import type { FetchLike } from "@/lib/channels/graph";
import {
  decryptEmailGrant,
  oauthProviderFromConfig,
} from "@/lib/channels/email-token";
import { resolveEmailProviderAppConfig } from "./provider-apps";
import { ServiceError } from "./errors";

const STATE_TTL_MS = 10 * 60_000;

function requireChannelManage(actor: Actor): void {
  if (!hasPermission(actor, "channel.manage")) {
    throw new ServiceError(403, "Missing permission: channel.manage");
  }
  if (!hasTenantScope(actor, "channel.manage")) {
    throw new ServiceError(403, "Channel configuration requires tenant scope");
  }
}

async function requireEmailFlag(tenantId: string): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  if (!isFeatureEnabled("emailGraph", tenant.settings)) {
    throw new ServiceError(403, "emailGraph flag is off");
  }
}

function hashState(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

function requireEncryption(): void {
  if (!encryptionConfigured()) {
    throw new ServiceError(
      503,
      "APP_ENCRYPTION_KEY is not configured, so channel credentials cannot be stored safely",
    );
  }
}

export type StartEmailOAuthResult = {
  provider: EmailOAuthProvider;
  authorizationUrl: string;
  expiresAt: string;
};

export async function startEmailOAuth(
  actor: Actor,
  providerInput: unknown,
): Promise<StartEmailOAuthResult> {
  requireChannelManage(actor);
  if (!isEmailOAuthProvider(providerInput)) {
    throw new ServiceError(400, "Unsupported email provider");
  }
  const provider = providerInput;
  await requireEmailFlag(actor.tenantId);
  requireEncryption();

  const config = await resolveEmailProviderAppConfig(
    appKeyForEmailProvider(provider),
  );
  if (!emailOAuthConfigured(config)) {
    throw new ServiceError(
      503,
      `${emailProviderLabel(provider)} sign-in is not enabled yet. Ask the platform owner to add this provider app in the owner console.`,
    );
  }

  const state = randomToken(32);
  const pkce = createEmailPkce();
  const authorizationUrl = buildEmailAuthorizationUrl({
    provider,
    config,
    state,
    codeChallenge: pkce.challenge,
  });

  const expiresAt = new Date(Date.now() + STATE_TTL_MS);
  const [row] = await db
    .insert(emailOAuthStates)
    .values({
      tenantId: actor.tenantId,
      userId: actor.userId,
      provider,
      stateHash: hashState(state),
      codeVerifier: encryptSecret(pkce.verifier),
      account: {},
      status: "pending",
      expiresAt,
    })
    .returning({
      id: emailOAuthStates.id,
      expiresAt: emailOAuthStates.expiresAt,
    });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "channel.email_oauth_started",
    entityType: "email_oauth_state",
    entityId: row.id,
    details: { provider, expiresAt: expiresAt.toISOString() },
  });

  return {
    provider,
    authorizationUrl,
    expiresAt: new Date(row.expiresAt).toISOString(),
  };
}

export type EmailOAuthCallbackResult = {
  connected: true;
  provider: EmailOAuthProvider;
  connectionId: string;
  address: string;
  name: string;
};

export async function handleEmailOAuthCallback(
  actor: Actor,
  params: URLSearchParams,
  fetchImpl?: FetchLike,
): Promise<EmailOAuthCallbackResult> {
  requireChannelManage(actor);
  await requireEmailFlag(actor.tenantId);
  requireEncryption();

  const providerError = params.get("error");
  if (providerError) {
    const description = params.get("error_description");
    throw new ServiceError(
      400,
      `Provider denied access: ${description || providerError}`,
    );
  }
  const code = params.get("code")?.trim();
  const state = params.get("state")?.trim();
  if (!code || !state) {
    throw new ServiceError(400, "Missing OAuth code or state");
  }

  const now = new Date();
  const [pending] = await db
    .update(emailOAuthStates)
    .set({ status: "exchanging", updatedAt: now })
    .where(
      and(
        eq(emailOAuthStates.stateHash, hashState(state)),
        eq(emailOAuthStates.tenantId, actor.tenantId),
        eq(emailOAuthStates.userId, actor.userId),
        eq(emailOAuthStates.status, "pending"),
        gt(emailOAuthStates.expiresAt, now),
      ),
    )
    .returning();
  if (!pending) {
    throw new ServiceError(
      400,
      "OAuth session is invalid or expired. Start again.",
    );
  }
  if (!isEmailOAuthProvider(pending.provider)) {
    throw new ServiceError(400, "Unsupported email provider");
  }
  const provider = pending.provider;

  try {
    const config = await resolveEmailProviderAppConfig(
      appKeyForEmailProvider(provider),
    );
    if (!emailOAuthConfigured(config)) {
      throw new ServiceError(
        503,
        `${emailProviderLabel(provider)} sign-in is not enabled for this deployment`,
      );
    }
    const codeVerifier = pending.codeVerifier
      ? decryptSecret(pending.codeVerifier)
      : "";
    const grant = await exchangeEmailAuthorizationCode({
      provider,
      config,
      code,
      redirectUri: config.redirectUri,
      codeVerifier,
      fetchImpl,
    });
    const profile = await fetchEmailProfile({
      provider,
      config,
      accessToken: grant.accessToken,
      fetchImpl,
    });

    const connectionConfig = {
      provider,
      accountId: profile.accountId,
      mailbox: profile.address,
    };
    const secret = encryptSecret(serializeEmailTokenGrant(grant));

    const [existing] = await db
      .select()
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.tenantId, actor.tenantId),
          eq(channelConnections.type, "email_oauth"),
          eq(channelConnections.address, profile.address),
        ),
      )
      .limit(1);

    let connectionId: string;
    let name: string;
    if (existing) {
      name = existing.name;
      await db
        .update(channelConnections)
        .set({
          config: connectionConfig,
          secret,
          status: "active",
          lastError: null,
          deltaLink: null,
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, existing.id));
      connectionId = existing.id;
    } else {
      name =
        profile.name?.trim() || `${emailProviderLabel(provider)} mailbox`;
      const [inserted] = await db
        .insert(channelConnections)
        .values({
          tenantId: actor.tenantId,
          type: "email_oauth",
          name,
          address: profile.address,
          status: "active",
          config: connectionConfig,
          secret,
          clientState: randomToken(),
          createdBy: actor.userId,
        })
        .returning({ id: channelConnections.id });
      connectionId = inserted.id;
    }

    await db
      .update(emailOAuthStates)
      .set({
        status: "completed",
        account: {
          address: profile.address,
          name: profile.name,
          accountId: profile.accountId,
        },
        codeVerifier: null,
        updatedAt: new Date(),
      })
      .where(eq(emailOAuthStates.id, pending.id));

    await writeAudit({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorName: actor.name,
      action: existing
        ? "channel.email_reconnected"
        : "channel.email_connected",
      entityType: "channel_connection",
      entityId: connectionId,
      details: { provider, address: profile.address, name },
    });

    return {
      connected: true,
      provider,
      connectionId,
      address: profile.address,
      name,
    };
  } catch (error) {
    await db
      .update(emailOAuthStates)
      .set({ status: "failed", codeVerifier: null, updatedAt: new Date() })
      .where(eq(emailOAuthStates.id, pending.id));
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(
      502,
      error instanceof Error ? error.message : "OAuth exchange failed",
    );
  }
}

/**
 * Cron helper: refresh OAuth mailbox tokens that expire within the next 10
 * minutes. Refresh failures mark the connection with an error so the admin
 * sees it in Settings -> Channels and can reconnect.
 */
export async function refreshExpiringEmailConnections(
  fetchImpl?: FetchLike,
): Promise<{ checked: number; refreshed: number; failed: number }> {
  const rows = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.type, "email_oauth"));
  const horizon = Date.now() + 10 * 60_000;
  let refreshed = 0;
  let failed = 0;

  for (const row of rows) {
    const grant: EmailTokenGrant | null = decryptEmailGrant(row.secret);
    if (!grant?.refreshToken) continue;
    const expiresAt = grant.expiresAt
      ? new Date(grant.expiresAt).getTime()
      : NaN;
    if (Number.isFinite(expiresAt) && expiresAt > horizon) continue;
    const provider = oauthProviderFromConfig(
      (row.config ?? {}) as Record<string, unknown>,
    );
    if (!provider) continue;
    try {
      const config = await resolveEmailProviderAppConfig(
        appKeyForEmailProvider(provider),
      );
      const next = await refreshEmailAccessToken({
        provider,
        config,
        refreshToken: grant.refreshToken,
        fetchImpl,
      });
      const merged: EmailTokenGrant = {
        ...grant,
        ...next,
        refreshToken: next.refreshToken ?? grant.refreshToken,
      };
      await db
        .update(channelConnections)
        .set({
          secret: encryptSecret(serializeEmailTokenGrant(merged)),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, row.id));
      await writeAudit({
        tenantId: row.tenantId,
        actorName: `${provider}-email-oauth`,
        action: "channel.email_refreshed",
        entityType: "channel_connection",
        entityId: row.id,
        details: { provider, address: row.address },
      });
      refreshed += 1;
    } catch (error) {
      failed += 1;
      await db
        .update(channelConnections)
        .set({
          status: "error",
          lastError: `${emailProviderLabel(provider)} token refresh failed: ${
            error instanceof Error ? error.message : "unknown error"
          }`.slice(0, 1000),
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, row.id));
    }
  }
  return { checked: rows.length, refreshed, failed };
}
