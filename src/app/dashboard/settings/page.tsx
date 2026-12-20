import { requirePermission } from "@/lib/authz/actor";
import { db } from "@/lib/db";
import { tenants, tags, emailLog, users } from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getSettings } from "@/lib/settings";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { FEATURE_FLAGS, isFeatureEnabled, type FeatureFlag } from "@/lib/features";
import { totpMfaEnabled } from "@/lib/auth/options";
import { encryptionConfigured } from "@/lib/crypto/secrets";
import { listChannelConnections } from "@/lib/services/channels";
import { listWebhooks } from "@/lib/services/webhooks";
import { listApiKeys } from "@/lib/services/api-keys";
import { SettingsManager } from "@/components/settings-manager";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const actor = await requirePermission("settings.view");
  const canManageSettings = hasPermission(actor, "settings.manage") && hasTenantScope(actor, "settings.manage");
  const canViewEmailLog = hasTenantScope(actor, "settings.view");

  const tenantId = actor.tenantId;
  const [tenantRows, meRows, tagRows, logRows] = await Promise.all([
    db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1),
    db.select().from(users).where(eq(users.id, actor.userId)).limit(1),
    db.select().from(tags).where(eq(tags.tenantId, tenantId)).orderBy(tags.name),
    canViewEmailLog
      ? db.select().from(emailLog).where(eq(emailLog.tenantId, tenantId)).orderBy(desc(emailLog.createdAt)).limit(60)
      : Promise.resolve([]),
  ]);
  const tenant = tenantRows[0];
  const me = meRows[0];
  const settings = getSettings(tenant?.settings);

  // Phase 2a/2i: channel connections are loaded when either channel flag is on
  // and the actor may view them; a disabled flag must not break the settings page.
  const channelsEnabled =
    isFeatureEnabled("emailGraph", tenant?.settings) || isFeatureEnabled("emailInbound", tenant?.settings);
  const channels =
    channelsEnabled && hasPermission(actor, "channel.view")
      ? await listChannelConnections(actor).catch(() => [])
      : [];
  const canManageChannels = hasPermission(actor, "channel.manage") && hasTenantScope(actor, "channel.manage");

  // Phase 2b: same pattern for outbound webhooks.
  const webhooksEnabled = isFeatureEnabled("webhooks", tenant?.settings);
  const webhooks =
    webhooksEnabled && hasPermission(actor, "webhook.view")
      ? await listWebhooks(actor).catch(() => [])
      : [];
  const canManageWebhooks = hasPermission(actor, "webhook.manage") && hasTenantScope(actor, "webhook.manage");

  // Phase 2c: same pattern for public REST API keys.
  const restApiEnabled = isFeatureEnabled("restApi", tenant?.settings);
  const apiKeys =
    restApiEnabled && hasPermission(actor, "apikey.view")
      ? await listApiKeys(actor).catch(() => [])
      : [];
  const canManageApiKeys = hasPermission(actor, "apikey.manage") && hasTenantScope(actor, "apikey.manage");

  // Outbound email: delivery mode hint for the Email tab. Graph takes priority
  // over Resend when an active Graph mailbox is connected and the flag is on.
  const graphConnected =
    isFeatureEnabled("emailGraph", tenant?.settings) &&
    channels.some((c) => c.type === "email_graph" && c.status === "active");
  const resendConfigured = Boolean(
    process.env.RESEND_API_KEY && !process.env.RESEND_API_KEY.startsWith("re_placeholder")
  );

  // Per-tenant kill switches. Tenant settings hold the intended value; an env
  // override (FEATURE_*) wins at runtime and is surfaced as envForced.
  const tenantFeatures = ((tenant?.settings as { features?: Record<string, unknown> } | null)?.features ?? {});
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
      tenant={{ name: tenant?.name ?? "", slug: tenant?.slug ?? "", plan: tenant?.plan ?? "free", portal: settings.portal ?? {} }}
      sla={settings.sla}
      slaMonitorEnabled={isFeatureEnabled("slaMonitor", tenant?.settings)}
      mfaFeatureEnabled={totpMfaEnabled()}
      mfaEnabled={Boolean(me?.mfaEnabledAt)}
      profile={{ name: me?.name ?? "", email: me?.email ?? "", title: me?.title ?? "", role: me?.role ?? actor.legacyRole }}
      tags={tagRows.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
      emailLog={logRows.map((l) => ({
        id: l.id, to: l.to, subject: l.subject, body: l.body, kind: l.kind, status: l.status,
        error: l.error, createdAt: new Date(l.createdAt).toISOString(),
      }))}
      emailConfig={{
        fromName: settings.email.fromName ?? "",
        fromEmail: settings.email.fromEmail ?? "",
        supportEmail: settings.portal?.supportEmail ?? "",
        notifications: settings.email.notifications,
        envFrom: process.env.EMAIL_FROM ?? "DeskNaija Support <support@desknaija.demo>",
        graphConnected,
        resendConfigured,
      }}
      channelsEnabled={channelsEnabled}
      channels={channels}
      canManageChannels={canManageChannels}
      encryptionReady={encryptionConfigured()}
      webhooksEnabled={webhooksEnabled}
      webhooks={webhooks}
      canManageWebhooks={canManageWebhooks}
      restApiEnabled={restApiEnabled}
      apiKeys={apiKeys}
      canManageApiKeys={canManageApiKeys}
      modules={modules}
      liveChatEnabled={isFeatureEnabled("liveChat", tenant?.settings)}
      widget={settings.widget ?? {}}
      widgetScriptUrl={`${(process.env.NEXTAUTH_URL ?? "http://localhost:3000").replace(/\/$/, "")}/widget.js`}
    />
  );
}
