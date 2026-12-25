import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { verifyPassword } from "./password";
import { verifyTotp } from "./totp";
import { entraIdEnabled, entraIdProvider } from "./entra";
import { writeAudit } from "@/lib/audit";
import { z } from "zod";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  /** Phase 1f: required at login when the user has TOTP MFA enabled. */
  totpCode: z.string().optional(),
});

/** Whether TOTP MFA is switched on for this deployment (env gate). */
export function totpMfaEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.FEATURE_TOTP_MFA ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "yes";
}

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        totpCode: { label: "Authentication code", type: "text" },
      },
      async authorize(credentials) {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;
        const { email, password, totpCode } = parsed.data;

        const [user] = await db
          .select()
          .from(users)
          .where(eq(users.email, email.toLowerCase()))
          .limit(1);

        // Phase 1h: audit credential failures for known users (unknown emails
        // have no tenant to attribute the event to, so they are not logged).
        if (!user || !user.isActive || !(await verifyPassword(password, user.passwordHash))) {
          if (user?.tenantId) {
            await writeAudit({
              tenantId: user.tenantId,
              actorId: user.id,
              actorName: user.name,
              action: "auth.login.failed",
              entityType: "user",
              entityId: user.id,
              details: { reason: !user.isActive ? "deactivated" : "bad_credentials" },
            });
          }
          return null;
        }

        // Phase 1f: enforce TOTP when enrolled (and the feature is on).
        if (user.mfaEnabledAt && totpMfaEnabled() && !verifyTotp(user.mfaSecret, totpCode ?? "")) {
          if (user.tenantId) {
            await writeAudit({
              tenantId: user.tenantId,
              actorId: user.id,
              actorName: user.name,
              action: "auth.mfa.failed",
              entityType: "user",
              entityId: user.id,
              details: {},
            });
          }
          return null;
        }

        if (user.tenantId) {
          await writeAudit({
            tenantId: user.tenantId,
            actorId: user.id,
            actorName: user.name,
            action: "auth.login.success",
            entityType: "user",
            entityId: user.id,
            details: { method: "credentials", mfa: Boolean(user.mfaEnabledAt) },
          });
        }

        return {
          id: user.id,
          tenantId: user.tenantId ?? "",
          role: user.role,
          name: user.name,
          email: user.email,
        };
      },
    }),
    // Phase 1f: Microsoft Entra ID (only registered when configured).
    ...(entraIdEnabled() ? [entraIdProvider()] : []),
  ],
  callbacks: {
    /**
     * Entra ID access policy: only existing, active DeskNaija users whose
     * email matches an Entra account may sign in. No auto-provisioning.
     */
    async signIn({ user, account }) {
      if (account?.provider !== "entra-id") return true;
      const email = (user?.email ?? "").toLowerCase();
      if (!email) return "/login?error=SSOAccessDenied";
      const [appUser] = await db
        .select({ id: users.id, isActive: users.isActive, tenantId: users.tenantId, name: users.name })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      // Phase 1h: audit SSO outcomes for known users.
      if (appUser?.tenantId) {
        await writeAudit({
          tenantId: appUser.tenantId,
          actorId: appUser.id,
          actorName: appUser.name,
          action: appUser.isActive ? "auth.sso_login" : "auth.sso_denied",
          entityType: "user",
          entityId: appUser.id,
          details: { provider: "entra-id", reason: appUser.isActive ? undefined : "deactivated" },
        });
      }
      if (!appUser || !appUser.isActive) return "/login?error=SSOAccessDenied";
      return true;
    },
    async jwt({ token, user }) {
      // The Entra profile callback already maps the identity onto the app
      // user (id/tenantId/role), so both providers land here identically.
      if (user) {
        token.id = user.id;
        token.tenantId = user.tenantId;
        token.role = user.role;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id;
        session.user.tenantId = token.tenantId;
        session.user.role = token.role;
      }
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET ?? "dev-secret-change-me-in-production",
};
