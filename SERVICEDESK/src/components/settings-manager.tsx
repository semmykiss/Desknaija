"use client";

import { useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { PageHeader } from "@/components/page-header";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import { MfaSecurityCard } from "@/components/mfa-security-card";
import {
  ChannelsManager,
  type ChannelRow,
  type PendingSocialOAuth,
} from "@/components/channels-manager";
import {
  WebhooksManager,
  type WebhookRow,
} from "@/components/webhooks-manager";
import { ApiKeysManager, type ApiKeyRow } from "@/components/api-keys-manager";
import { ScimManager, type ScimTokenRow } from "@/components/scim-manager";
import {
  Building2,
  UserCircle2,
  Tags,
  Mail,
  Inbox,
  Plus,
  Trash2,
  Loader2,
  Save,
  Timer,
  ChevronRight,
  Webhook,
  KeyRound,
  Settings,
  Puzzle,
  MessageCircle,
  Send,
  ExternalLink,
  Palette,
  Network,
  Upload,
  Image as ImageIcon,
} from "lucide-react";
import {
  DEFAULT_PORTAL_ACCENT,
  isSafeBrandLogo,
  portalAccentStyle,
} from "@/lib/portal-shared";
import { WIDGET_BASE_STRINGS, WIDGET_LOCALES } from "@/lib/widget-i18n";

type Tag = { id: string; name: string; color: string };
type LogItem = {
  id: string;
  to: string;
  subject: string;
  body: string;
  kind: string;
  status: string;
  error: string | null;
  createdAt: string;
};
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
  { id: "livechat", label: "Live chat", icon: MessageCircle, admin: true },
  { id: "channels", label: "Channels", icon: Inbox, admin: true },
  { id: "webhooks", label: "Webhooks", icon: Webhook, admin: true },
  { id: "api-keys", label: "API keys", icon: KeyRound, admin: true },
  { id: "scim", label: "SCIM", icon: Network, admin: true },
  { id: "tags", label: "Tags", icon: Tags, admin: true },
  { id: "email", label: "Email", icon: Mail, admin: true },
] as const;

const STATUS_STYLE: Record<string, string> = {
  sent: "bg-success/15 text-success",
  stub: "bg-warning/15 text-warning",
  failed: "bg-destructive/10 text-destructive",
  skipped: "bg-muted text-muted-foreground",
};

const KIND_LABELS: Record<string, string> = {
  notification: "Notification",
  reply: "Reply",
  acknowledgement: "Auto-ack",
  csat: "CSAT survey",
  invite: "Invite",
  password_reset: "Password reset",
  agent_notification: "Agent alert",
  test: "Test email",
};

export type EmailConfig = {
  fromName: string;
  fromEmail: string;
  supportEmail: string;
  notifications: {
    enabled: boolean;
    replies: boolean;
    acknowledgements: boolean;
    csat: boolean;
    agentNotifications: boolean;
  };
  envFrom: string;
  graphConnected: boolean;
  smtpConfigured: boolean;
  resendConfigured: boolean;
};

const ALLOWED_LOGO_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

/**
 * Read an uploaded logo, downscale it in the browser to a small square-safe
 * raster and return a compact data URL (keeps the tenant settings document
 * small and avoids external storage).
 */
function readLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ALLOWED_LOGO_TYPES.has(file.type)) {
      reject(new Error("Use a PNG, JPEG, WebP or GIF image."));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error("Logo image must be 5 MB or smaller."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Could not read that image."));
      img.onload = () => {
        const max = 256;
        const scale = Math.min(
          1,
          max / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
        );
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(
          1,
          Math.round((img.naturalHeight || 1) * scale),
        );
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Could not process that image."));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        let out = canvas.toDataURL("image/png");
        if (out.length > 400_000) out = canvas.toDataURL("image/webp", 0.85);
        if (out.length > 400_000) out = canvas.toDataURL("image/jpeg", 0.85);
        if (out.length > 400_000) {
          reject(new Error("That image is too detailed. Try a simpler logo."));
          return;
        }
        resolve(out);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function SettingsManager({
  isAdmin,
  tenant,
  profile,
  tags,
  emailLog,
  sla,
  slaMonitorEnabled,
  mfaFeatureEnabled,
  mfaEnabled,
  channelsEnabled = false,
  channels = [],
  canManageChannels = false,
  encryptionReady = false,
  pendingSocial = [],
  socialOAuthConfigured,
  socialChannelsEnabled = false,
  socialCallback,
  webhooksEnabled = false,
  webhooks = [],
  canManageWebhooks = false,
  restApiEnabled = false,
  apiKeys = [],
  canManageApiKeys = false,
  scimEnabled = false,
  scimTokens = [],
  canManageScimTokens = false,
  scimBaseUrl = "",
  modules = [],
  liveChatEnabled = false,
  widget = {},
  widgetScriptUrl = "",
  emailConfig,
}: {
  isAdmin: boolean;
  tenant: {
    name: string;
    slug: string;
    plan: string;
    portal: {
      welcome?: string;
      supportEmail?: string;
      brandName?: string;
      tagline?: string;
      logoUrl?: string;
      accentColor?: string | null;
    };
  };
  profile: { name: string; email: string; title: string; role: string };
  tags: Tag[];
  emailLog: LogItem[];
  emailConfig?: EmailConfig;
  sla?: {
    warningsEnabled: boolean;
    atRiskPercent: number;
    escalateToManagers: boolean;
  };
  slaMonitorEnabled?: boolean;
  mfaFeatureEnabled?: boolean;
  mfaEnabled?: boolean;
  channelsEnabled?: boolean;
  channels?: ChannelRow[];
  canManageChannels?: boolean;
  encryptionReady?: boolean;
  pendingSocial?: PendingSocialOAuth[];
  socialOAuthConfigured?: Record<"facebook" | "instagram" | "x", boolean>;
  socialChannelsEnabled?: boolean;
  socialCallback?: { connected?: boolean; error?: string };
  webhooksEnabled?: boolean;
  webhooks?: WebhookRow[];
  canManageWebhooks?: boolean;
  restApiEnabled?: boolean;
  apiKeys?: ApiKeyRow[];
  canManageApiKeys?: boolean;
  scimEnabled?: boolean;
  scimTokens?: ScimTokenRow[];
  canManageScimTokens?: boolean;
  scimBaseUrl?: string;
  modules?: ModuleFlag[];
  liveChatEnabled?: boolean;
  widget?: {
    title?: string;
    greeting?: string;
    offlineMessage?: string;
    accentColor?: string | null;
    theme?: "light" | "dark" | "auto";
    position?: "bottom-right" | "bottom-left" | "top-right";
    proactiveEnabled?: boolean;
    defaultLocale?: string;
    enabledLocales?: string[];
    translations?: Record<string, Partial<Record<string, string>>>;
  };
  widgetScriptUrl?: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<string>("profile");
  const visibleTabs = TABS.filter(
    (t) =>
      (!("admin" in t && t.admin) || isAdmin) &&
      (t.id !== "channels" || channelsEnabled) &&
      (t.id !== "webhooks" || webhooksEnabled) &&
      (t.id !== "api-keys" || restApiEnabled) &&
      (t.id !== "scim" || scimEnabled) &&
      (t.id !== "livechat" || liveChatEnabled),
  );

  // Workspace + customer portal branding
  const [workspace, setWorkspace] = useState({
    name: tenant.name,
    welcome: tenant.portal.welcome ?? "",
    brandName: tenant.portal.brandName ?? "",
    tagline: tenant.portal.tagline ?? "",
    logoUrl: tenant.portal.logoUrl ?? "",
    accentColor: tenant.portal.accentColor ?? DEFAULT_PORTAL_ACCENT,
  });
  const previewName =
    workspace.brandName.trim() || workspace.name.trim() || tenant.name;
  const previewAccent = /^#[0-9a-fA-F]{6}$/.test(workspace.accentColor)
    ? workspace.accentColor
    : DEFAULT_PORTAL_ACCENT;
  const previewLogo = isSafeBrandLogo(workspace.logoUrl)
    ? workspace.logoUrl
    : null;
  const portalLink = `/portal?tenant=${encodeURIComponent(tenant.slug)}`;
  // Email delivery, sender, support address and notification switches
  const [emailForm, setEmailForm] = useState({
    fromName: emailConfig?.fromName ?? "",
    fromEmail: emailConfig?.fromEmail ?? "",
    supportEmail: emailConfig?.supportEmail ?? "",
    enabled: emailConfig?.notifications.enabled ?? true,
    replies: emailConfig?.notifications.replies ?? true,
    acknowledgements: emailConfig?.notifications.acknowledgements ?? true,
    csat: emailConfig?.notifications.csat ?? true,
    agentNotifications: emailConfig?.notifications.agentNotifications ?? false,
  });
  // Live chat widget
  const [widgetForm, setWidgetForm] = useState({
    title: widget.title ?? "Chat with us",
    greeting: widget.greeting ?? "Hi! How can we help?",
    offlineMessage:
      widget.offlineMessage ??
      "We're offline right now. Leave a message and we'll get back to you.",
    accentColor: widget.accentColor ?? "#4c1d95",
    theme: widget.theme ?? "auto",
    position: widget.position ?? "bottom-right",
    proactiveEnabled: widget.proactiveEnabled ?? true,
    defaultLocale: widget.defaultLocale ?? "en",
    enabledLocales: widget.enabledLocales ?? ["en"],
    translations: (widget.translations ?? {}) as Record<
      string,
      Partial<Record<string, string>>
    >,
  });
  // SLA monitor
  const [slaForm, setSlaForm] = useState({
    warningsEnabled: sla?.warningsEnabled ?? true,
    atRiskPercent: Math.round((sla?.atRiskPercent ?? 0.25) * 100),
    escalateToManagers: sla?.escalateToManagers ?? true,
  });
  // Profile
  const [prof, setProf] = useState({
    name: profile.name,
    title: profile.title,
    currentPassword: "",
    newPassword: "",
  });
  // Tags
  const [newTag, setNewTag] = useState({ name: "", color: "#4c1d95" });
  // Status
  const [busy, setBusy] = useState("");
  const [flash, setFlash] = useState<{
    tab: string;
    message: string;
    ok: boolean;
  } | null>(null);
  const [openLog, setOpenLog] = useState<string | null>(null);

  function notify(tabId: string, message: string, ok = true) {
    setFlash({ tab: tabId, message, ok });
    setTimeout(
      () => setFlash((f) => (f?.message === message ? null : f)),
      4000,
    );
  }

  async function handleLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy("logo");
    try {
      const dataUrl = await readLogoFile(file);
      setWorkspace((w) => ({ ...w, logoUrl: dataUrl }));
      notify("workspace", "Logo loaded. Save workspace to apply it.");
    } catch (err: any) {
      notify("workspace", err?.message ?? "Could not load that logo.", false);
    } finally {
      setBusy("");
      e.target.value = "";
    }
  }

  async function saveWorkspace(e: React.FormEvent) {
    e.preventDefault();
    setBusy("workspace");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: {
          name: workspace.name,
          portal: {
            welcome: workspace.welcome,
            brandName: workspace.brandName,
            tagline: workspace.tagline,
            logoUrl: workspace.logoUrl,
            accentColor: workspace.accentColor,
          },
        },
      });
      notify("workspace", "Workspace settings saved.");
      router.refresh();
    } catch (e: any) {
      notify("workspace", e.message ?? "Save failed", false);
    } finally {
      setBusy("");
    }
  }

  async function saveEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy("email");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: {
          email: {
            fromName: emailForm.fromName.trim(),
            fromEmail: emailForm.fromEmail.trim(),
            notifications: {
              enabled: emailForm.enabled,
              replies: emailForm.replies,
              acknowledgements: emailForm.acknowledgements,
              csat: emailForm.csat,
              agentNotifications: emailForm.agentNotifications,
            },
          },
          portal: { supportEmail: emailForm.supportEmail.trim() },
        },
      });
      notify("email", "Email settings saved.");
      router.refresh();
    } catch (e: any) {
      notify("email", e.message ?? "Save failed", false);
    } finally {
      setBusy("");
    }
  }

  async function sendTestEmail() {
    setBusy("email-test");
    try {
      const res = await api<{
        ok: boolean;
        to: string;
        status: string;
        provider: string | null;
        error: string | null;
      }>("/api/settings/test-email", { method: "POST" });
      if (res.status === "sent") {
        notify(
          "email",
          `Test email sent to ${res.to}${res.provider ? ` via ${res.provider}` : ""}.`,
        );
      } else if (res.status === "stub") {
        notify(
          "email",
          `Test email captured as a stub for ${res.to}. Configure SMTP, Resend or a Graph mailbox to deliver for real.`,
        );
      } else {
        notify(
          "email",
          `Test email failed${res.error ? `: ${res.error}` : ""}.`,
          false,
        );
      }
      router.refresh();
    } catch (e: any) {
      notify("email", e.message ?? "Could not send test email", false);
    } finally {
      setBusy("");
    }
  }

  async function saveWidget(e: React.FormEvent) {
    e.preventDefault();
    setBusy("widget");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: { widget: widgetForm },
      });
      notify("livechat", "Live chat widget settings saved.");
      router.refresh();
    } catch (e: any) {
      notify("livechat", e.message ?? "Save failed", false);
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
            atRiskPercent: Math.min(
              1,
              Math.max(0.05, slaForm.atRiskPercent / 100),
            ),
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
    if (prof.newPassword && prof.newPassword.length < 8)
      return notify(
        "profile",
        "New password must be at least 8 characters.",
        false,
      );
    setBusy("profile");
    try {
      await api("/api/profile", {
        method: "PATCH",
        body: {
          name: prof.name,
          title: prof.title || null,
          ...(prof.newPassword
            ? {
                currentPassword: prof.currentPassword,
                newPassword: prof.newPassword,
              }
            : {}),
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
      await api("/api/manage/tags", {
        method: "POST",
        body: { name: newTag.name.trim().toLowerCase(), color: newTag.color },
      });
      setNewTag({ name: "", color: "#4c1d95" });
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
      await api("/api/settings", {
        method: "PATCH",
        body: { features: { [flag]: next } },
      });
      notify(
        "modules",
        `${flag} ${next ? "enabled" : "disabled"} for this workspace.`,
      );
      router.refresh();
    } catch (e: any) {
      notify("modules", e.message ?? "Could not update module", false);
    } finally {
      setBusy("");
    }
  }

  const flashFor = (tabId: string) =>
    flash?.tab === tabId ? (
      <p
        className={cn(
          "rounded-md px-3 py-2 text-sm",
          flash.ok
            ? "bg-success/10 text-success"
            : "bg-destructive/10 text-destructive",
        )}
      >
        {flash.message}
      </p>
    ) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Your profile, workspace details, channels, integrations and outbound email."
        icon={<Settings className="h-5 w-5" />}
      />

      <div
        className="scrollbar-thin -mx-1 flex gap-1 overflow-x-auto rounded-xl border border-border/70 bg-card p-1"
        role="tablist"
        aria-label="Settings sections"
      >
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
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      {tab === "profile" && (
        <div className="grid gap-6 lg:grid-cols-3">
          {mfaFeatureEnabled && (
            <MfaSecurityCard
              initialEnabled={Boolean(mfaEnabled)}
              featureEnabled
            />
          )}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>My profile</CardTitle>
              <CardDescription>
                Signed in as {profile.email} ·{" "}
                <span className="capitalize">{profile.role}</span>
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={saveProfile} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="p-name">Full name</Label>
                    <Input
                      id="p-name"
                      value={prof.name}
                      onChange={(e) =>
                        setProf({ ...prof, name: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="p-title">Job title</Label>
                    <Input
                      id="p-title"
                      value={prof.title}
                      onChange={(e) =>
                        setProf({ ...prof, title: e.target.value })
                      }
                      placeholder="e.g. Support Lead"
                    />
                  </div>
                </div>
                <div className="border-t pt-4">
                  <p className="mb-3 text-sm font-medium">Change password</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="p-cur">Current password</Label>
                      <Input
                        id="p-cur"
                        type="password"
                        value={prof.currentPassword}
                        onChange={(e) =>
                          setProf({ ...prof, currentPassword: e.target.value })
                        }
                        autoComplete="current-password"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="p-new">New password</Label>
                      <Input
                        id="p-new"
                        type="password"
                        value={prof.newPassword}
                        onChange={(e) =>
                          setProf({ ...prof, newPassword: e.target.value })
                        }
                        placeholder="At least 8 characters"
                        autoComplete="new-password"
                      />
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Leave these blank to keep your current password.
                  </p>
                </div>
                {flashFor("profile")}
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="brand"
                    disabled={busy === "profile"}
                  >
                    {busy === "profile" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}{" "}
                    Save profile
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="text-base">Quick links</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 p-3">
              {isAdmin && (
                <Link
                  href="/dashboard/sla"
                  className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-muted/40"
                >
                  <Timer className="h-4 w-4 text-primary" /> SLA & business
                  hours{" "}
                  <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
                </Link>
              )}
              {isAdmin && (
                <Link
                  href="/dashboard/agents"
                  className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-muted/40"
                >
                  <UserCircle2 className="h-4 w-4 text-primary" /> Agents &
                  teams{" "}
                  <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
                </Link>
              )}
              <Link
                href="/dashboard/automations"
                className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-muted/40"
              >
                <Building2 className="h-4 w-4 text-primary" /> Automations{" "}
                <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
              </Link>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "workspace" && isAdmin && (
        <Card className="max-w-5xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Palette className="h-4 w-4" /> Workspace &amp; customer portal
            </CardTitle>
            <CardDescription>
              Organization details and the branding customers see on your public
              support portal. Slug:{""}
              <code className="rounded bg-muted px-1">{tenant.slug}</code> ·
              Plan:{""}
              <span className="capitalize">{tenant.plan}</span>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_290px]">
              <form onSubmit={saveWorkspace} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="w-name">Workspace name</Label>
                  <Input
                    id="w-name"
                    value={workspace.name}
                    onChange={(e) =>
                      setWorkspace({ ...workspace, name: e.target.value })
                    }
                    required
                    maxLength={200}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="w-brand">Portal brand name</Label>
                    <Input
                      id="w-brand"
                      value={workspace.brandName}
                      onChange={(e) =>
                        setWorkspace({
                          ...workspace,
                          brandName: e.target.value,
                        })
                      }
                      placeholder={workspace.name || tenant.name}
                      maxLength={120}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Defaults to the workspace name.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="w-tagline">Tagline</Label>
                    <Input
                      id="w-tagline"
                      value={workspace.tagline}
                      onChange={(e) =>
                        setWorkspace({ ...workspace, tagline: e.target.value })
                      }
                      placeholder="Customer support portal"
                      maxLength={200}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="w-logo">Logo URL</Label>
                  <Input
                    id="w-logo"
                    value={workspace.logoUrl}
                    onChange={(e) =>
                      setWorkspace({ ...workspace, logoUrl: e.target.value })
                    }
                    placeholder="https://cdn.example.com/logo.png or /logo.png"
                    maxLength={500}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Shown in the customer portal and the dashboard sidebar. Use
                    an https image URL or a path on this domain, or upload a
                    logo. Leave empty to use the default DeskNaija mark.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label
                      className={cn(
                        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium transition-colors hover:bg-muted focus-within:outline-none focus-within:ring-2 focus-within:ring-ring/40",
                        busy === "logo" && "pointer-events-none opacity-60",
                      )}
                    >
                      {busy === "logo" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      Upload logo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={handleLogoFile}
                        className="sr-only"
                        aria-label="Upload workspace logo"
                      />
                    </label>
                    {workspace.logoUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setWorkspace({ ...workspace, logoUrl: "" })
                        }
                      >
                        Remove logo
                      </Button>
                    )}
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <ImageIcon className="h-3 w-3" />
                      PNG, JPEG, WebP or GIF, up to 5 MB
                    </span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="w-accent">Accent colour</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="w-accent"
                      type="color"
                      value={previewAccent}
                      onChange={(e) =>
                        setWorkspace({
                          ...workspace,
                          accentColor: e.target.value,
                        })
                      }
                      aria-label="Portal accent colour picker"
                      className="h-10 w-14 cursor-pointer rounded-lg border border-input bg-background p-1"
                    />
                    <Input
                      value={workspace.accentColor}
                      onChange={(e) =>
                        setWorkspace({
                          ...workspace,
                          accentColor: e.target.value,
                        })
                      }
                      placeholder={DEFAULT_PORTAL_ACCENT}
                      className="w-32 font-mono text-sm"
                      maxLength={7}
                      aria-label="Portal accent hex colour"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setWorkspace({
                          ...workspace,
                          accentColor: DEFAULT_PORTAL_ACCENT,
                        })
                      }
                    >
                      Reset to default
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    A six-digit hex colour such as{" "}
                    <span className="font-mono">{DEFAULT_PORTAL_ACCENT}</span>.
                    It themes buttons, links and highlights across the portal.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="w-welcome">Portal welcome message</Label>
                  <Textarea
                    id="w-welcome"
                    value={workspace.welcome}
                    onChange={(e) =>
                      setWorkspace({ ...workspace, welcome: e.target.value })
                    }
                    rows={3}
                    maxLength={500}
                    placeholder="Welcome! How can we help today?"
                  />
                </div>
                <p className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  The public support email shown on the portal is managed on the{" "}
                  <strong>Email</strong> tab.
                </p>
                {flashFor("workspace")}
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="brand"
                    disabled={busy === "workspace"}
                  >
                    {busy === "workspace" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}{" "}
                    Save workspace
                  </Button>
                </div>
              </form>

              <aside className="space-y-3">
                <div
                  className="rounded-2xl border bg-muted/30 p-4"
                  style={portalAccentStyle(previewAccent) as CSSProperties}
                >
                  <div className="rounded-xl border bg-card p-4">
                    <div className="flex items-center gap-2.5">
                      {previewLogo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={previewLogo}
                          alt=""
                          className="h-9 w-9 shrink-0 rounded-md border bg-card object-cover"
                        />
                      ) : (
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
                          {(
                            previewName.match(/[a-z0-9]/i)?.[0] ?? "D"
                          ).toUpperCase()}
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold leading-tight">
                          {previewName}
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {workspace.tagline.trim() ||
                            "Customer support portal"}
                        </span>
                      </span>
                    </div>
                    <p className="mt-4 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                      {workspace.welcome.trim() ||
                        "Submit a request, track its progress, and reply to our team - all in one place."}
                    </p>
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <span className="rounded-lg bg-primary px-2 py-2 text-center text-[11px] font-medium text-primary-foreground">
                        Submit a ticket
                      </span>
                      <span className="rounded-lg border bg-card px-2 py-2 text-center text-[11px] font-medium">
                        Track a request
                      </span>
                    </div>
                  </div>
                  <p className="mt-3 text-center text-[11px] text-muted-foreground">
                    Live portal preview
                  </p>
                </div>
                <Button asChild variant="outline" size="sm" className="w-full">
                  <Link href={portalLink} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-3.5 w-3.5" /> Open customer
                    portal
                  </Link>
                </Button>
              </aside>
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "workspace" && isAdmin && (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Timer className="h-4 w-4" /> SLA monitoring
            </CardTitle>
            <CardDescription>
              Warnings and escalations run from the SLA cron job. Each warning
              or breach is announced to the assignee and followers exactly once
              (idempotent via the alert ledger).
              {!slaMonitorEnabled && (
                <span className="mt-1 block text-warning">
                  The{" "}
                  <code className="rounded bg-warning/15 px-1">slaMonitor</code>{" "}
                  feature flag is currently off for this workspace - alerts will
                  not fire until it is enabled.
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
                  onChange={(e) =>
                    setSlaForm({
                      ...slaForm,
                      warningsEnabled: e.target.checked,
                    })
                  }
                />
                Send SLA warnings and breach alerts
              </label>
              <div className="space-y-1.5">
                <Label htmlFor="sla-risk">
                  At-risk threshold (% of the SLA window remaining)
                </Label>
                <Input
                  id="sla-risk"
                  type="number"
                  min={5}
                  max={100}
                  value={slaForm.atRiskPercent}
                  onChange={(e) =>
                    setSlaForm({
                      ...slaForm,
                      atRiskPercent: Number(e.target.value),
                    })
                  }
                  className="w-32"
                />
                <p className="text-xs text-muted-foreground">
                  The warning fires when this much (or less) of the
                  first-response or resolution window is left. Default 25%.
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={slaForm.escalateToManagers}
                  onChange={(e) =>
                    setSlaForm({
                      ...slaForm,
                      escalateToManagers: e.target.checked,
                    })
                  }
                />
                Escalate breaches to managers (everyone with tenant-wide ticket
                assignment rights)
              </label>
              {flashFor("workspace")}
              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="outline"
                  disabled={busy === "sla"}
                >
                  {busy === "sla" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}{" "}
                  Save SLA settings
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {tab === "modules" && isAdmin && (
        <Card className="max-w-3xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Puzzle className="h-4 w-4" /> Workspace modules
            </CardTitle>
            <CardDescription>
              Turn optional modules on or off for everyone in this workspace.
              Changes are audited and take effect on refresh.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {flash && flash.tab === "modules" && (
              <div className="px-4 pt-4">{flashFor("modules")}</div>
            )}
            <ul className="divide-y">
              {modules.map((m) => {
                const on = m.envForced ? m.effective : m.enabled;
                const pending = busy === "module:" + m.flag;
                return (
                  <li
                    key={m.flag}
                    className="flex items-start gap-4 px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        <code className="rounded bg-muted px-1.5 py-0.5 text-[12px]">
                          {m.flag}
                        </code>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[11px] font-medium",
                            on
                              ? "bg-success/15 text-success"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {on ? "On" : "Off"}
                        </span>
                        {m.envForced && (
                          <span
                            className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] text-warning"
                            title={`${m.envVar} is set in the environment and overrides the workspace toggle`}
                          >
                            env override ({m.envVar})
                          </span>
                        )}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {m.description}
                      </p>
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
                        on
                          ? "border-primary bg-primary"
                          : "border-border bg-muted",
                      )}
                    >
                      <span
                        className={cn(
                          "inline-block h-4 w-4 rounded-full bg-white shadow transition-transform",
                          on ? "translate-x-6" : "translate-x-1",
                          pending && "animate-pulse",
                        )}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      {tab === "livechat" && isAdmin && liveChatEnabled && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MessageCircle className="h-4 w-4" /> Chat widget
              </CardTitle>
              <CardDescription>
                Appearance and behaviour served to the embeddable widget by{" "}
                <code className="rounded bg-muted px-1">
                  /api/chat/widget/config
                </code>
                . Saved values apply the next time the widget loads.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={saveWidget} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="w-title">Widget title</Label>
                  <Input
                    id="w-title"
                    value={widgetForm.title}
                    maxLength={80}
                    onChange={(e) =>
                      setWidgetForm({ ...widgetForm, title: e.target.value })
                    }
                    placeholder="Chat with us"
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="w-theme">Theme</Label>
                    <Select
                      id="w-theme"
                      value={widgetForm.theme}
                      onChange={(e) =>
                        setWidgetForm({
                          ...widgetForm,
                          theme: e.target.value as typeof widgetForm.theme,
                        })
                      }
                    >
                      <option value="auto">Auto</option>
                      <option value="light">Light</option>
                      <option value="dark">Dark</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="w-pos">Position</Label>
                    <Select
                      id="w-pos"
                      value={widgetForm.position}
                      onChange={(e) =>
                        setWidgetForm({
                          ...widgetForm,
                          position: e.target
                            .value as typeof widgetForm.position,
                        })
                      }
                    >
                      <option value="bottom-right">Bottom right</option>
                      <option value="bottom-left">Bottom left</option>
                      <option value="top-right">Top right</option>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="w-greeting">
                    Greeting / pre-chat message
                  </Label>
                  <Textarea
                    id="w-greeting"
                    rows={2}
                    maxLength={300}
                    value={widgetForm.greeting}
                    onChange={(e) =>
                      setWidgetForm({ ...widgetForm, greeting: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="w-offline">Offline message</Label>
                  <Textarea
                    id="w-offline"
                    rows={2}
                    maxLength={300}
                    value={widgetForm.offlineMessage}
                    onChange={(e) =>
                      setWidgetForm({
                        ...widgetForm,
                        offlineMessage: e.target.value,
                      })
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    Shown when every agent is away, busy, in a meeting or in
                    focus time.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="w-accent">Accent colour</Label>
                  <div className="flex items-center gap-2">
                    <input
                      id="w-accent"
                      type="color"
                      value={
                        /^#[0-9a-fA-F]{6}$/.test(widgetForm.accentColor)
                          ? widgetForm.accentColor
                          : "#4c1d95"
                      }
                      onChange={(e) =>
                        setWidgetForm({
                          ...widgetForm,
                          accentColor: e.target.value,
                        })
                      }
                      className="h-10 w-14 cursor-pointer rounded-lg border border-input bg-card p-1"
                      aria-label="Accent colour picker"
                    />
                    <Input
                      value={widgetForm.accentColor}
                      onChange={(e) =>
                        setWidgetForm({
                          ...widgetForm,
                          accentColor: e.target.value,
                        })
                      }
                      placeholder="#4c1d95"
                      className="font-mono"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={widgetForm.proactiveEnabled}
                    onChange={(e) =>
                      setWidgetForm({
                        ...widgetForm,
                        proactiveEnabled: e.target.checked,
                      })
                    }
                  />
                  Allow proactive invitations driven by engagement triggers
                </label>
                <div className="rounded-xl border border-border/70 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Languages
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Visitors get their browser language when enabled, can
                    override with{" "}
                    <code className="rounded bg-muted px-1">?lang=fr</code>, and
                    fall back to the default.
                  </p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="w-default-locale">Default language</Label>
                      <Select
                        id="w-default-locale"
                        value={widgetForm.defaultLocale}
                        onChange={(e) => {
                          const next = e.target.value;
                          setWidgetForm({
                            ...widgetForm,
                            defaultLocale: next,
                            enabledLocales: widgetForm.enabledLocales.includes(
                              next,
                            )
                              ? widgetForm.enabledLocales
                              : [...widgetForm.enabledLocales, next],
                          });
                        }}
                      >
                        {WIDGET_LOCALES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <span className="text-sm font-medium">
                        Enabled languages
                      </span>
                      <div className="flex flex-wrap gap-x-3 gap-y-1.5 pt-1">
                        {WIDGET_LOCALES.map((l) => {
                          const locked = l.code === widgetForm.defaultLocale;
                          const checked =
                            locked ||
                            widgetForm.enabledLocales.includes(l.code);
                          return (
                            <label
                              key={l.code}
                              className="inline-flex items-center gap-1.5 text-xs"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={locked}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...widgetForm.enabledLocales, l.code]
                                    : widgetForm.enabledLocales.filter(
                                        (c) => c !== l.code,
                                      );
                                  setWidgetForm({
                                    ...widgetForm,
                                    enabledLocales: next,
                                  });
                                }}
                              />
                              {l.label}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 space-y-3">
                    <p className="text-xs font-medium text-muted-foreground">
                      Per-language overrides (optional - leave blank to use the
                      built-in translation)
                    </p>
                    {WIDGET_LOCALES.filter((l) =>
                      widgetForm.enabledLocales.includes(l.code),
                    ).map((l) => {
                      const base =
                        WIDGET_BASE_STRINGS[l.code] ?? WIDGET_BASE_STRINGS.en;
                      const t = widgetForm.translations[l.code] ?? {};
                      const setT = (
                        key: "title" | "greeting",
                        value: string,
                      ) => {
                        const next = {
                          ...widgetForm.translations,
                          [l.code]: { ...t, [key]: value },
                        };
                        setWidgetForm({
                          ...widgetForm,
                          translations: next as typeof widgetForm.translations,
                        });
                      };
                      return (
                        <div
                          key={l.code}
                          className="grid gap-2 sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1.4fr)] sm:items-center"
                        >
                          <span className="text-xs font-medium">{l.label}</span>
                          <Input
                            value={t.title ?? ""}
                            onChange={(e) => setT("title", e.target.value)}
                            placeholder={base.title}
                            maxLength={80}
                            aria-label={`${l.label} widget title`}
                            className="h-9 text-xs"
                          />
                          <Input
                            value={t.greeting ?? ""}
                            onChange={(e) => setT("greeting", e.target.value)}
                            placeholder={base.greeting}
                            maxLength={300}
                            aria-label={`${l.label} greeting`}
                            className="h-9 text-xs"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
                {flashFor("livechat")}
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="brand"
                    disabled={busy === "widget"}
                  >
                    {busy === "widget" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}{" "}
                    Save widget settings
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="text-base">Embed the widget</CardTitle>
              <CardDescription>
                Paste this before the closing{" "}
                <code className="rounded bg-muted px-1">&lt;/body&gt;</code> tag
                on your site.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <pre className="overflow-x-auto rounded-lg bg-secondary/60 p-3 text-[11px] leading-relaxed text-foreground">
                <code>{`<script src="${widgetScriptUrl}?v=11"\n data-tenant="${tenant.slug}"\n data-primary="${widgetForm.accentColor || "#4c1d95"}"></script>`}</code>
              </pre>
              <Button
                variant="outline"
                size="sm"
                className="w-full gap-1.5 text-xs"
                asChild
              >
                <Link href="/widget-demo">
                  <ChevronRight className="h-3.5 w-3.5" /> Open live widget demo
                </Link>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="w-full gap-1.5 text-xs"
                asChild
              >
                <Link href="/dashboard/chat/flows">
                  <ChevronRight className="h-3.5 w-3.5" /> Manage guided chat
                  flows
                </Link>
              </Button>
              <p className="text-xs text-muted-foreground">
                Proactive invitations are managed under{""}
                <Link
                  href="/dashboard/chat/triggers"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Live Chat → Triggers
                </Link>
                .
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "tags" && isAdmin && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Tags</CardTitle>
              <CardDescription>
                Reusable labels for categorising and filtering tickets.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {tags.length === 0 && (
                <p className="text-sm text-muted-foreground">No tags yet.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {tags.map((t) => (
                  <span
                    key={t.id}
                    className="inline-flex items-center gap-1.5 rounded border px-3 py-1 text-sm"
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: t.color }}
                    />
                    {t.name}
                    <button
                      onClick={() => removeTag(t.id)}
                      disabled={busy === t.id}
                      className="ml-1 text-muted-foreground hover:text-destructive"
                      title="Delete tag"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">New tag</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={addTag} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="t-name">Name</Label>
                  <Input
                    id="t-name"
                    value={newTag.name}
                    onChange={(e) =>
                      setNewTag({ ...newTag, name: e.target.value })
                    }
                    placeholder="vip"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="t-color">Colour</Label>
                  <div className="flex items-center gap-2">
                    <input
                      id="t-color"
                      type="color"
                      value={newTag.color}
                      onChange={(e) =>
                        setNewTag({ ...newTag, color: e.target.value })
                      }
                      className="h-9 w-12 cursor-pointer rounded border"
                    />
                    <span className="font-mono text-xs text-muted-foreground">
                      {newTag.color}
                    </span>
                  </div>
                </div>
                {flashFor("tags")}
                <Button
                  type="submit"
                  variant="outline"
                  className="w-full"
                  disabled={busy === "tag-new"}
                >
                  {busy === "tag-new" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}{" "}
                  Add tag
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "channels" && isAdmin && channelsEnabled && (
        <ChannelsManager
          channels={channels}
          canManage={canManageChannels}
          encryptionReady={encryptionReady}
          pendingSocial={pendingSocial}
          socialOAuthConfigured={socialOAuthConfigured}
          socialChannelsEnabled={socialChannelsEnabled}
          socialCallback={socialCallback}
        />
      )}

      {tab === "webhooks" && isAdmin && webhooksEnabled && (
        <WebhooksManager
          webhooks={webhooks}
          canManage={canManageWebhooks}
          encryptionReady={encryptionReady}
        />
      )}

      {tab === "api-keys" && isAdmin && restApiEnabled && (
        <ApiKeysManager apiKeys={apiKeys} canManage={canManageApiKeys} />
      )}

      {tab === "scim" && isAdmin && scimEnabled && (
        <ScimManager
          tokens={scimTokens}
          canManage={canManageScimTokens}
          baseUrl={scimBaseUrl}
        />
      )}

      {tab === "email" && isAdmin && (
        <div className="space-y-6">
          <Card className="max-w-3xl">
            <CardHeader>
              <CardTitle>Email settings</CardTitle>
              <CardDescription>
                Set the sender identity, the customer support address, and which
                operational emails this workspace sends.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div
                className={cn(
                  "mb-5 rounded-lg border px-3 py-2 text-xs",
                  emailConfig?.graphConnected ||
                    emailConfig?.smtpConfigured ||
                    emailConfig?.resendConfigured
                    ? "bg-success/5 text-foreground"
                    : "bg-warning/10 text-foreground",
                )}
              >
                {emailConfig?.graphConnected
                  ? "Delivery: Microsoft Graph mailbox connected. Outbound email sends from that mailbox; the sender fields below apply to SMTP/Resend/stub delivery."
                  : emailConfig?.smtpConfigured
                    ? "Delivery: generic SMTP is configured. Outbound email sends through the active SMTP connection (or SMTP_HOST fallback); the sender name below is used as the From display name."
                    : emailConfig?.resendConfigured
                      ? "Delivery: Resend is configured. The sender identity below overrides the server default."
                      : "Delivery: no provider configured yet - messages are captured in the outbox as stubs. Configure SMTP_HOST (and SMTP credentials), add RESEND_API_KEY or connect a Microsoft Graph mailbox to send for real."}
              </div>
              <form onSubmit={saveEmail} className="space-y-6">
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">Sender</h3>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="e-from-name">Sender name</Label>
                      <Input
                        id="e-from-name"
                        value={emailForm.fromName}
                        onChange={(e) =>
                          setEmailForm({
                            ...emailForm,
                            fromName: e.target.value,
                          })
                        }
                        placeholder="Acme Support"
                        maxLength={120}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="e-from-email">Sender email</Label>
                      <Input
                        id="e-from-email"
                        type="email"
                        value={emailForm.fromEmail}
                        onChange={(e) =>
                          setEmailForm({
                            ...emailForm,
                            fromEmail: e.target.value,
                          })
                        }
                        placeholder="support@yourcompany.ng"
                      />
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Leave blank to use the server default{" "}
                    <code className="rounded bg-muted px-1">
                      {emailConfig?.envFrom ?? "EMAIL_FROM"}
                    </code>
                    . Use an address your provider has verified (for
                    SMTP/Resend, verify the sending domain).
                  </p>
                </div>

                <div className="space-y-1.5 border-t pt-5">
                  <Label htmlFor="e-support">Support email</Label>
                  <Input
                    id="e-support"
                    type="email"
                    value={emailForm.supportEmail}
                    onChange={(e) =>
                      setEmailForm({
                        ...emailForm,
                        supportEmail: e.target.value,
                      })
                    }
                    placeholder="support@yourcompany.ng"
                  />
                  <p className="text-xs text-muted-foreground">
                    Shown in the customer portal and used as the Reply-To
                    address on outgoing customer email.
                  </p>
                </div>

                <div className="space-y-3 border-t pt-5">
                  <h3 className="text-sm font-semibold">Email notifications</h3>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      checked={emailForm.enabled}
                      onChange={(e) =>
                        setEmailForm({
                          ...emailForm,
                          enabled: e.target.checked,
                        })
                      }
                    />
                    Send email notifications
                  </label>
                  <div
                    className={cn(
                      "space-y-3 pl-6",
                      !emailForm.enabled && "opacity-50",
                    )}
                  >
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Customers
                      </p>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          disabled={!emailForm.enabled}
                          checked={emailForm.replies}
                          onChange={(e) =>
                            setEmailForm({
                              ...emailForm,
                              replies: e.target.checked,
                            })
                          }
                        />
                        Email customers when an agent replies
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          disabled={!emailForm.enabled}
                          checked={emailForm.acknowledgements}
                          onChange={(e) =>
                            setEmailForm({
                              ...emailForm,
                              acknowledgements: e.target.checked,
                            })
                          }
                        />
                        Send auto-acknowledgements when a request is created
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          disabled={!emailForm.enabled}
                          checked={emailForm.csat}
                          onChange={(e) =>
                            setEmailForm({
                              ...emailForm,
                              csat: e.target.checked,
                            })
                          }
                        />
                        Send the CSAT survey when a request is resolved
                      </label>
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Team
                      </p>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          disabled={!emailForm.enabled}
                          checked={emailForm.agentNotifications}
                          onChange={(e) =>
                            setEmailForm({
                              ...emailForm,
                              agentNotifications: e.target.checked,
                            })
                          }
                        />
                        Email agents when they receive an in-app notification
                      </label>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Invites, password resets and test emails always send.
                    Suppressed notifications are logged as
                    <span className="mx-1 rounded-full bg-muted px-1.5 py-0.5 text-[11px]">
                      skipped
                    </span>{" "}
                    in the outbox below.
                  </p>
                </div>

                {flashFor("email")}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={sendTestEmail}
                    disabled={busy === "email-test"}
                  >
                    {busy === "email-test" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    Send test email
                  </Button>
                  <Button
                    type="submit"
                    variant="brand"
                    disabled={busy === "email"}
                  >
                    {busy === "email" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}{" "}
                    Save email settings
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Email outbox</CardTitle>
              <CardDescription>
                Every outbound email (including suppressed ones, shown as{" "}
                <span className="font-medium">skipped</span>) is logged here.
                With no Graph mailbox, SMTP config or real Resend key, messages
                are captured as <span className="font-medium">stub</span>{" "}
                instead of being delivered.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {emailLog.length === 0 ? (
                <p className="p-8 text-center text-sm text-muted-foreground">
                  No emails yet. Use Send test email above, reply to a ticket or
                  resolve one to see messages here.
                </p>
              ) : (
                <div className="divide-y">
                  {emailLog.map((l) => (
                    <div key={l.id}>
                      <button
                        onClick={() =>
                          setOpenLog(openLog === l.id ? null : l.id)
                        }
                        className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-muted/40"
                      >
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize",
                            STATUS_STYLE[l.status] ??
                              "bg-muted text-muted-foreground",
                          )}
                        >
                          {l.status}
                        </span>
                        <span className="hidden w-32 shrink-0 truncate rounded bg-muted px-2 py-0.5 text-center text-[11px] text-muted-foreground sm:inline">
                          {KIND_LABELS[l.kind] ?? l.kind}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {l.subject}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            To {l.to}
                          </span>
                        </span>
                        <span
                          suppressHydrationWarning
                          className="shrink-0 text-xs text-muted-foreground"
                        >
                          {formatRelative(l.createdAt)}
                        </span>
                      </button>
                      {openLog === l.id && (
                        <div className="border-t bg-muted/40 px-5 py-4">
                          <p className="mb-1 text-xs font-medium text-muted-foreground">
                            To: {l.to}
                          </p>
                          <p className="mb-2 text-xs font-medium text-muted-foreground">
                            Subject: {l.subject}
                          </p>
                          {l.error && (
                            <p className="mb-2 text-xs text-destructive">
                              Error: {l.error}
                            </p>
                          )}
                          <pre className="whitespace-pre-wrap rounded-lg border bg-card p-3 font-sans text-sm text-foreground/80">
                            {l.body}
                          </pre>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
