/**
 * OAuth mailbox token helpers shared by the sync pipeline, outbound email
 * delivery and the email OAuth service.
 *
 * A connected OAuth mailbox stores its encrypted token grant in
 * `channel_connections.secret` and non-secret routing metadata
 * (`provider`, `accountId`, `mailbox`) in `config`. Access tokens are refreshed
 * transparently a few minutes before they expire and the refreshed grant is
 * persisted back, encrypted.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { resolveEmailProviderAppConfig } from "@/lib/services/provider-apps";
import {
  appKeyForEmailProvider,
  isEmailOAuthProvider,
  parseEmailTokenGrant,
  refreshEmailAccessToken,
  serializeEmailTokenGrant,
  type EmailOAuthConfig,
  type EmailOAuthProvider,
  type EmailTokenGrant,
} from "./email-providers";
import type { FetchLike } from "./graph";

export type OAuthConnectionRow = typeof channelConnections.$inferSelect;

export type ResolvedEmailGrant = {
  provider: EmailOAuthProvider;
  config: EmailOAuthConfig;
  grant: EmailTokenGrant;
  accountId: string | null;
  mailbox: string;
};

export function oauthProviderFromConfig(
  config: Record<string, unknown>,
): EmailOAuthProvider | null {
  return isEmailOAuthProvider(config.provider) ? config.provider : null;
}

export function decryptEmailGrant(
  secret: string | null | undefined,
): EmailTokenGrant | null {
  if (!secret) return null;
  try {
    return parseEmailTokenGrant(decryptSecret(secret));
  } catch {
    return null;
  }
}

const REFRESH_HORIZON_MS = 5 * 60_000;

/**
 * Resolve the provider config + a usable access token for an OAuth mailbox
 * connection, refreshing and persisting the grant when it is (nearly) expired.
 */
export async function resolveFreshEmailGrant(
  row: OAuthConnectionRow,
  fetchImpl: FetchLike = fetch,
  opts: { persist?: boolean } = {},
): Promise<ResolvedEmailGrant> {
  const cfg = (row.config ?? {}) as Record<string, unknown>;
  const provider = oauthProviderFromConfig(cfg);
  if (!provider) {
    throw new Error("Connection is missing its email provider");
  }
  const grant = decryptEmailGrant(row.secret);
  if (!grant) {
    throw new Error(
      "Stored mailbox authorization could not be read. Reconnect the mailbox.",
    );
  }
  const config = await resolveEmailProviderAppConfig(
    appKeyForEmailProvider(provider),
  );
  let current = grant;
  const expiresAt = grant.expiresAt ? new Date(grant.expiresAt).getTime() : NaN;
  const needsRefresh =
    !grant.accessToken ||
    (Number.isFinite(expiresAt) && expiresAt <= Date.now() + REFRESH_HORIZON_MS);
  if (needsRefresh && grant.refreshToken) {
    const next = await refreshEmailAccessToken({
      provider,
      config,
      refreshToken: grant.refreshToken,
      fetchImpl,
    });
    current = {
      ...grant,
      ...next,
      refreshToken: next.refreshToken ?? grant.refreshToken,
    };
    if (opts.persist !== false) {
      await db
        .update(channelConnections)
        .set({
          secret: encryptSecret(serializeEmailTokenGrant(current)),
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, row.id));
    }
  }
  return {
    provider,
    config,
    grant: current,
    accountId:
      typeof cfg.accountId === "string" && cfg.accountId.trim()
        ? cfg.accountId.trim()
        : null,
    mailbox: (
      typeof cfg.mailbox === "string" && cfg.mailbox.trim()
        ? cfg.mailbox.trim()
        : row.address
    ).toLowerCase(),
  };
}
