/**
 * Microsoft Entra ID (Azure AD) OIDC sign-in.
 *
 * A minimal custom OAuth provider built on Entra's standard OpenID-
 * discovery endpoints (no Microsoft-specific SDK, no Graph API calls):
 *
 *   issuer    https://login.microsoftonline.com/{tenant}/v2.0
 *   discovery {issuer}/.well-known/openid-configuration
 *
 * Enabled only when AZURE_AD_CLIENT_ID and AZURE_AD_CLIENT_SECRET are set.
 * `{tenant}` may be a tenant id, a domain, or "common"/"organizations".
 *
 * Access policy (enforced in the auth options' signIn callback): only users
 * that already exist in DeskNaija with a matching (case-insensitive) email
 * and an active account may sign in through Entra. There is no automatic
 * workspace creation from SSO.
 */
import type { OAuthConfig } from "next-auth/providers/oauth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export type EntraProfile = {
  sub?: string;
  name?: string;
  email?: string;
  preferred_username?: string;
  [key: string]: unknown;
};

export function entraIdEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.AZURE_AD_CLIENT_ID && env.AZURE_AD_CLIENT_SECRET);
}

export function entraIdProvider(
  env: Record<string, string | undefined> = process.env,
): OAuthConfig<EntraProfile> {
  const clientId = env.AZURE_AD_CLIENT_ID!;
  const clientSecret = env.AZURE_AD_CLIENT_SECRET!;
  const tenant = env.AZURE_AD_TENANT_ID || "common";
  const issuer = `https://login.microsoftonline.com/${tenant}/v2.0`;

  return {
    id: "entra-id",
    name: "Entra ID (Microsoft)",
    type: "oauth",
    wellKnown: `${issuer}/.well-known/openid-configuration`,
    checks: ["state", "nonce"],
    authorization: { params: { scope: "openid profile email" } },
    clientId,
    clientSecret,
    profile: async (profile: EntraProfile) => {
      const email = (
        profile.email ??
        profile.preferred_username ??
        ""
      ).toLowerCase();
      // Map the Entra identity onto the existing app user so the JWT/session
      // carry the DeskNaija id, tenant and role. Access itself is enforced in
      // the signIn callback (existing + active account only).
      const [appUser] = email
        ? await db
            .select({
              id: users.id,
              name: users.name,
              tenantId: users.tenantId,
              role: users.role,
            })
            .from(users)
            .where(eq(users.email, email))
            .limit(1)
        : [];
      return {
        id: appUser?.id ?? profile.sub ?? "",
        name: appUser?.name ?? profile.name ?? email ?? "Entra user",
        email,
        tenantId: appUser?.tenantId ?? "",
        role: appUser?.role ?? "customer",
        image: null,
      };
    },
  };
}
