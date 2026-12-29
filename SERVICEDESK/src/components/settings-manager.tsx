"use client";

import { useEffect, useState, type CSSProperties } from "react";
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
import { ProfileEditor } from "@/components/profile-editor";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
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
  Buildings,
  UserCircle,
  Tag as Tags,
  Envelope,
  Tray,
  Plus,
  Trash,
  CircleNotch,
  FloppyDisk,
  Timer,
  CaretRight,
  WebhooksLogo,
  Key,
  Gear,
  PuzzlePiece,
  ChatCircle,
  PaperPlaneTilt,
  ArrowSquareOut,
  Palette,
  TreeStructure,
  UploadSimple,
  Image as ImageIcon,
  ArrowsClockwise,
  Robot,
  ChartBar,
} from "@phosphor-icons/react/ssr";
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
  { id: "profile", label: "My profile", icon: UserCircle },
  { id: "workspace", label: "Workspace", icon: Buildings, admin: true },
  { id: "modules", label: "Modules", icon: PuzzlePiece, admin: true },
  { id: "livechat", label: "Live chat", icon: ChatCircle, admin: true },
  { id: "whatsapp", label: "WhatsApp", icon: ChatCircle, admin: true },
  { id: "channels", label: "Channels", icon: Tray, admin: true },
  { id: "webhooks", label: "Webhooks", icon: WebhooksLogo, admin: true },
  { id: "api-keys", label: "API keys", icon: Key, admin: true },
  { id: "scim", label: "SCIM", icon: TreeStructure, admin: true },
  { id: "tags", label: "Tags", icon: Tags, admin: true },
  { id: "email", label: "Email", icon: Envelope, admin: true },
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

export type WhatsAppConfig = {
  assignment: "manual" | "round_robin";
  businessHours: {
    days: number[];
    start: string;
    end: string;
    timezone: string;
  };
  afterHoursMessage: string;
  afterHoursAutoReply: boolean;
  bot?: {
    enabled: boolean;
    menu: Array<{ key: string; label: string }>;
    handoverKeywords: string[];
    unrecognizedLimit: number;
  };
  retention?: { months: number };
};

type WhatsAppReportSummary = {
  windowDays: number;
  windowStart: string;
  messages: {
    inbound: number;
    outbound: number;
    outboundFailed: number;
  };
  statuses: { delivered: number; read: number; failed: number };
  media: { stored: number; failed: number; pending: number };
  templates: {
    sent: number;
    top: Array<{ name: string; language: string; count: number }>;
  };
  routing: { assigned: number; unassigned: number; afterHours: number };
  consents: { optedOut: number };
  tickets: { created: number };
};

type WhatsAppTemplateRow = {
  id: string;
  connectionId: string;
  externalId: string | null;
  name: string;
  language: string;
  category: string | null;
  status: string;
  parameterFormat: string | null;
  components: unknown;
  rejectedReason: string | null;
  qualityScore: unknown;
  isActive: boolean;
  lastSyncedAt: string | null;
};

function templateVariableCount(components: unknown): number {
  if (!Array.isArray(components)) return 0;
  for (const raw of components) {
    if (!raw || typeof raw !== "object") continue;
    const comp = raw as { type?: unknown; text?: unknown };
    if (String(comp.type ?? "").toUpperCase() !== "BODY") continue;
    const text = typeof comp.text === "string" ? comp.text : "";
    let max = 0;
    for (const match of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > max) max = n;
    }
    return max;
  }
  return 0;
}

