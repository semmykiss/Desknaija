import { requirePermission } from "@/lib/authz/actor";
import { db } from "@/lib/db";
import { tenants, tags, emailLog, users } from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getSettings } from "@/lib/settings";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import {
  FEATURE_FLAGS,
  isFeatureEnabled,
  type FeatureFlag,
} from "@/lib/features";
import { totpMfaEnabled } from "@/lib/auth/options";
import { encryptionConfigured } from "@/lib/crypto/secrets";
import { listChannelConnections } from "@/lib/services/channels";
import { listPendingSocialOAuth } from "@/lib/services/social-oauth";
import {
  listPendingWhatsAppSignups,
  whatsAppEmbeddedSignupStatus,
} from "@/lib/services/whatsapp-signup";
import {
  getEmailOAuthProviderStatus,
  getSocialOAuthProviderStatus,
} from "@/lib/services/provider-apps";
import { listWebhooks } from "@/lib/services/webhooks";
import { listApiKeys } from "@/lib/services/api-keys";
import { listScimTokens } from "@/lib/services/scim-tokens";
import { isSmtpConfigured } from "@/lib/email-smtp";
import { SettingsManager } from "@/components/settings-manager";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    social?: string;
    socialError?: string;
    whatsapp?: string;
    whatsappSignup?: string;
    whatsappError?: string;
    email?: string;
    emailError?: string;
  }>;
}) {
  const callbackParams = await searchParams;
  const actor = await requirePermission("settings.view");
  const canManageSettings =
    hasPermission(actor, "settings.manage") &&
    hasTenantScope(actor, "settings.manage");
  const canViewEmailLog = hasTenantScope(actor, "settings.view");

  const tenantId = actor.tenantId;
  const [tenantRows, meRows, tagRows, logRows] = await Promise.all([
    db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1),
    db.select().from(users).where(eq(users.id, actor.userId)).limit(1),
    db
      .select()
      .from(tags)
      .where(eq(tags.tenantId, tenantId))
      .orderBy(tags.name),
    canViewEmailLog
      ? db
          .select()
          .from(emailLog)
          .where(eq(emailLog.tenantId, tenantId))
          .orderBy(desc(emailLog.createdAt))
          .limit(60)
      : Promise.resolve([]),
  ]);
  const tenant = tenantRows[0];
  const me = meRows[0];
  const settings = getSettings(tenant?.settings);

  // Channel connections are loaded when either channel flag is on
  // and the actor may view them; a disabled flag must not break the settings page.
  const socialChannelsEnabled = isFeatureEnabled(
    "socialChannels",
    tenant?.settings,
  );
  const smsEnabled = isFeatureEnabled("sms", tenant?.settings);
  const channelsEnabled =
    isFeatureEnabled("emailGraph", tenant?.settings) ||
    isFeatureEnabled("emailInbound", tenant?.settings) ||
    socialChannelsEnabled ||
    smsEnabled;
  const canManageChannels =
    hasPermission(actor, "channel.manage") &&
    hasTenantScope(actor, "channel.manage");
  const webhooksEnabled = isFeatureEnabled("webhooks", tenant?.settings);
  const canManageWebhooks =
    hasPermission(actor, "webhook.manage") &&
    hasTenantScope(actor, "webhook.manage");
  // same pattern for public REST API keys.
  const restApiEnabled = isFeatureEnabled("restApi", tenant?.settings);
  const canManageApiKeys =
    hasPermission(actor, "apikey.manage") &&
    hasTenantScope(actor, "apikey.manage");
  // same pattern for SCIM provisioning tokens.
  const scimEnabled = isFeatureEnabled("scim", tenant?.settings);
  const canManageScimTokens =
    hasPermission(actor, "scim.manage") &&
    hasTenantScope(actor, "scim.manage");

  const [socialOAuthConfigured, emailOAuthConfigured] = await Promise.all([
    getSocialOAuthProviderStatus(),
    getEmailOAuthProviderStatus(),
  ]);

  // Load every settings tab's optional data in one batch. These depend only on
  // the tenant/actor already resolved above, so awaiting them one after another
  // was adding several serialised round trips to every settings page view.
  const whatsappEnabled = isFeatureEnabled("whatsapp", tenant?.settings);
  const [
    channels,
    pendingSocial,
    webhooks,
    apiKeys,
    scimTokens,
    pendingWhatsAppSignups,
  ] = await Promise.all([
    channelsEnabled && hasPermission(actor, "channel.view")
      ? listChannelConnections(actor).catch(() => [])
      : Promise.resolve([]),
    channelsEnabled && canManageChannels
      ? listPendingSocialOAuth(actor).catch(() => [])
      : Promise.resolve([]),
    webhooksEnabled && hasPermission(actor, "webhook.view")
      ? listWebhooks(actor).catch(() => [])
      : Promise.resolve([]),
    restApiEnabled && hasPermission(actor, "apikey.view")
      ? listApiKeys(actor).catch(() => [])
      : Promise.resolve([]),
    scimEnabled && hasPermission(actor, "scim.view")
      ? listScimTokens(actor).catch(() => [])
      : Promise.resolve([]),
    whatsappEnabled && canManageChannels
      ? listPendingWhatsAppSignups(actor).catch(() => [])
      : Promise.resolve([]),
  ]);
  const embeddedSignup = whatsAppEmbeddedSignupStatus();

  // Outbound email: delivery mode hint for the Email tab. Graph takes priority
  // over SMTP, then Resend, when configured.
  const graphConnected =
    isFeatureEnabled("emailGraph", tenant?.settings) &&
    channels.some((c) => c.type === "email_graph" && c.status === "active");
  const smtpConfigured =
    channels.some((c) => c.type === "smtp" && c.status === "active") ||
    isSmtpConfigured();
  const resendConfigured = Boolean(
    process.env.RESEND_API_KEY &&
    !process.env.RESEND_API_KEY.startsWith("re_placeholder"),
  );

  // Per-tenant kill switches. Tenant settings hold the intended value; an env
  // override (FEATURE_*) wins at runtime and is surfaced as envForced.
  const tenantFeatures =
    (tenant?.settings as { features?: Record<string, unknown> } | null)
      ?.features ?? {};
  const modules = (Object.keys(FEATURE_FLAGS) as FeatureFlag[]).map((flag) => {
    const envVar = FEATURE_FLAGS[flag].env;
    return {
      flag,
      description: FEATURE_FLAGS[flag].description,
      envVar,
      enabled: tenantFeatures[flag] === true,
      envForced: Boolean(process.env[envVar]),
      effective: isFeatureEnabled(flag, tenant?.settings),
    };
  });

  return (
    <SettingsManager
      isAdmin={canManageSettings}
      tenant={{
        name: tenant?.name ?? "",
        slug: tenant?.slug ?? "",
        plan: tenant?.plan ?? "free",
        portal: settings.portal ?? {},
      }}
      sla={settings.sla}
      slaMonitorEnabled={isFeatureEnabled("slaMonitor", tenant?.settings)}
      mfaFeatureEnabled={totpMfaEnabled()}
      mfaEnabled={Boolean(me?.mfaEnabledAt)}
      profile={{
        name: me?.name ?? "",
        email: me?.email ?? "",
        title: me?.title ?? "",
        role: me?.role ?? actor.legacyRole,
      }}
      tags={tagRows.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
      emailLog={logRows.map((l) => ({
        id: l.id,
        to: l.to,
        subject: l.subject,
        body: l.body,
        kind: l.kind,
        status: l.status,
        error: l.error,
        createdAt: new Date(l.createdAt).toISOString(),
      }))}
      emailConfig={{
        fromName: settings.email.fromName ?? "",
        fromEmail: settings.email.fromEmail ?? "",
        supportEmail: settings.portal?.supportEmail ?? "",
        notifications: settings.email.notifications,
        envFrom:
          process.env.EMAIL_FROM ??
          "DeskNaija Support <support@desknaija.demo>",
        graphConnected,
        smtpConfigured,
        resendConfigured,
      }}
      channelsEnabled={channelsEnabled}
      channels={channels}
      canManageChannels={canManageChannels}
      encryptionReady={encryptionConfigured()}
      pendingSocial={pendingSocial}
      socialOAuthConfigured={socialOAuthConfigured}
      emailOAuthConfigured={emailOAuthConfigured}
      socialChannelsEnabled={socialChannelsEnabled}
      smsEnabled={smsEnabled}
      socialCallback={{
        connected: callbackParams.social === "connected",
        error:
          typeof callbackParams.socialError === "string"
            ? callbackParams.socialError.slice(0, 300)
            : "",
      }}
      emailCallback={{
        connected: callbackParams.email === "connected",
        error:
          typeof callbackParams.emailError === "string"
            ? callbackParams.emailError.slice(0, 300)
            : "",
      }}
      webhooksEnabled={webhooksEnabled}
      webhooks={webhooks}
      canManageWebhooks={canManageWebhooks}
      restApiEnabled={restApiEnabled}
      apiKeys={apiKeys}
      canManageApiKeys={canManageApiKeys}
      scimEnabled={scimEnabled}
      scimTokens={scimTokens}
      canManageScimTokens={canManageScimTokens}
      scimBaseUrl={`${(process.env.NEXTAUTH_URL ?? "http://localhost:3000").replace(/\/$/, "")}/api/scim/v2`}
      modules={modules}
      liveChatEnabled={isFeatureEnabled("liveChat", tenant?.settings)}
      widget={settings.widget ?? {}}
      widgetScriptUrl={`${(process.env.NEXTAUTH_URL ?? "http://localhost:3000").replace(/\/$/, "")}/widget.js`}
      whatsapp={{
        assignment: settings.whatsapp.assignment,
        businessHours: settings.whatsapp.businessHours,
        afterHoursMessage: settings.whatsapp.afterHoursMessage,
        afterHoursAutoReply: settings.whatsapp.afterHoursAutoReply,
        bot: settings.whatsapp.bot,
        retention: settings.whatsapp.retention,
      }}
      whatsappEnabled={whatsappEnabled}
      pendingWhatsAppSignups={pendingWhatsAppSignups}
      embeddedSignupConfigured={embeddedSignup}
      whatsappCallback={{
        connected: callbackParams.whatsapp === "connected",
        pendingId:
          typeof callbackParams.whatsappSignup === "string"
            ? callbackParams.whatsappSignup.slice(0, 64)
            : "",
        error:
          typeof callbackParams.whatsappError === "string"
            ? callbackParams.whatsappError.slice(0, 300)
            : "",
      }}
    />
  );
}

