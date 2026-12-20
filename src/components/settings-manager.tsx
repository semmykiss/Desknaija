"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/page-header";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import { MfaSecurityCard } from "@/components/mfa-security-card";
import { ChannelsManager, type ChannelRow } from "@/components/channels-manager";
import { WebhooksManager, type WebhookRow } from "@/components/webhooks-manager";
import { ApiKeysManager, type ApiKeyRow } from "@/components/api-keys-manager";
import { Building2, UserCircle2, Tags, Mail, Inbox, Plus, Trash2, Loader2, Save, Timer, ChevronRight, Webhook, KeyRound, Settings, Puzzle } from "lucide-react";

type Tag = { id: string; name: string; color: string };
type LogItem = { id: string; to: string; subject: string; body: string; kind: string; status: string; error: string | null; createdAt: string };
export type ModuleFlag = {
  flag: string;
  description: string;
  envVar: string;
  enabled: boolean;
  envForced: boolean;
  effective: boolean;
};

const TABS = [
  { id: "profile", label: "My profile", icon: UserCircle2 },
  { id: "workspace", label: "Workspace", icon: Building2, admin: true },
  { id: "modules", label: "Modules", icon: Puzzle, admin: true },
  { id: "channels", label: "Channels", icon: Inbox, admin: true },
  { id: "webhooks", label: "Webhooks", icon: Webhook, admin: true },
  { id: "api-keys", label: "API keys", icon: KeyRound, admin: true },
  { id: "tags", label: "Tags", icon: Tags, admin: true },
  { id: "email", label: "Email outbox", icon: Mail, admin: true },
] as const;

const STATUS_STYLE: Record<string, string> = {
  sent: "bg-success/15 text-success",
  stub: "bg-warning/15 text-warning",
  failed: "bg-destructive/10 text-destructive",
};

const KIND_LABELS: Record<string, string> = {
  notification: "Notification", reply: "Reply", acknowledgement: "Auto-ack", csat: "CSAT survey",
  invite: "Invite", password_reset: "Password reset",
};