const WEEKDAY_OPTIONS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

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
  emailOAuthConfigured,
  socialChannelsEnabled = false,
  smsEnabled = false,
  socialCallback,
  emailCallback,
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
  whatsapp,
  whatsappEnabled = false,
  pendingWhatsAppSignups = [],
  embeddedSignupConfigured = { configured: false, reason: null },
  whatsappCallback,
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
  emailOAuthConfigured?: Record<
    "microsoft" | "google" | "google_workspace" | "zoho",
    boolean
  >;
  socialChannelsEnabled?: boolean;
  smsEnabled?: boolean;
  socialCallback?: { connected?: boolean; error?: string };
  emailCallback?: { connected?: boolean; error?: string };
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
  whatsapp?: WhatsAppConfig;
  whatsappEnabled?: boolean;
  pendingWhatsAppSignups?: Array<{
    id: string;
    assets: Array<{
      wabaId: string;
      wabaName: string | null;
      phoneNumberId: string;
      displayNumber: string | null;
      verifiedName: string | null;
    }>;
    expiresAt: string;
  }>;
  embeddedSignupConfigured?: { configured: boolean; reason: string | null };
  whatsappCallback?: {
    connected?: boolean;
    pendingId?: string;
    error?: string;
  };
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
      (t.id !== "livechat" || liveChatEnabled) &&
      (t.id !== "whatsapp" || whatsappEnabled),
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
  // WhatsApp cached message templates (Phase 4)
  const [whatsappTemplates, setWhatsappTemplates] = useState<
    WhatsAppTemplateRow[]
  >([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesSyncing, setTemplatesSyncing] = useState(false);
  const [templatesError, setTemplatesError] = useState("");
  // WhatsApp bot triage + retention + activity report (Phase 5)
  const [botForm, setBotForm] = useState({
    enabled: whatsapp?.bot?.enabled ?? true,
    menu:
      whatsapp?.bot?.menu ?? [
        { key: "1", label: "Sales" },
        { key: "2", label: "Support" },
        { key: "3", label: "Accounts" },
        { key: "4", label: "Talk to an agent" },
      ],
    handoverKeywords: (
      whatsapp?.bot?.handoverKeywords ?? ["4", "agent", "human"]
    ).join(", "),
    unrecognizedLimit: whatsapp?.bot?.unrecognizedLimit ?? 2,
  });
  const [retentionMonths, setRetentionMonths] = useState(
    whatsapp?.retention?.months ?? 24,
  );
  const [waReport, setWaReport] = useState<WhatsAppReportSummary | null>(
    null,
  );
  const [waReportLoading, setWaReportLoading] = useState(false);
  const [waReportError, setWaReportError] = useState("");
  // WhatsApp routing + business hours
  const [whatsappForm, setWhatsappForm] = useState({
    assignment: whatsapp?.assignment ?? ("round_robin" as const),
    days: whatsapp?.businessHours.days ?? [1, 2, 3, 4, 5],
    start: whatsapp?.businessHours.start ?? "08:00",
    end: whatsapp?.businessHours.end ?? "17:00",
    timezone: whatsapp?.businessHours.timezone ?? "Africa/Lagos",
    afterHoursMessage: whatsapp?.afterHoursMessage ?? "",
    afterHoursAutoReply: whatsapp?.afterHoursAutoReply ?? true,
  });
  // SLA monitor
  const [slaForm, setSlaForm] = useState({
    warningsEnabled: sla?.warningsEnabled ?? true,
    atRiskPercent: Math.round((sla?.atRiskPercent ?? 0.25) * 100),
    escalateToManagers: sla?.escalateToManagers ?? true,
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


  async function saveWhatsApp(e: React.FormEvent) {
    e.preventDefault();
    setBusy("whatsapp");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: {
          whatsapp: {
            assignment: whatsappForm.assignment,
            businessHours: {
              days: whatsappForm.days,
              start: whatsappForm.start,
              end: whatsappForm.end,
              timezone: whatsappForm.timezone.trim(),
            },
            afterHoursMessage: whatsappForm.afterHoursMessage,
            afterHoursAutoReply: whatsappForm.afterHoursAutoReply,
          },
        },
      });
      notify("whatsapp", "WhatsApp settings saved.");
      router.refresh();
    } catch (e: any) {
      notify("whatsapp", e.message ?? "Save failed", false);
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    if (tab !== "whatsapp" || !isAdmin) return;
    void refreshWhatsAppReport();
  }, [tab, isAdmin]);

  useEffect(() => {
    if (tab !== "whatsapp" || !isAdmin) return;
    let cancelled = false;
    setTemplatesLoading(true);
    setTemplatesError("");
    api<{ templates: WhatsAppTemplateRow[] }>(
      "/api/manage/whatsapp/templates",
    )
      .then((res) => {
        if (!cancelled) setWhatsappTemplates(res.templates ?? []);
      })
      .catch((e: any) => {
        if (!cancelled) {
          setTemplatesError(e?.message ?? "Could not load WhatsApp templates");
        }
      })
      .finally(() => {
        if (!cancelled) setTemplatesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, isAdmin]);

  async function syncWhatsAppTemplates() {
    setTemplatesSyncing(true);
    setTemplatesError("");
    try {
      const res = await api<{
        synced: number;
        templates: WhatsAppTemplateRow[];
      }>("/api/manage/whatsapp/templates/sync", {
        method: "POST",
        body: {},
      });
      setWhatsappTemplates(res.templates ?? []);
      notify(
        "whatsapp",
        res.synced > 0
          ? `Synced ${res.synced} WhatsApp template(s) from Meta.`
          : "Template sync completed; no templates returned.",
      );
    } catch (e: any) {
      setTemplatesError(e?.message ?? "Template sync failed");
    } finally {
      setTemplatesSyncing(false);
    }
  }

  async function toggleWhatsAppTemplate(
    template: WhatsAppTemplateRow,
    isActive: boolean,
  ) {
    setTemplatesError("");
    try {
      const res = await api<{ template: WhatsAppTemplateRow }>(
        `/api/manage/whatsapp/templates/${template.id}`,
        { method: "PATCH", body: { isActive } },
      );
      setWhatsappTemplates((prev) =>
        prev.map((t) =>
          t.id === template.id ? { ...t, ...res.template } : t,
        ),
      );
    } catch (e: any) {
      setTemplatesError(e?.message ?? "Could not update the template");
    }
  }

  async function saveWhatsAppBot() {
    setBusy("whatsapp-bot");
    try {
      const menu = botForm.menu
        .map((item) => ({
          key: item.key.trim().toLowerCase(),
          label: item.label.trim(),
        }))
        .filter((item) => item.key && item.label);
      await api("/api/settings", {
        method: "PATCH",
        body: {
          whatsapp: {
            bot: {
              enabled: botForm.enabled,
              menu,
              handoverKeywords: botForm.handoverKeywords
                .split(",")
                .map((k) => k.trim().toLowerCase())
                .filter(Boolean),
              unrecognizedLimit: Number(botForm.unrecognizedLimit) || 2,
            },
          },
        },
      });
      notify("whatsapp", "WhatsApp assistant settings saved.");
      router.refresh();
    } catch (e: any) {
      notify("whatsapp", e.message ?? "Save failed", false);
    } finally {
      setBusy("");
    }
  }

  async function saveWhatsAppRetention() {
    setBusy("whatsapp-retention");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: {
          whatsapp: {
            retention: { months: Number(retentionMonths) || 24 },
          },
        },
      });
      notify("whatsapp", "WhatsApp retention policy saved.");
      router.refresh();
    } catch (e: any) {
      notify("whatsapp", e.message ?? "Save failed", false);
    } finally {
      setBusy("");
    }
  }

  async function refreshWhatsAppReport() {
    setWaReportLoading(true);
    setWaReportError("");
    try {
      const res = await api<WhatsAppReportSummary>(
        "/api/manage/whatsapp/reports/summary?days=30",
      );
      setWaReport(res);
    } catch (e: any) {
      setWaReportError(e?.message ?? "Could not load the WhatsApp report");
    } finally {
      setWaReportLoading(false);
    }
  }

  // WhatsApp Embedded Signup (Phase 6)
  const [signupBusy, setSignupBusy] = useState("");
  useEffect(() => {
    if (!whatsappCallback) return;
    if (whatsappCallback.connected) {
      setTab("whatsapp");
      notify("whatsapp", "WhatsApp number connected via Embedded Signup.");
    } else if (whatsappCallback.error) {
      setTab("whatsapp");
      notify("whatsapp", whatsappCallback.error, false);
    } else if (whatsappCallback.pendingId) {
      setTab("whatsapp");
      notify(
        "whatsapp",
        "Choose which WhatsApp phone number to connect.",
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    whatsappCallback?.connected,
    whatsappCallback?.error,
    whatsappCallback?.pendingId,
  ]);

  async function startEmbeddedSignup() {
    setSignupBusy("start");
    try {
      const res = await api<{ authorizationUrl: string }>(
        "/api/manage/channels/whatsapp/embedded-signup/start",
        { method: "POST", body: {} },
      );
      window.location.href = res.authorizationUrl;
    } catch (e: any) {
      notify(
        "whatsapp",
        e?.message ?? "Could not start Embedded Signup",
        false,
      );
      setSignupBusy("");
    }
  }

  async function completeEmbeddedSignup(
    pendingId: string,
    phoneNumberId: string,
  ) {
    setSignupBusy("complete-" + phoneNumberId);
    try {
      await api(
        "/api/manage/channels/whatsapp/embedded-signup/complete",
        { method: "POST", body: { pendingId, phoneNumberId } },
      );
      notify("whatsapp", "WhatsApp number connected.");
      router.refresh();
    } catch (e: any) {
      notify(
        "whatsapp",
        e?.message ?? "Could not connect the number",
        false,
      );
    } finally {
      setSignupBusy("");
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
        icon={<Gear className="h-5 w-5" />}
      />

      <div
        className="scrollbar-thin -mx-1 flex gap-1 overflow-x-auto rounded-xl border border-border/80 bg-muted/45 p-1"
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
              "inline-flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-[13px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
              tab === t.id
                ? "bg-card text-foreground shadow-xs ring-1 ring-border/80 [&_svg]:text-brass-text"
                : "text-muted-foreground hover:bg-card/55 hover:text-foreground",
            )}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      {tab === "profile" && <ProfileEditor />}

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
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UploadSimple className="h-3.5 w-3.5" />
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
                      <CircleNotch className="h-4 w-4 animate-spin" />
                    ) : (
                      <FloppyDisk className="h-4 w-4" />
                    )}{" "}
                    Save workspace
                  </Button>
                </div>
              </form>

              <aside className="space-y-3">
                <div
                  className="rounded-xl border bg-muted/30 p-4"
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
                    <ArrowSquareOut className="h-3.5 w-3.5" /> Open customer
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
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <FloppyDisk className="h-4 w-4" />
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
              <PuzzlePiece className="h-4 w-4" /> Workspace modules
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
                <ChatCircle className="h-4 w-4" /> Chat widget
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
                      <CircleNotch className="h-4 w-4 animate-spin" />
                    ) : (
                      <FloppyDisk className="h-4 w-4" />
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
                  <CaretRight className="h-3.5 w-3.5" /> Open live widget demo
                </Link>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="w-full gap-1.5 text-xs"
                asChild
              >
                <Link href="/dashboard/chat/flows">
                  <CaretRight className="h-3.5 w-3.5" /> Manage guided chat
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
                      <Trash className="h-3.5 w-3.5" />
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
                    <CircleNotch className="h-4 w-4 animate-spin" />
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
          emailOAuthConfigured={emailOAuthConfigured}
          socialChannelsEnabled={socialChannelsEnabled}
          smsEnabled={smsEnabled}
          socialCallback={socialCallback}
          emailCallback={emailCallback}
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

      {tab === "whatsapp" && isAdmin && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <WebhooksLogo className="h-4 w-4" /> Connect WhatsApp number
              </CardTitle>
              <CardDescription>
                Use Meta&apos;s Embedded Signup to onboard a WhatsApp Business
                API number: you authenticate in Meta&apos;s dialog, pick the
                phone number, and it is connected here with its token stored
                encrypted. No tokens or webhooks are pasted by hand.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {whatsappCallback?.connected && (
                <p className="rounded-lg border border-success/25 bg-success/10 px-3 py-2 text-xs text-success">
                  WhatsApp number connected. It now appears under Channels and
                  inbound messages will start creating tickets.
                </p>
              )}
              {whatsappCallback?.error && (
                <p
                  className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                  role="alert"
                >
                  {whatsappCallback.error}
                </p>
              )}
              {!embeddedSignupConfigured.configured && (
                <p className="rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-xs text-foreground">
                  Embedded Signup is not configured yet.{" "}
                  {embeddedSignupConfigured.reason ??
                    "Set the Meta app credentials in the deployment environment."}
                </p>
              )}

              {pendingWhatsAppSignups.length === 0 ? (
                <Button
                  type="button"
                  variant="brand"
                  size="sm"
                  disabled={
                    !embeddedSignupConfigured.configured ||
                    signupBusy === "start"
                  }
                  onClick={() => void startEmbeddedSignup()}
                >
                  {signupBusy === "start" ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <WebhooksLogo className="h-4 w-4" />
                  )}{" "}
                  Start Embedded Signup
                </Button>
              ) : (
                pendingWhatsAppSignups.map((pending) => (
                  <div
                    key={pending.id}
                    className="space-y-2 rounded-xl border border-border/70 p-3"
                  >
                    <p className="text-xs font-medium">
                      Choose the WhatsApp phone number to connect
                    </p>
                    <ul className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/60">
                      {pending.assets.map((asset) => (
                        <li
                          key={asset.phoneNumberId}
                          className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">
                              {asset.verifiedName ??
                                (asset.displayNumber
                                  ? "+" + asset.displayNumber
                                  : asset.phoneNumberId)}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {asset.displayNumber
                                ? "+" + asset.displayNumber
                                : "Number " + asset.phoneNumberId}
                              {asset.wabaName
                                ? " · " + asset.wabaName
                                : ""}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={
                              signupBusy ===
                              "complete-" + asset.phoneNumberId
                            }
                            onClick={() =>
                              void completeEmbeddedSignup(
                                pending.id,
                                asset.phoneNumberId,
                              )
                            }
                          >
                            {signupBusy ===
                            "complete-" + asset.phoneNumberId ? (
                              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )}{" "}
                            Connect
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
              <p className="text-[11px] text-muted-foreground">
                Requires META_APP_ID, META_APP_SECRET and
                META_EMBEDDED_SIGNUP_CONFIG_ID from the Meta app dashboard,
                plus the whatsapp feature flag. The connected token is
                encrypted at rest and can be rotated later under Channels.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ChatCircle className="h-4 w-4" /> WhatsApp routing
              </CardTitle>
              <CardDescription>
                Controls how new inbound WhatsApp tickets are assigned. Only
                online agents are eligible for round-robin; manual mode leaves
                new tickets unassigned for a supervisor to pick.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={saveWhatsApp} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="whatsapp-assignment">Assignment</Label>
                  <Select
                    id="whatsapp-assignment"
                    value={whatsappForm.assignment}
                    onChange={(e) =>
                      setWhatsappForm({
                        ...whatsappForm,
                        assignment: e.target.value as
                          | "manual"
                          | "round_robin",
                      })
                    }
                  >
                    <option value="round_robin">
                      Round-robin to online agents
                    </option>
                    <option value="manual">
                      Manual - supervisors assign tickets
                    </option>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    If nobody is eligible, the ticket stays unassigned and
                    supervisors are alerted.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="whatsapp-start">Business hours start</Label>
                    <Input
                      id="whatsapp-start"
                      type="time"
                      value={whatsappForm.start}
                      onChange={(e) =>
                        setWhatsappForm({
                          ...whatsappForm,
                          start: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="whatsapp-end">Business hours end</Label>
                    <Input
                      id="whatsapp-end"
                      type="time"
                      value={whatsappForm.end}
                      onChange={(e) =>
                        setWhatsappForm({
                          ...whatsappForm,
                          end: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Business days</Label>
                  <div className="flex flex-wrap gap-2">
                    {WEEKDAY_OPTIONS.map((day) => {
                      const checked = whatsappForm.days.includes(day.value);
                      return (
                        <button
                          key={day.value}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() =>
                            setWhatsappForm({
                              ...whatsappForm,
                              days: checked
                                ? whatsappForm.days.filter(
                                    (d) => d !== day.value,
                                  )
                                : [...whatsappForm.days, day.value],
                            })
                          }
                          className={cn(
                            "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                            checked
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-border bg-card text-muted-foreground hover:bg-muted/60",
                          )}
                        >
                          {day.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="whatsapp-timezone">Timezone</Label>
                  <Input
                    id="whatsapp-timezone"
                    value={whatsappForm.timezone}
                    onChange={(e) =>
                      setWhatsappForm({
                        ...whatsappForm,
                        timezone: e.target.value,
                      })
                    }
                    placeholder="Africa/Lagos"
                  />
                  <p className="text-xs text-muted-foreground">
                    IANA timezone name, e.g. Africa/Lagos, Europe/London,
                    America/New_York.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={whatsappForm.afterHoursAutoReply}
                      onChange={(e) =>
                        setWhatsappForm({
                          ...whatsappForm,
                          afterHoursAutoReply: e.target.checked,
                        })
                      }
                    />
                    Auto-reply outside business hours
                  </label>
                  <Label htmlFor="whatsapp-after-hours">
                    After-hours message
                  </Label>
                  <Textarea
                    id="whatsapp-after-hours"
                    value={whatsappForm.afterHoursMessage}
                    onChange={(e) =>
                      setWhatsappForm({
                        ...whatsappForm,
                        afterHoursMessage: e.target.value,
                      })
                    }
                    rows={4}
                    maxLength={600}
                    placeholder="Thanks for messaging us. We will reply during business hours."
                  />
                  <p className="text-xs text-muted-foreground">
                    Leave empty or turn off auto-reply to send nothing outside
                    business hours. Tickets still stay unassigned and
                    supervisors are alerted.
                  </p>
                </div>
                {flashFor("whatsapp")}
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="brand"
                    disabled={busy === "whatsapp"}
                  >
                    {busy === "whatsapp" ? (
                      <CircleNotch className="h-4 w-4 animate-spin" />
                    ) : (
                      <FloppyDisk className="h-4 w-4" />
                    )}{" "}
                    Save WhatsApp settings
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>24-hour customer service window</CardTitle>
              <CardDescription>
                Meta allows free-form WhatsApp replies for 24 hours after the
                customer&apos;s last message. The server enforces this window
                before queueing any reply, and the ticket view shows a live
                countdown. Replies outside the window are rejected with a 409;
                only approved template messages can reach the customer until
                they write in again.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs leading-relaxed text-muted-foreground">
              <p>
                <span className="font-medium text-foreground">
                  Ticket lifecycle:
                </span>{" "}
                open and pending tickets keep one active conversation per
                contact per business number. Resolving or closing the ticket
                releases it, so the customer&apos;s next message starts a fresh
                ticket.
              </p>
              <p>
                <span className="font-medium text-foreground">Transfers:</span>{" "}
                agents can transfer a ticket to another agent or department
                from the ticket view. Every transfer is recorded in the audit
                log.
              </p>
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle>Approved message templates</CardTitle>
                  <CardDescription>
                    Template messages are the only way to message a customer
                    once the 24-hour window closes. Templates are authored and
                    approved in Meta&apos;s WhatsApp Manager; sync them here
                    from the official Graph API, then choose which approved
                    templates are available in the ticket composer.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="brand"
                  size="sm"
                  onClick={() => void syncWhatsAppTemplates()}
                  disabled={templatesSyncing}
                >
                  {templatesSyncing ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowsClockwise className="h-4 w-4" />
                  )}{" "}
                  Sync from Meta
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {templatesError && (
                <p
                  className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                  role="alert"
                >
                  {templatesError}
                </p>
              )}
              {templatesLoading ? (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" /> Loading
                  cached templates...
                </p>
              ) : whatsappTemplates.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
                  No templates synced yet. Click Sync from Meta to load the
                  approved templates for your connected WhatsApp business
                  numbers.
                </div>
              ) : (
                <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
                  {whatsappTemplates.map((t) => {
                    const approved =
                      t.status.toLowerCase() === "approved";
                    const vars = templateVariableCount(t.components);
                    return (
                      <li
                        key={t.id}
                        className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">
                            {t.name}{" "}
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {t.language}
                            </span>
                          </p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            <span>{t.category ?? "Uncategorised"}</span>
                            <span aria-hidden>-</span>
                            <span
                              className={cn(
                                "rounded-full px-1.5 py-0.5 font-medium",
                                approved
                                  ? "bg-success/15 text-success"
                                  : t.status.toLowerCase() === "rejected"
                                    ? "bg-destructive/10 text-destructive"
                                    : "bg-warning/15 text-warning",
                              )}
                            >
                              {t.status}
                            </span>
                            {vars > 0 && (
                              <span>
                                {vars} parameter{vars === 1 ? "" : "s"}
                              </span>
                            )}
                            {t.lastSyncedAt && (
                              <span suppressHydrationWarning>
                                synced {formatRelative(new Date(t.lastSyncedAt))}
                              </span>
                            )}
                            {t.rejectedReason && (
                              <span className="text-destructive">
                                {t.rejectedReason}
                              </span>
                            )}
                          </p>
                        </div>
                        <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={t.isActive}
                            disabled={!approved}
                            onChange={(e) =>
                              void toggleWhatsAppTemplate(t, e.target.checked)
                            }
                            aria-label={`Enable ${t.name} in the composer`}
                            className="h-3.5 w-3.5 accent-primary"
                          />
                          {t.isActive ? "Enabled" : "Disabled"}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="text-[11px] text-muted-foreground">
                Only templates with Meta status <strong>approved</strong> and
                enabled here can be queued from a ticket. Template creation
                and approval still happen in Meta WhatsApp Manager.
              </p>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Robot className="h-4 w-4" /> Automated assistant
              </CardTitle>
              <CardDescription>
                New WhatsApp conversations immediately receive this triage
                menu. Customers reply with a number to pick a topic, or a
                handover keyword to reach a human. After the configured number
                of unrecognised replies the conversation is handed to a human
                automatically. The assistant never messages customers who have
                opted out (STOP).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={botForm.enabled}
                  onChange={(e) =>
                    setBotForm({ ...botForm, enabled: e.target.checked })
                  }
                  className="h-4 w-4 accent-primary"
                />
                Enable the automated assistant for new conversations
              </label>

              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">
                  Menu options (reply key + label)
                </p>
                {botForm.menu.map((item, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <Input
                      value={item.key}
                      maxLength={20}
                      onChange={(e) =>
                        setBotForm({
                          ...botForm,
                          menu: botForm.menu.map((entry, i) =>
                            i === index
                              ? { ...entry, key: e.target.value }
                              : entry,
                          ),
                        })
                      }
                      className="w-16"
                      aria-label={"Menu option " + (index + 1) + " key"}
                    />
                    <Input
                      value={item.label}
                      maxLength={80}
                      onChange={(e) =>
                        setBotForm({
                          ...botForm,
                          menu: botForm.menu.map((entry, i) =>
                            i === index
                              ? { ...entry, label: e.target.value }
                              : entry,
                          ),
                        })
                      }
                      placeholder="e.g. Sales"
                      aria-label={"Menu option " + (index + 1) + " label"}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={botForm.menu.length <= 1}
                      onClick={() =>
                        setBotForm({
                          ...botForm,
                          menu: botForm.menu.filter((_, i) => i !== index),
                        })
                      }
                      aria-label={"Remove menu option " + (index + 1)}
                    >
                      <Trash className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={botForm.menu.length >= 9}
                  onClick={() =>
                    setBotForm({
                      ...botForm,
                      menu: [
                        ...botForm.menu,
                        { key: String(botForm.menu.length + 1), label: "" },
                      ],
                    })
                  }
                >
                  <Plus className="h-3.5 w-3.5" /> Add option
                </Button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wa-handover">Handover keywords</Label>
                  <Input
                    id="wa-handover"
                    value={botForm.handoverKeywords}
                    onChange={(e) =>
                      setBotForm({
                        ...botForm,
                        handoverKeywords: e.target.value,
                      })
                    }
                    placeholder="4, agent, human"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Comma-separated. Matched case-insensitively against the
                    whole reply.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wa-unrecognised">
                    Unrecognised-reply limit
                  </Label>
                  <Input
                    id="wa-unrecognised"
                    type="number"
                    min={1}
                    max={5}
                    value={botForm.unrecognizedLimit}
                    onChange={(e) =>
                      setBotForm({
                        ...botForm,
                        unrecognizedLimit: Number(e.target.value),
                      })
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Hand over to a human after this many unrecognised replies
                    (1-5).
                  </p>
                </div>
              </div>

              {flashFor("whatsapp")}
              <Button
                type="button"
                variant="brand"
                size="sm"
                onClick={() => void saveWhatsAppBot()}
                disabled={busy === "whatsapp-bot"}
              >
                {busy === "whatsapp-bot" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <FloppyDisk className="h-4 w-4" />
                )}{" "}
                Save assistant settings
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Timer className="h-4 w-4" /> Data retention
              </CardTitle>
              <CardDescription>
                WhatsApp media and message bodies for tickets resolved longer
                ago than this are purged by the retention sweep. Ticket shells
                and audit metadata are kept. Default 24 months.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="wa-retention">Retention (months)</Label>
                <Input
                  id="wa-retention"
                  type="number"
                  min={1}
                  max={120}
                  value={retentionMonths}
                  onChange={(e) => setRetentionMonths(Number(e.target.value))}
                  className="w-32"
                />
              </div>
              {flashFor("whatsapp")}
              <Button
                type="button"
                variant="brand"
                size="sm"
                onClick={() => void saveWhatsAppRetention()}
                disabled={busy === "whatsapp-retention"}
              >
                {busy === "whatsapp-retention" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <FloppyDisk className="h-4 w-4" />
                )}{" "}
                Save retention policy
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <ChartBar className="h-4 w-4" /> WhatsApp activity
                  </CardTitle>
                  <CardDescription>
                    Last 30 days for this workspace, from the durable WhatsApp
                    ledger.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void refreshWhatsAppReport()}
                  disabled={waReportLoading}
                >
                  {waReportLoading ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                    <ArrowsClockwise className="h-4 w-4" />
                  )}{" "}
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {waReportError && (
                <p
                  className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                  role="alert"
                >
                  {waReportError}
                </p>
              )}
              {waReportLoading && !waReport ? (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" /> Loading
                  activity...
                </p>
              ) : !waReport ? (
                <p className="text-xs text-muted-foreground">
                  No activity data loaded yet.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                  {[
                    ["Tickets created", waReport.tickets.created],
                    ["Inbound messages", waReport.messages.inbound],
                    ["Outbound messages", waReport.messages.outbound],
                    ["Delivered", waReport.statuses.delivered],
                    ["Read", waReport.statuses.read],
                    ["Failed sends", waReport.messages.outboundFailed],
                    ["Media stored", waReport.media.stored],
                    ["Media failed", waReport.media.failed],
                    ["Templates sent", waReport.templates.sent],
                    ["Auto-assigned", waReport.routing.assigned],
                    ["Needs assignment", waReport.routing.unassigned],
                    ["Opted-out contacts", waReport.consents.optedOut],
                  ].map(([label, value]) => (
                    <div
                      key={String(label)}
                      className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2"
                    >
                      <p className="text-[11px] text-muted-foreground">
                        {label}
                      </p>
                      <p className="text-lg font-semibold">{value}</p>
                    </div>
                  ))}
                </div>
              )}
              {waReport && waReport.templates.top.length > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  Top templates:{" "}
                  {waReport.templates.top
                    .map((t) => t.name + " (" + t.language + ") x" + t.count)
                    .join(", ")}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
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
              <div className="mb-5 flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                <Palette className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Every invitation, reply and notification email uses your
                  branded layout — the logo, brand name and accent colour come
                  from your <strong>Workspace</strong> settings.
                </span>
              </div>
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
                      <CircleNotch className="h-4 w-4 animate-spin" />
                    ) : (
                      <PaperPlaneTilt className="h-4 w-4" />
                    )}
                    Send test email
                  </Button>
                  <Button
                    type="submit"
                    variant="brand"
                    disabled={busy === "email"}
                  >
                    {busy === "email" ? (
                      <CircleNotch className="h-4 w-4 animate-spin" />
                    ) : (
                      <FloppyDisk className="h-4 w-4" />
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