export function SettingsManager({
  isAdmin, tenant, profile, tags, emailLog, sla, slaMonitorEnabled, mfaFeatureEnabled, mfaEnabled,
  channelsEnabled = false, channels = [], canManageChannels = false, encryptionReady = false,
  webhooksEnabled = false, webhooks = [], canManageWebhooks = false,
  restApiEnabled = false, apiKeys = [], canManageApiKeys = false,
  modules = [],
}: {
  isAdmin: boolean;
  tenant: { name: string; slug: string; plan: string; portal: { welcome?: string; supportEmail?: string } };
  profile: { name: string; email: string; title: string; role: string };
  tags: Tag[];
  emailLog: LogItem[];
  sla?: { warningsEnabled: boolean; atRiskPercent: number; escalateToManagers: boolean };
  slaMonitorEnabled?: boolean;
  mfaFeatureEnabled?: boolean;
  mfaEnabled?: boolean;
  channelsEnabled?: boolean;
  channels?: ChannelRow[];
  canManageChannels?: boolean;
  encryptionReady?: boolean;
  webhooksEnabled?: boolean;
  webhooks?: WebhookRow[];
  canManageWebhooks?: boolean;
  restApiEnabled?: boolean;
  apiKeys?: ApiKeyRow[];
  canManageApiKeys?: boolean;
  modules?: ModuleFlag[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<string>("profile");
  const visibleTabs = TABS.filter(
    (t) =>
      (!("admin" in t && t.admin) || isAdmin) &&
      (t.id !== "channels" || channelsEnabled) &&
      (t.id !== "webhooks" || webhooksEnabled) &&
      (t.id !== "api-keys" || restApiEnabled)
  );

  // Workspace
  const [workspace, setWorkspace] = useState({ name: tenant.name, welcome: tenant.portal.welcome ?? "", supportEmail: tenant.portal.supportEmail ?? "" });
  // SLA monitor (Phase 1a)
  const [slaForm, setSlaForm] = useState({
    warningsEnabled: sla?.warningsEnabled ?? true,
    atRiskPercent: Math.round((sla?.atRiskPercent ?? 0.25) * 100),
    escalateToManagers: sla?.escalateToManagers ?? true,
  });
  // Profile
  const [prof, setProf] = useState({ name: profile.name, title: profile.title, currentPassword: "", newPassword: "" });
  // Tags
  const [newTag, setNewTag] = useState({ name: "", color: "#0f8a9e" });
  // Status
  const [busy, setBusy] = useState("");
  const [flash, setFlash] = useState<{ tab: string; message: string; ok: boolean } | null>(null);
  const [openLog, setOpenLog] = useState<string | null>(null);

  function notify(tabId: string, message: string, ok = true) {
    setFlash({ tab: tabId, message, ok });
    setTimeout(() => setFlash((f) => (f?.message === message ? null : f)), 4000);
  }

  async function saveWorkspace(e: React.FormEvent) {
    e.preventDefault();
    setBusy("workspace");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: { name: workspace.name, portal: { welcome: workspace.welcome, supportEmail: workspace.supportEmail } },
      });
      notify("workspace", "Workspace settings saved.");
      router.refresh();
    } catch (e: any) {
      notify("workspace", e.message ?? "Save failed", false);
    } finally {
      setBusy("");
    }
  }

  async function saveSla(e: React.FormEvent) {
    e.preventDefault();
    setBusy("sla");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: {
          sla: {
            warningsEnabled: slaForm.warningsEnabled,
            atRiskPercent: Math.min(1, Math.max(0.05, slaForm.atRiskPercent / 100)),
            escalateToManagers: slaForm.escalateToManagers,
          },
        },
      });
      notify("workspace", "SLA monitoring settings saved.");
      router.refresh();
    } catch (e: any) {
      notify("workspace", e.message ?? "Save failed", false);
    } finally {
      setBusy("");
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (prof.newPassword && prof.newPassword.length < 8) return notify("profile", "New password must be at least 8 characters.", false);
    setBusy("profile");
    try {
      await api("/api/profile", {
        method: "PATCH",
        body: {
          name: prof.name,
          title: prof.title || null,
          ...(prof.newPassword ? { currentPassword: prof.currentPassword, newPassword: prof.newPassword } : {}),
        },
      });
      setProf({ ...prof, currentPassword: "", newPassword: "" });
      notify("profile", "Profile updated.");
      router.refresh();
    } catch (e: any) {
      notify("profile", e.message ?? "Update failed", false);
    } finally {
      setBusy("");
    }
  }

  async function addTag(e: React.FormEvent) {
    e.preventDefault();
    if (!newTag.name.trim()) return;
    setBusy("tag-new");
    try {
      await api("/api/manage/tags", { method: "POST", body: { name: newTag.name.trim().toLowerCase(), color: newTag.color } });
      setNewTag({ name: "", color: "#0f8a9e" });
      notify("tags", "Tag added.");
      router.refresh();
    } catch (e: any) {
      notify("tags", e.message ?? "Could not add tag", false);
    } finally {
      setBusy("");
    }
  }

  async function removeTag(id: string) {
    setBusy(id);
    try {
      await api(`/api/manage/tags/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function toggleModule(flag: string, next: boolean) {
    setBusy("module:" + flag);
    try {
      await api("/api/settings", { method: "PATCH", body: { features: { [flag]: next } } });
      notify("modules", `${flag} ${next ? "enabled" : "disabled"} for this workspace.`);
      router.refresh();
    } catch (e: any) {
      notify("modules", e.message ?? "Could not update module", false);
    } finally {
      setBusy("");
    }
  }

  const flashFor = (tabId: string) =>
    flash?.tab === tabId ? (
      <p className={cn("rounded-md px-3 py-2 text-sm", flash.ok ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive")}>{flash.message}</p>
    ) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Your profile, workspace details, channels, integrations and outbound email."
        icon={<Settings className="h-5 w-5" />}
      />

      <div className="scrollbar-thin -mx-1 flex gap-1 overflow-x-auto rounded-xl border border-border/70 bg-card p-1 shadow-xs" role="tablist" aria-label="Settings sections">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
              tab === t.id
                ? "bg-primary/10 text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.15)]"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            )}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      {tab === "profile" && (
        <div className="grid gap-6 lg:grid-cols-3">
          {mfaFeatureEnabled && <MfaSecurityCard initialEnabled={Boolean(mfaEnabled)} featureEnabled />}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>My profile</CardTitle>
              <CardDescription>Signed in as {profile.email} · <span className="capitalize">{profile.role}</span></CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={saveProfile} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="p-name">Full name</Label>
                    <Input id="p-name" value={prof.name} onChange={(e) => setProf({ ...prof, name: e.target.value })} required />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="p-title">Job title</Label>
                    <Input id="p-title" value={prof.title} onChange={(e) => setProf({ ...prof, title: e.target.value })} placeholder="e.g. Support Lead" />
                  </div>
                </div>
                <div className="border-t pt-4">
                  <p className="mb-3 text-sm font-medium">Change password</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="p-cur">Current password</Label>
                      <Input id="p-cur" type="password" value={prof.currentPassword} onChange={(e) => setProf({ ...prof, currentPassword: e.target.value })} autoComplete="current-password" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="p-new">New password</Label>
                      <Input id="p-new" type="password" value={prof.newPassword} onChange={(e) => setProf({ ...prof, newPassword: e.target.value })} placeholder="At least 8 characters" autoComplete="new-password" />
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">Leave these blank to keep your current password.</p>
                </div>
                {flashFor("profile")}
                <div className="flex justify-end">
                  <Button type="submit" variant="brand" disabled={busy === "profile"}>
                    {busy === "profile" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save profile
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
          <Card className="h-fit">
            <CardHeader><CardTitle className="text-base">Quick links</CardTitle></CardHeader>
            <CardContent className="space-y-1 p-3">
              {isAdmin && (
                <Link href="/dashboard/sla" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-muted/40">
                  <Timer className="h-4 w-4 text-primary" /> SLA & business hours <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
                </Link>
              )}
              {isAdmin && (
                <Link href="/dashboard/agents" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-muted/40">
                  <UserCircle2 className="h-4 w-4 text-primary" /> Agents & teams <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
                </Link>
              )}
              <Link href="/dashboard/automations" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-muted/40">
                <Building2 className="h-4 w-4 text-primary" /> Automations <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
              </Link>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "workspace" && isAdmin && (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle>Workspace</CardTitle>
            <CardDescription>Organization details and customer portal text. Slug: <code className="rounded bg-muted px-1">{tenant.slug}</code> · Plan: <span className="capitalize">{tenant.plan}</span></CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveWorkspace} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="w-name">Workspace name</Label>
                <Input id="w-name" value={workspace.name} onChange={(e) => setWorkspace({ ...workspace, name: e.target.value })} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="w-email">Support email shown in portal</Label>
                <Input id="w-email" type="email" value={workspace.supportEmail} onChange={(e) => setWorkspace({ ...workspace, supportEmail: e.target.value })} placeholder="support@yourcompany.ng" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="w-welcome">Portal welcome message</Label>
                <Textarea id="w-welcome" value={workspace.welcome} onChange={(e) => setWorkspace({ ...workspace, welcome: e.target.value })} rows={3} placeholder="Welcome! How can we help today?" />
              </div>
              {flashFor("workspace")}
              <div className="flex justify-end">
                <Button type="submit" variant="brand" disabled={busy === "workspace"}>
                  {busy === "workspace" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save workspace
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {tab === "workspace" && isAdmin && (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Timer className="h-4 w-4" /> SLA monitoring</CardTitle>
            <CardDescription>
              Warnings and escalations run from the SLA cron job. Each warning or breach is announced to the
              assignee and followers exactly once (idempotent via the alert ledger).
              {!slaMonitorEnabled && (
                <span className="mt-1 block text-warning">
                  The <code className="rounded bg-warning/15 px-1">slaMonitor</code> feature flag is currently off for this
                  workspace — alerts will not fire until it is enabled.
                </span>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveSla} className="space-y-4">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={slaForm.warningsEnabled}
                  onChange={(e) => setSlaForm({ ...slaForm, warningsEnabled: e.target.checked })}
                />
                Send SLA warnings and breach alerts
              </label>
              <div className="space-y-1.5">
                <Label htmlFor="sla-risk">At-risk threshold (% of the SLA window remaining)</Label>
                <Input
                  id="sla-risk"
                  type="number"
                  min={5}
                  max={100}
                  value={slaForm.atRiskPercent}
                  onChange={(e) => setSlaForm({ ...slaForm, atRiskPercent: Number(e.target.value) })}
                  className="w-32"
                />
                <p className="text-xs text-muted-foreground">
                  The warning fires when this much (or less) of the first-response or resolution window is left. Default 25%.
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={slaForm.escalateToManagers}
                  onChange={(e) => setSlaForm({ ...slaForm, escalateToManagers: e.target.checked })}
                />
                Escalate breaches to managers (everyone with tenant-wide ticket assignment rights)
              </label>
              {flashFor("workspace")}
              <div className="flex justify-end">
                <Button type="submit" variant="outline" disabled={busy === "sla"}>
                  {busy === "sla" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save SLA settings
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {tab === "modules" && isAdmin && (
        <Card className="max-w-3xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Puzzle className="h-4 w-4" /> Workspace modules</CardTitle>
            <CardDescription>
              Feature flags are off by default. Turn a module on to unlock its pages and API routes for everyone in
              this workspace. Changes are audited and take effect on refresh; turning one off is an instant rollback.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {flash && flash.tab === "modules" && <div className="px-4 pt-4">{flashFor("modules")}</div>}
            <ul className="divide-y">
              {modules.map((m) => {
                const on = m.envForced ? m.effective : m.enabled;
                const pending = busy === "module:" + m.flag;
                return (
                  <li key={m.flag} className="flex items-start gap-4 px-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        <code className="rounded bg-muted px-1.5 py-0.5 text-[12px]">{m.flag}</code>
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", on ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>
                          {on ? "On" : "Off"}
                        </span>
                        {m.envForced && (
                          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] text-warning" title={`${m.envVar} is set in the environment and overrides the workspace toggle`}>
                            env override ({m.envVar})
                          </span>
                        )}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">{m.description}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={`Toggle ${m.flag}`}
                      disabled={m.envForced || pending}
                      onClick={() => toggleModule(m.flag, !m.enabled)}
                      className={cn(
                        "relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50",
                        on ? "border-primary bg-primary" : "border-border bg-muted"
                      )}
                    >
                      <span className={cn("inline-block h-4 w-4 rounded-full bg-white shadow transition-transform", on ? "translate-x-6" : "translate-x-1", pending && "animate-pulse")} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      {tab === "tags" && isAdmin && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Tags</CardTitle>
              <CardDescription>Reusable labels for categorising and filtering tickets.</CardDescription>
            </CardHeader>
            <CardContent>
              {tags.length === 0 && <p className="text-sm text-muted-foreground">No tags yet.</p>}
              <div className="flex flex-wrap gap-2">
                {tags.map((t) => (
                  <span key={t.id} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.color }} />
                    {t.name}
                    <button onClick={() => removeTag(t.id)} disabled={busy === t.id} className="ml-1 text-muted-foreground hover:text-destructive" title="Delete tag"><Trash2 className="h-3.5 w-3.5" /></button>
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">New tag</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={addTag} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="t-name">Name</Label>
                  <Input id="t-name" value={newTag.name} onChange={(e) => setNewTag({ ...newTag, name: e.target.value })} placeholder="vip" required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="t-color">Colour</Label>
                  <div className="flex items-center gap-2">
                    <input id="t-color" type="color" value={newTag.color} onChange={(e) => setNewTag({ ...newTag, color: e.target.value })} className="h-9 w-12 cursor-pointer rounded border" />
                    <span className="font-mono text-xs text-muted-foreground">{newTag.color}</span>
                  </div>
                </div>
                {flashFor("tags")}
                <Button type="submit" variant="outline" className="w-full" disabled={busy === "tag-new"}>
                  {busy === "tag-new" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add tag
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "channels" && isAdmin && channelsEnabled && (
        <ChannelsManager channels={channels} canManage={canManageChannels} encryptionReady={encryptionReady} />
      )}

      {tab === "webhooks" && isAdmin && webhooksEnabled && (
        <WebhooksManager webhooks={webhooks} canManage={canManageWebhooks} encryptionReady={encryptionReady} />
      )}

      {tab === "api-keys" && isAdmin && restApiEnabled && (
        <ApiKeysManager apiKeys={apiKeys} canManage={canManageApiKeys} />
      )}

      {tab === "email" && isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle>Email outbox</CardTitle>
            <CardDescription>
              Every outbound email is logged here. With a placeholder Resend key, messages are captured as <span className="font-medium">stub</span> instead of being delivered. Add a real <code className="rounded bg-muted px-1">RESEND_API_KEY</code> to send for real.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {emailLog.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">No emails yet. Reply to a ticket or resolve one to see messages here.</p>
            ) : (
              <div className="divide-y">
                {emailLog.map((l) => (
                  <div key={l.id}>
                    <button onClick={() => setOpenLog(openLog === l.id ? null : l.id)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-muted/40">
                      <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize", STATUS_STYLE[l.status] ?? "bg-muted text-muted-foreground")}>{l.status}</span>
                      <span className="hidden w-32 shrink-0 truncate rounded bg-muted px-2 py-0.5 text-center text-[11px] text-muted-foreground sm:inline">{KIND_LABELS[l.kind] ?? l.kind}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{l.subject}</span>
                        <span className="block truncate text-xs text-muted-foreground">To {l.to}</span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(l.createdAt)}</span>
                    </button>
                    {openLog === l.id && (
                      <div className="border-t bg-muted/40 px-5 py-4">
                        <p className="mb-1 text-xs font-medium text-muted-foreground">To: {l.to}</p>
                        <p className="mb-2 text-xs font-medium text-muted-foreground">Subject: {l.subject}</p>
                        {l.error && <p className="mb-2 text-xs text-destructive">Error: {l.error}</p>}
                        <pre className="whitespace-pre-wrap rounded-lg border bg-card p-3 font-sans text-sm text-foreground/80">{l.body}</pre>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
