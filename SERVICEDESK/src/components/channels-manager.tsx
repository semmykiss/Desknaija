"use client";

import { useEffect, useState } from "react";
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
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  Warning,
  Check,
  ArrowSquareOut,
  FacebookLogo,
  Tray,
  InstagramLogo,
  Key,
  CircleNotch,
  Pencil,
  Plug,
  Plus,
  ArrowsClockwise,
  PaperPlaneTilt,
  Trash,
  TwitterLogo,
  Lightning,
} from "@phosphor-icons/react/ssr";

export type ChannelType =
  | "email_graph"
  | "smtp"
  | "email_oauth"
  | "email_imap"
  | "whatsapp"
  | "teams"
  | "email_inbound"
  | "facebook"
  | "instagram"
  | "x"
  | "textbee"
  | "sms_gateway";

export type ChannelRow = {
  id: string;
  type: string;
  name: string;
  address: string;
  status: string;
  config: Record<string, unknown>;
  hasSecret: boolean;
  credentialSource: "connection" | "environment" | "missing";
  clientState: string | null;
  subscriptionId: string | null;
  subscriptionExpiresAt: string | null;
  webhookUrl: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

type ChannelRowWithSecret = ChannelRow & { webhookSecret?: string | null };
type TestTicket = { id: string; number: number; subject: string };

export type PendingSocialOAuth = {
  id: string;
  platform: "facebook" | "instagram" | "x";
  accounts: Array<{
    key: string;
    type: "facebook" | "instagram" | "x";
    accountId: string;
    name: string;
    username?: string | null;
    address: string;
    pageId?: string | null;
  }>;
  expiresAt: string;
};

const SOCIAL_PROVIDERS = [
  {
    platform: "facebook" as const,
    label: "Facebook Page",
    icon: FacebookLogo,
  },
  {
    platform: "instagram" as const,
    label: "Instagram Business",
    icon: InstagramLogo,
  },
  {
    platform: "x" as const,
    label: "X (Twitter)",
    icon: TwitterLogo,
  },
];

export type EmailOAuthProvider =
  | "microsoft"
  | "google"
  | "google_workspace"
  | "zoho";

export type EmailOAuthProviderStatus = Record<EmailOAuthProvider, boolean>;

const EMAIL_PROVIDERS: Array<{
  provider: EmailOAuthProvider;
  label: string;
}> = [
  { provider: "microsoft", label: "Microsoft 365 / Outlook" },
  { provider: "google", label: "Google (Gmail)" },
  { provider: "google_workspace", label: "Google Workspace" },
  { provider: "zoho", label: "Zoho Mail" },
];

const EMAIL_PROVIDER_LABEL: Record<string, string> = {
  microsoft: "Microsoft 365 / Outlook",
  google: "Google (Gmail)",
  google_workspace: "Google Workspace",
  zoho: "Zoho Mail",
};

const STATUS_STYLE: Record<string, string> = {
  active: "bg-success/15 text-success",
  error: "bg-destructive/10 text-destructive",
  disabled: "bg-muted text-muted-foreground",
};

const CRED_LABEL: Record<ChannelRow["credentialSource"], string> = {
  connection: "Stored (encrypted)",
  environment: "Deployment env",
  missing: "Not configured",
};

const TYPE_LABEL: Record<string, string> = {
  email_graph: "Microsoft Graph",
  smtp: "SMTP / ZeptoMail",
  email_oauth: "OAuth support mailbox",
  email_imap: "IMAP / SMTP mailbox",
  email_inbound: "Inbound email",
  whatsapp: "WhatsApp",
  teams: "Teams",
  facebook: "Facebook",
  instagram: "Instagram",
  x: "X",
  textbee: "TextBee SMS",
  sms_gateway: "SMS gateway",
};

const SOCIAL_TYPES = new Set<ChannelType>(["facebook", "instagram", "x"]);
const SMS_TYPES = new Set<ChannelType>(["textbee", "sms_gateway"]);

const EMPTY_FORM = {
  type: "email_graph" as ChannelType,
  name: "",
  address: "",
  tenantId: "",
  clientId: "",
  phoneNumberId: "",
  teamId: "",
  channelId: "",
  secret: "",
  smtpHost: "",
  smtpPort: "587",
  smtpSecure: false,
  smtpUsername: "",
  imapHost: "",
  imapPort: "993",
  imapSecure: true,
  imapSmtpHost: "",
  imapSmtpPort: "587",
  imapSmtpSecure: false,
  imapUsername: "",
  deviceId: "",
  smsEndpoint: "",
  smsAuthHeader: "Authorization",
  smsAuthScheme: "Bearer",
  smsSenderField: "sender",
  smsToField: "to",
  smsMessageField: "message",
};

type ChannelEditForm = {
  name: string;
  address: string;
  tenantId: string;
  clientId: string;
  phoneNumberId: string;
  teamId: string;
  channelId: string;
  host: string;
  port: string;
  secure: boolean;
  username: string;
  imapHost: string;
  imapPort: string;
  imapSecure: boolean;
  imapSmtpHost: string;
  imapSmtpPort: string;
  imapSmtpSecure: boolean;
  imapUsername: string;
  secret: string;
  deviceId: string;
  endpoint: string;
  authHeader: string;
  authScheme: string;
  senderField: string;
  toField: string;
  messageField: string;
};

const EMPTY_EDIT_FORM: ChannelEditForm = {
  name: "",
  address: "",
  tenantId: "",
  clientId: "",
  phoneNumberId: "",
  teamId: "",
  channelId: "",
  host: "",
  port: "587",
  secure: false,
  username: "",
  imapHost: "",
  imapPort: "993",
  imapSecure: true,
  imapSmtpHost: "",
  imapSmtpPort: "587",
  imapSmtpSecure: false,
  imapUsername: "",
  secret: "",
  deviceId: "",
  endpoint: "",
  authHeader: "Authorization",
  authScheme: "Bearer",
  senderField: "sender",
  toField: "to",
  messageField: "message",
};

export function ChannelsManager({
  channels,
  canManage,
  encryptionReady,
  pendingSocial = [],
  socialOAuthConfigured = { facebook: false, instagram: false, x: false },
  emailOAuthConfigured = {
    microsoft: false,
    google: false,
    google_workspace: false,
    zoho: false,
  },
  socialChannelsEnabled = false,
  smsEnabled = false,
  socialCallback,
  emailCallback,
}: {
  channels: ChannelRow[];
  canManage: boolean;
  encryptionReady: boolean;
  pendingSocial?: PendingSocialOAuth[];
  socialOAuthConfigured?: Record<"facebook" | "instagram" | "x", boolean>;
  emailOAuthConfigured?: EmailOAuthProviderStatus;
  socialChannelsEnabled?: boolean;
  smsEnabled?: boolean;
  socialCallback?: { connected?: boolean; error?: string };
  emailCallback?: { connected?: boolean; error?: string };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(
    emailCallback?.error || socialCallback?.error || "",
  );
  const [notice, setNotice] = useState(
    emailCallback?.connected
      ? "Support mailbox connected. Inbox sync and outbound delivery now use this mailbox."
      : socialCallback?.connected
        ? "Social account connected and subscribed to the app webhook."
        : "",
  );
  const [emailConfigured, setEmailConfigured] =
    useState<EmailOAuthProviderStatus>(emailOAuthConfigured);
  const [testTicket, setTestTicket] = useState<TestTicket | null>(null);
  const [revealed, setRevealed] = useState<{
    url: string;
    secret: string;
    name: string;
  } | null>(null);
  const [showForm, setShowForm] = useState(channels.length === 0);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<ChannelEditForm>({
    ...EMPTY_EDIT_FORM,
  });
  const [oauthConfigured, setOAuthConfigured] = useState(
    socialOAuthConfigured,
  );
  const socialFacebookReady = socialOAuthConfigured.facebook;
  const socialInstagramReady = socialOAuthConfigured.instagram;
  const socialXReady = socialOAuthConfigured.x;

  // The backend owns the provider-app configuration (owner console + env).
  // Refresh the server-rendered flags once on mount so a split frontend/backend
  // deployment always reflects the backend's effective state.
  useEffect(() => {
    setOAuthConfigured({
      facebook: socialFacebookReady,
      instagram: socialInstagramReady,
      x: socialXReady,
    });
  }, [socialFacebookReady, socialInstagramReady, socialXReady]);
  useEffect(() => {
    if (!canManage || !socialChannelsEnabled) return;
    let active = true;
    fetch("/api/manage/channels/social/oauth/status", {
      credentials: "same-origin",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (
          active &&
          data &&
          typeof data.facebook === "boolean" &&
          typeof data.instagram === "boolean" &&
          typeof data.x === "boolean"
        ) {
          setOAuthConfigured({
            facebook: data.facebook,
            instagram: data.instagram,
            x: data.x,
          });
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [canManage, socialChannelsEnabled]);

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    fetch("/api/manage/channels/email/oauth/status", {
      credentials: "same-origin",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (
          active &&
          data &&
          typeof data.microsoft === "boolean" &&
          typeof data.google === "boolean" &&
          typeof data.google_workspace === "boolean" &&
          typeof data.zoho === "boolean"
        ) {
          setEmailConfigured({
            microsoft: data.microsoft,
            google: data.google,
            google_workspace: data.google_workspace,
            zoho: data.zoho,
          });
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [canManage]);

  async function run(
    key: string,
    fn: () => Promise<unknown>,
    success?: string | ((result: any) => string),
  ): Promise<any | null> {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const result = await fn();
      if (success)
        setNotice(typeof success === "function" ? success(result) : success);
      router.refresh();
      return result;
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
      return null;
    } finally {
      setBusy("");
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const type = form.type;
    let body: Record<string, unknown>;
    if (type === "email_graph") {
      body = {
        type,
        name: form.name,
        address: form.address,
        config: {
          tenantId: form.tenantId || null,
          clientId: form.clientId || null,
        },
        secret: form.secret || undefined,
      };
    } else if (type === "whatsapp") {
      body = {
        type,
        name: form.name,
        address: form.address,
        config: { phoneNumberId: form.phoneNumberId },
        secret: form.secret || undefined,
      };
    } else if (type === "teams") {
      body = {
        type,
        name: form.name,
        address: form.address,
        config: { teamId: form.teamId, channelId: form.channelId || null },
        secret: form.secret || undefined,
      };
    } else if (type === "smtp") {
      body = {
        type,
        name: form.name,
        address: form.address,
        config: {
          host: form.smtpHost,
          port: Number(form.smtpPort) || 587,
          secure: form.smtpSecure,
          username: form.smtpUsername || "",
        },
        secret: form.secret || undefined,
      };
    } else if (type === "email_imap") {
      body = {
        type,
        name: form.name,
        address: form.address,
        config: {
          imapHost: form.imapHost,
          imapPort: Number(form.imapPort) || 993,
          imapSecure: form.imapSecure,
          smtpHost: form.imapSmtpHost,
          smtpPort: Number(form.imapSmtpPort) || 587,
          smtpSecure: form.imapSmtpSecure,
          username: form.imapUsername || form.address,
        },
        secret: form.secret,
      };
    } else if (type === "textbee") {
      body = {
        type,
        name: form.name,
        address: form.address,
        config: { deviceId: form.deviceId },
        secret: form.secret || undefined,
      };
    } else if (type === "sms_gateway") {
      body = {
        type,
        name: form.name,
        address: form.address,
        config: {
          endpoint: form.smsEndpoint,
          authHeader: form.smsAuthHeader || "Authorization",
          authScheme: form.smsAuthScheme,
          senderField: form.smsSenderField || "sender",
          toField: form.smsToField || "to",
          messageField: form.smsMessageField || "message",
        },
        secret: form.secret || undefined,
      };
    } else {
      body = {
        type,
        name: form.name,
        address: form.address,
        secret: form.secret || undefined,
      };
    }
    const created = await run(
      "create",
      () =>
        api<{ row: ChannelRowWithSecret }>("/api/manage/channels", {
          method: "POST",
          body,
        }),
      (r) =>
        r?.row?.type === "email_inbound"
          ? "Inbound email channel created. Copy the webhook URL and secret now - the secret is shown only once."
          : r?.row?.type === "sms_gateway"
            ? "SMS gateway saved. Copy the webhook URL and secret now - the secret also authenticates outbound API calls."
            : r?.row?.type === "smtp"
              ? "SMTP connection saved. Use Send test email to verify delivery."
              : r?.row?.type === "textbee"
                ? "TextBee channel saved. Sync or send a test message to verify the device."
                : "Channel connected. Run a sync to pull the inbox.",
    );
    if (!created) return;
    const createdType = created.row?.type;
    if (
      (createdType === "email_inbound" || createdType === "sms_gateway") &&
      created.row.webhookSecret
    ) {
      setRevealed({
        url: created.row.webhookUrl ?? "",
        secret: created.row.webhookSecret,
        name: created.row.name,
      });
    }
    setForm({ ...EMPTY_FORM });
    setShowForm(false);
  }

  async function startEmailConnect(provider: EmailOAuthProvider) {
    setBusy(`email-oauth-${provider}`);
    setError("");
    setNotice("");
    try {
      const res = await api<{ authorizationUrl: string }>(
        "/api/manage/channels/email/oauth/start",
        {
          method: "POST",
          body: { provider },
        },
      );
      window.location.assign(res.authorizationUrl);
    } catch (e: any) {
      setError(e?.message ?? "Could not start mailbox sign-in");
      setBusy("");
    }
  }

  async function startSocialConnect(platform: "facebook" | "instagram" | "x") {
    setBusy(`oauth-${platform}`);
    setError("");
    setNotice("");
    try {
      const res = await api<{ authorizationUrl: string }>(
        "/api/manage/channels/social/oauth/start",
        {
          method: "POST",
          body: { platform },
        },
      );
      window.location.assign(res.authorizationUrl);
    } catch (e: any) {
      setError(e?.message ?? "Could not start social connection");
      setBusy("");
    }
  }

  async function completeSocial(pendingId: string, accountKeys: string[]) {
    await run(
      `oauth-complete-${pendingId}`,
      () =>
        api("/api/manage/channels/social/oauth/complete", {
          method: "POST",
          body: { pendingId, accountKeys },
        }),
      "Selected social accounts connected and subscribed.",
    );
  }

  async function rotateSecret(c: ChannelRow) {
    const res = await run(
      `rotate-${c.id}`,
      () =>
        api<{ row: ChannelRowWithSecret }>(
          `/api/manage/channels/${c.id}/rotate-secret`,
          { method: "POST" },
        ),
      "Webhook secret rotated. Update your provider before it sends more messages.",
    );
    if (res?.row?.webhookSecret) {
      setRevealed({
        url: res.row.webhookUrl ?? "",
        secret: res.row.webhookSecret,
        name: res.row.name,
      });
    }
  }

  async function sendTestSocial(c: ChannelRow) {
    setTestTicket(null);
    const res = await run(
      `test-${c.id}`,
      () =>
        api<{
          result: {
            outcome: string;
            reason: string | null;
            ticket: TestTicket | null;
          };
        }>(`/api/manage/channels/${c.id}/test-message`, { method: "POST" }),
      (r) => {
        const result = r?.result;
        if (!result) return "Test message sent.";
        if (
          result.ticket &&
          (result.outcome === "created" || result.outcome === "reply")
        ) {
          return `Test message processed (${result.outcome}): ticket #${result.ticket.number} ${result.ticket.subject}.`;
        }
        return `Test message outcome: ${result.outcome}${result.reason ? ` (${result.reason})` : ""}.`;
      },
    );
    const ticket = res?.result?.ticket;
    if (
      ticket &&
      (res.result.outcome === "created" || res.result.outcome === "reply")
    ) {
      setTestTicket(ticket);
    }
  }

  function startEdit(c: ChannelRow) {
    const cfg = c.config ?? {};
    setEditingId(c.id);
    setEditForm({
      name: c.name,
      address: c.address,
      tenantId: typeof cfg.tenantId === "string" ? cfg.tenantId : "",
      clientId: typeof cfg.clientId === "string" ? cfg.clientId : "",
      phoneNumberId:
        typeof cfg.phoneNumberId === "string" ? cfg.phoneNumberId : "",
      teamId: typeof cfg.teamId === "string" ? cfg.teamId : "",
      channelId: typeof cfg.channelId === "string" ? cfg.channelId : "",
      host: typeof cfg.host === "string" ? cfg.host : "",
      port: String(typeof cfg.port === "number" ? cfg.port : 587),
      secure: cfg.secure === true,
      username: typeof cfg.username === "string" ? cfg.username : "",
      imapHost: typeof cfg.imapHost === "string" ? cfg.imapHost : "",
      imapPort: String(typeof cfg.imapPort === "number" ? cfg.imapPort : 993),
      imapSecure: cfg.imapSecure !== false,
      imapSmtpHost: typeof cfg.smtpHost === "string" ? cfg.smtpHost : "",
      imapSmtpPort: String(
        typeof cfg.smtpPort === "number" ? cfg.smtpPort : 587,
      ),
      imapSmtpSecure: cfg.smtpSecure === true,
      imapUsername:
        typeof cfg.username === "string" ? cfg.username : c.address,
      secret: "",
      deviceId: typeof cfg.deviceId === "string" ? cfg.deviceId : "",
      endpoint: typeof cfg.endpoint === "string" ? cfg.endpoint : "",
      authHeader:
        typeof cfg.authHeader === "string" ? cfg.authHeader : "Authorization",
      authScheme: typeof cfg.authScheme === "string" ? cfg.authScheme : "Bearer",
      senderField: typeof cfg.senderField === "string" ? cfg.senderField : "sender",
      toField: typeof cfg.toField === "string" ? cfg.toField : "to",
      messageField:
        typeof cfg.messageField === "string" ? cfg.messageField : "message",
    });
  }

  async function saveEdit(e: React.FormEvent, c: ChannelRow) {
    e.preventDefault();
    const social = SOCIAL_TYPES.has(c.type as ChannelType);
    const oauthEmail = c.type === "email_oauth";
    const restricted = social || oauthEmail;
    const body: Record<string, unknown> = { name: editForm.name };
    if (!restricted) body.address = editForm.address;
    if (c.type === "email_graph") {
      body.config = {
        tenantId: editForm.tenantId || null,
        clientId: editForm.clientId || null,
      };
    } else if (c.type === "whatsapp") {
      body.config = { phoneNumberId: editForm.phoneNumberId };
    } else if (c.type === "teams") {
      body.config = {
        teamId: editForm.teamId,
        channelId: editForm.channelId || null,
      };
    } else if (c.type === "smtp") {
      body.config = {
        host: editForm.host,
        port: Number(editForm.port) || 587,
        secure: editForm.secure,
        username: editForm.username,
      };
    } else if (c.type === "email_imap") {
      body.config = {
        imapHost: editForm.imapHost,
        imapPort: Number(editForm.imapPort) || 993,
        imapSecure: editForm.imapSecure,
        smtpHost: editForm.imapSmtpHost,
        smtpPort: Number(editForm.imapSmtpPort) || 587,
        smtpSecure: editForm.imapSmtpSecure,
        username: editForm.imapUsername,
      };
    } else if (c.type === "textbee") {
      body.config = { deviceId: editForm.deviceId };
    } else if (c.type === "sms_gateway") {
      body.config = {
        endpoint: editForm.endpoint,
        authHeader: editForm.authHeader || "Authorization",
        authScheme: editForm.authScheme,
        senderField: editForm.senderField || "sender",
        toField: editForm.toField || "to",
        messageField: editForm.messageField || "message",
      };
    }
    if (editForm.secret) body.secret = editForm.secret;

    const saved = await run(
      `edit-${c.id}`,
      () => api(`/api/manage/channels/${c.id}`, { method: "PATCH", body }),
      "Channel updated. Run a test or sync to verify it.",
    );
    if (saved) setEditingId(null);
  }

  async function deleteChannel(c: ChannelRow) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Delete connection"${c.name}" permanently? Its channel message history will be removed. Tickets, customers and the email log are kept.`,
      )
    ) {
      return;
    }
    const res = await run(
      `delete-${c.id}`,
      () =>
        api(`/api/manage/channels/${c.id}?permanent=1`, { method: "DELETE" }),
      `Connection"${c.name}" deleted.`,
    );
    if (res && editingId === c.id) setEditingId(null);
  }

  async function sendTestEmail(c: ChannelRow) {
    setTestTicket(null);
    const res = await run(
      `test-${c.id}`,
      () =>
        api<{
          result: {
            outcome: string;
            reason: string | null;
            ticket: TestTicket | null;
            to?: string;
            error?: string | null;
          };
        }>(`/api/manage/channels/${c.id}/test-email`, { method: "POST" }),
      (r) => {
        const result = r?.result;
        if (!result) return "Test email sent.";
        if (
          c.type === "smtp" ||
          c.type === "email_imap" ||
          c.type === "email_oauth"
        ) {
          const via =
            c.type === "email_imap"
              ? "IMAP/SMTP"
              : c.type === "email_oauth"
                ? "the support mailbox"
                : "SMTP";
          return result.outcome === "sent"
            ? `Test email sent to ${result.to ?? "the workspace admin"} via ${via}.`
            : `Mailbox test failed: ${result.error ?? result.reason ?? "unknown error"}.`;
        }
        if (
          result.ticket &&
          (result.outcome === "created" || result.outcome === "reply")
        ) {
          return `Test email processed (${result.outcome}): ticket #${result.ticket.number} ${result.ticket.subject}.`;
        }
        return `Test email outcome: ${result.outcome}${result.reason ? ` (${result.reason})` : ""}.`;
      },
    );
    const ticket = res?.result?.ticket;
    if (
      ticket &&
      (res.result.outcome === "created" || res.result.outcome === "reply")
    ) {
      setTestTicket(ticket);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Tray className="h-4 w-4" /> Email &amp; messaging channels
          </CardTitle>
          <CardDescription>
            Connect a support mailbox with one-click sign-in for Microsoft 365 /
            Outlook, Google (Gmail), Google Workspace or Zoho Mail, or add an
            IMAP / SMTP mailbox using an app password (Yahoo, iCloud, custom
            domains, ...). Outbound-only relays can use a Microsoft Graph app
            mailbox or any generic SMTP provider (Zoho ZeptoMail, Brevo,
            Mailgun, Postmark, SES, ...), or add an inbound email address that
            turns forwarded mail
            into tickets through a signed webhook. Every channel feeds the same
            ingestion pipeline. For Graph, the app registration needs{" "}
            <code className="rounded bg-muted px-1">Mail.ReadWrite</code> and
            {""}
            <code className="rounded bg-muted px-1">Mail.Send</code>, restricted
            to the mailbox with an Exchange Online application access policy.
            For SMTP, enter the provider host, port, username and password/token
            below; credentials are stored encrypted and never returned by the
            API. SMS gateways are supported too: connect a TextBee Android
            device or any HTTP SMS provider and route replies through the same
            ticket pipeline.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!encryptionReady && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/20 bg-warning/10 p-3 text-sm text-warning">
              <Warning className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <code className="font-medium">APP_ENCRYPTION_KEY</code> is not
                set, so channel secrets cannot be stored. Configure the
                credentials through environment variables, or set an encryption
                key first.
              </span>
            </div>
          )}
          {error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <div className="space-y-1 rounded-md bg-success/10 px-3 py-2 text-sm text-success">
              <p>{notice}</p>
              {testTicket && (
                <Link
                  href={`/dashboard/tickets/${testTicket.id}`}
                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                >
                  Open ticket #{testTicket.number}{" "}
                  <ArrowSquareOut className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          )}

          {revealed && (
            <div className="space-y-3 rounded-lg border border-success/30 bg-success/5 p-4">
              <div className="flex items-start gap-2">
                <Key className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                <div>
                  <p className="text-sm font-medium">
                    Copy these now - the webhook secret is shown only once.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Channel: {revealed.name}. Configure your provider to POST to
                    the URL below with the header{""}
                    <code className="rounded bg-muted px-1">
                      x-inbound-secret
                    </code>{" "}
                    (or{""}
                    <code className="rounded bg-muted px-1">?secret=</code>).
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="revealed-url">Webhook URL</Label>
                <Input
                  id="revealed-url"
                  readOnly
                  value={revealed.url}
                  className="font-mono text-xs"
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="revealed-secret">Webhook secret</Label>
                <Input
                  id="revealed-secret"
                  readOnly
                  value={revealed.secret}
                  className="font-mono text-xs"
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRevealed(null)}
              >
                Dismiss
              </Button>
            </div>
          )}

          {canManage && (
            <div className="space-y-3 rounded-lg border p-4">
              <div>
                <p className="text-sm font-medium">
                  Support mailbox sign-in (Microsoft, Google, Zoho)
                </p>
                <p className="text-xs text-muted-foreground">
                  Connect your support inbox with one click. Sign in on the
                  provider&apos;s own authorization page - DeskNaija receives
                  mail and sends replies through this mailbox and never sees
                  your password or 2FA code. Tokens are stored encrypted and
                  refreshed automatically. For IMAP providers use the IMAP /
                  SMTP mailbox option below.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {EMAIL_PROVIDERS.map((item) => {
                  const configured = emailConfigured[item.provider];
                  const connected = channels.some(
                    (c) =>
                      c.type === "email_oauth" &&
                      c.config?.provider === item.provider,
                  );
                  const working = busy === `email-oauth-${item.provider}`;
                  return (
                    <div
                      key={item.provider}
                      className="flex flex-col justify-between gap-2 rounded-md border bg-muted/30 p-3"
                    >
                      <span className="text-sm font-medium">{item.label}</span>
                      <Button
                        size="sm"
                        variant={connected ? "outline" : "brand"}
                        disabled={!configured || Boolean(busy)}
                        title={
                          configured
                            ? undefined
                            : "Not enabled for this deployment yet"
                        }
                        onClick={() => startEmailConnect(item.provider)}
                      >
                        {working ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plug className="h-3.5 w-3.5" />
                        )}{" "}
                        {connected ? "Reconnect" : "Connect"}
                      </Button>
                    </div>
                  );
                })}
              </div>
              {EMAIL_PROVIDERS.some(
                (item) => !emailConfigured[item.provider],
              ) && (
                <p className="text-[11px] text-muted-foreground">
                  Some providers are not enabled for this deployment yet. Ask
                  your platform owner to add the provider app under Owner
                  console → Provider apps. Google Workspace uses the Google
                  provider app.
                </p>
              )}
            </div>
          )}

          {socialChannelsEnabled && canManage && (
            <div className="space-y-3 rounded-lg border p-4">
              <div>
                <p className="text-sm font-medium">Social accounts</p>
                <p className="text-xs text-muted-foreground">
                  Click Connect and sign in on the provider&apos;s own
                  authorization page. DeskNaija never sees your password or 2FA
                  code. Tokens are stored encrypted and webhooks are subscribed
                  automatically.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {SOCIAL_PROVIDERS.map((provider) => {
                  const Icon = provider.icon;
                  const configured = oauthConfigured[provider.platform];
                  const connected = channels.some(
                    (c) => c.type === provider.platform,
                  );
                  const working = busy === `oauth-${provider.platform}`;
                  return (
                    <div
                      key={provider.platform}
                      className="flex flex-col justify-between gap-2 rounded-md border bg-muted/30 p-3"
                    >
                      <div className="flex items-center gap-2">
                        <Icon className="h-4 w-4" />
                        <span className="text-sm font-medium">
                          {provider.label}
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant={connected ? "outline" : "brand"}
                        disabled={!configured || Boolean(busy)}
                        title={
                          configured
                            ? undefined
                            : "Not enabled for this deployment yet"
                        }
                        onClick={() => startSocialConnect(provider.platform)}
                      >
                        {working ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plug className="h-3.5 w-3.5" />
                        )}
                        {""}
                        {connected ? "Reconnect" : "Connect"}
                      </Button>
                    </div>
                  );
                })}
              </div>
              {SOCIAL_PROVIDERS.some(
                (provider) => !oauthConfigured[provider.platform],
              ) && (
                <p className="text-[11px] text-muted-foreground">
                  Some providers are not enabled for this deployment yet. Ask
                  your platform owner to add the provider app under Owner
                  console → Provider apps.
                </p>
              )}
            </div>
          )}

          {pendingSocial.map((pending) => (
            <PendingSocialPicker
              key={pending.id}
              pending={pending}
              busy={busy === `oauth-complete-${pending.id}`}
              onComplete={(keys) => completeSocial(pending.id, keys)}
            />
          ))}

          {!socialChannelsEnabled && canManage && (
            <p className="text-xs text-muted-foreground">
              Social channels are disabled for this workspace. Turn on the
              socialChannels module to connect Facebook, Instagram and X
              accounts.
            </p>
          )}

          {!smsEnabled && canManage && (
            <p className="text-xs text-muted-foreground">
              SMS channels are disabled for this workspace. Turn on the sms
              module to connect TextBee or a generic HTTP SMS gateway.
            </p>
          )}

          {channels.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No channel connected yet.
            </p>
          ) : (
            <div className="divide-y rounded-lg border">
              {channels.map((c) => {
                const inbound = c.type === "email_inbound";
                const graph = c.type === "email_graph";
                const smtp = c.type === "smtp";
                const oauthEmail = c.type === "email_oauth";
                const imapEmail = c.type === "email_imap";
                const social = SOCIAL_TYPES.has(c.type as ChannelType);
                const sms = SMS_TYPES.has(c.type as ChannelType);
                return (
                  <div key={c.id} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{c.name}</span>
                          <Badge
                            className={cn(
                              "border-0",
                              STATUS_STYLE[c.status] ?? "bg-muted",
                            )}
                          >
                            {c.status}
                          </Badge>
                          <Badge className="border-0 bg-muted text-muted-foreground">
                            {TYPE_LABEL[c.type] ?? c.type}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-sm text-muted-foreground">
                          {c.address}
                        </p>
                        <p
                          suppressHydrationWarning
                          className="mt-1 text-xs text-muted-foreground"
                        >
                          Credentials: {CRED_LABEL[c.credentialSource]} · Last
                          activity:{""}
                          {c.lastSyncAt
                            ? formatRelative(c.lastSyncAt)
                            : "never"}
                          {!inbound &&
                            !social &&
                            !smtp &&
                            !sms &&
                            !imapEmail &&
                            !oauthEmail && (
                              <>
                                {" "}
                                · Subscription:{" "}
                                {c.subscriptionExpiresAt
                                  ? formatRelative(c.subscriptionExpiresAt)
                                  : "none"}
                              </>
                            )}
                        </p>
                        {oauthEmail && (
                          <p className="mt-1 break-all text-xs text-muted-foreground">
                            Provider:{" "}
                            {EMAIL_PROVIDER_LABEL[
                              String(c.config.provider ?? "")
                            ] ??
                              String(c.config.provider ?? "OAuth mailbox")}
                            {c.config.mailbox
                              ? ` · mailbox ${String(c.config.mailbox)}`
                              : ""}
                          </p>
                        )}
                        {imapEmail && (
                          <p className="mt-1 break-all text-xs text-muted-foreground">
                            IMAP:{" "}
                            <span className="font-mono">
                              {String(c.config.imapHost ?? "")}:
                              {String(c.config.imapPort ?? 993)}
                            </span>
                            {""}({c.config.imapSecure === false
                              ? "STARTTLS"
                              : "implicit TLS"}
                            ) · SMTP:{" "}
                            <span className="font-mono">
                              {String(c.config.smtpHost ?? "")}:
                              {String(c.config.smtpPort ?? 587)}
                            </span>
                            {""}({c.config.smtpSecure === true
                              ? "implicit TLS"
                              : "STARTTLS"}
                            ) · user{" "}
                            <span className="font-mono">
                              {String(c.config.username ?? "")}
                            </span>
                          </p>
                        )}
                        {smtp && (
                          <p className="mt-1 break-all text-xs text-muted-foreground">
                            SMTP server:{""}
                            <span className="font-mono">
                              {String(c.config.host ?? "")}:
                              {String(c.config.port ?? 587)}
                            </span>
                            {""}({c.config.secure ? "implicit TLS" : "STARTTLS"}
                            )
                            {typeof c.config.username === "string" &&
                            c.config.username
                              ? ` - user ${c.config.username}`
                              : " - no authentication"}
                          </p>
                        )}
                        {inbound && c.webhookUrl && (
                          <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                            Webhook: {c.webhookUrl}
                          </p>
                        )}
                        {c.type === "textbee" && (
                          <p className="mt-1 break-all text-xs text-muted-foreground">
                            Device id:{" "}
                            <span className="font-mono">
                              {String(c.config.deviceId ?? "")}
                            </span>{" "}
                            · syncs received SMS via TextBee
                          </p>
                        )}
                        {c.type === "sms_gateway" && (
                          <>
                            <p className="mt-1 break-all text-xs text-muted-foreground">
                              Endpoint:{" "}
                              <span className="font-mono">
                                {String(c.config.endpoint ?? "")}
                              </span>
                            </p>
                            {c.webhookUrl && (
                              <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                                Webhook: {c.webhookUrl}
                              </p>
                            )}
                          </>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex flex-wrap gap-2">
                          {sms ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  busy === `test-${c.id}` ||
                                  c.status === "disabled"
                                }
                                onClick={() => sendTestSocial(c)}
                              >
                                {busy === `test-${c.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <PaperPlaneTilt className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Send test SMS
                              </Button>
                              {c.type === "textbee" && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy === `sync-${c.id}`}
                                  onClick={() =>
                                    run(
                                      `sync-${c.id}`,
                                      () =>
                                        api(
                                          `/api/manage/channels/${c.id}/sync`,
                                          { method: "POST" },
                                        ),
                                      "SMS inbox synced.",
                                    )
                                  }
                                >
                                  {busy === `sync-${c.id}` ? (
                                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <ArrowsClockwise className="h-3.5 w-3.5" />
                                  )}
                                  {""}
                                  Sync
                                </Button>
                              )}
                            </>
                          ) : smtp || imapEmail ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  busy === `test-${c.id}` ||
                                  c.status === "disabled"
                                }
                                onClick={() => sendTestEmail(c)}
                              >
                                {busy === `test-${c.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <PaperPlaneTilt className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Send test email
                              </Button>
                              {imapEmail && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy === `sync-${c.id}`}
                                  onClick={() =>
                                    run(
                                      `sync-${c.id}`,
                                      () =>
                                        api(`/api/manage/channels/${c.id}/sync`, {
                                          method: "POST",
                                        }),
                                      "Inbox synced.",
                                    )
                                  }
                                >
                                  {busy === `sync-${c.id}` ? (
                                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <ArrowsClockwise className="h-3.5 w-3.5" />
                                  )}
                                  {""}
                                  Sync
                                </Button>
                              )}
                            </>
                          ) : inbound ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  busy === `test-${c.id}` ||
                                  c.status === "disabled"
                                }
                                onClick={() => sendTestEmail(c)}
                              >
                                {busy === `test-${c.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <PaperPlaneTilt className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Send test email
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy === `rotate-${c.id}`}
                                onClick={() => rotateSecret(c)}
                              >
                                {busy === `rotate-${c.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Key className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Rotate secret
                              </Button>
                            </>
                          ) : social ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  busy === `test-${c.id}` ||
                                  c.status === "disabled"
                                }
                                onClick={() => sendTestSocial(c)}
                              >
                                {busy === `test-${c.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <PaperPlaneTilt className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Send test message
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  busy === `oauth-${c.type}` ||
                                  !oauthConfigured[
                                    c.type as "facebook" | "instagram" | "x"
                                  ]
                                }
                                onClick={() =>
                                  startSocialConnect(
                                    c.type as "facebook" | "instagram" | "x",
                                  )
                                }
                              >
                                {busy === `oauth-${c.type}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ArrowsClockwise className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Reconnect
                              </Button>
                            </>
                          ) : oauthEmail ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  busy === `test-${c.id}` ||
                                  c.status === "disabled"
                                }
                                onClick={() => sendTestEmail(c)}
                              >
                                {busy === `test-${c.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <PaperPlaneTilt className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Send test email
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy === `sync-${c.id}`}
                                onClick={() =>
                                  run(
                                    `sync-${c.id}`,
                                    () =>
                                      api(`/api/manage/channels/${c.id}/sync`, {
                                        method: "POST",
                                      }),
                                    "Inbox synced.",
                                  )
                                }
                              >
                                {busy === `sync-${c.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ArrowsClockwise className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Sync
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  busy ===
                                    `email-oauth-${String(c.config.provider ?? "")}` ||
                                  !emailConfigured[
                                    c.config
                                      .provider as EmailOAuthProvider
                                  ]
                                }
                                onClick={() =>
                                  startEmailConnect(
                                    c.config.provider as EmailOAuthProvider,
                                  )
                                }
                              >
                                {busy ===
                                `email-oauth-${String(c.config.provider ?? "")}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ArrowsClockwise className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Reconnect
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy === `sync-${c.id}`}
                                onClick={() =>
                                  run(
                                    `sync-${c.id}`,
                                    () =>
                                      api(`/api/manage/channels/${c.id}/sync`, {
                                        method: "POST",
                                      }),
                                    "Inbox synced.",
                                  )
                                }
                              >
                                {busy === `sync-${c.id}` ? (
                                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ArrowsClockwise className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Sync
                              </Button>
                              {graph && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy === `sub-${c.id}`}
                                  onClick={() =>
                                    run(
                                      `sub-${c.id}`,
                                      () =>
                                        api(
                                          `/api/manage/channels/${c.id}/subscription`,
                                          {
                                            method: c.subscriptionId
                                              ? "PATCH"
                                              : "POST",
                                          },
                                        ),
                                      c.subscriptionId
                                        ? "Subscription renewed."
                                        : "Subscription created.",
                                    )
                                  }
                                >
                                  {busy === `sub-${c.id}` ? (
                                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Lightning className="h-3.5 w-3.5" />
                                  )}
                                  {""}
                                  {c.subscriptionId ? "Renew" : "Subscribe"}
                                </Button>
                              )}
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === `edit-${c.id}`}
                            onClick={() =>
                              editingId === c.id
                                ? setEditingId(null)
                                : startEdit(c)
                            }
                          >
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === `toggle-${c.id}`}
                            onClick={() =>
                              run(`toggle-${c.id}`, () =>
                                api(`/api/manage/channels/${c.id}`, {
                                  method: "PATCH",
                                  body: {
                                    status:
                                      c.status === "disabled"
                                        ? "active"
                                        : "disabled",
                                  },
                                }),
                              )
                            }
                          >
                            <Plug className="h-3.5 w-3.5" />{" "}
                            {c.status === "disabled" ? "Enable" : "Disable"}
                          </Button>
                          {!inbound &&
                            !social &&
                            !smtp &&
                            !oauthEmail &&
                            c.hasSecret && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              disabled={busy === `secret-${c.id}`}
                              onClick={() =>
                                run(
                                  `secret-${c.id}`,
                                  () =>
                                    api(`/api/manage/channels/${c.id}`, {
                                      method: "PATCH",
                                      body: { clearSecret: true },
                                    }),
                                  "Stored secret removed.",
                                )
                              }
                            >
                              <Trash className="h-3.5 w-3.5" /> Secret
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            disabled={busy === `delete-${c.id}`}
                            onClick={() => deleteChannel(c)}
                          >
                            {busy === `delete-${c.id}` ? (
                              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash className="h-3.5 w-3.5" />
                            )}
                            {""}
                            Delete
                          </Button>
                        </div>
                      )}
                    </div>
                    {c.lastError && (
                      <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        Last error: {c.lastError}
                      </p>
                    )}
                    {editingId === c.id && (
                      <form
                        onSubmit={(e) => saveEdit(e, c)}
                        className="space-y-3 rounded-lg border bg-muted/40 p-4"
                      >
                        <p className="text-sm font-medium">
                          Edit connection
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            {TYPE_LABEL[c.type] ?? c.type}
                          </span>
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <Label htmlFor={`edit-name-${c.id}`}>
                              Display name
                            </Label>
                            <Input
                              id={`edit-name-${c.id}`}
                              required
                              value={editForm.name}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  name: e.target.value,
                                })
                              }
                            />
                          </div>
                          {!social &&
                            !oauthEmail &&
                            (c.type === "whatsapp" ? (
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-address-${c.id}`}>
                                  Phone number
                                </Label>
                                <Input
                                  id={`edit-address-${c.id}`}
                                  required
                                  value={editForm.address}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      address: e.target.value,
                                    })
                                  }
                                  placeholder="+2348012345678"
                                />
                              </div>
                            ) : c.type === "teams" ? (
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-address-${c.id}`}>
                                  Team id
                                </Label>
                                <Input
                                  id={`edit-address-${c.id}`}
                                  required
                                  value={editForm.address}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      address: e.target.value,
                                    })
                                  }
                                  placeholder="team:..."
                                />
                              </div>
                            ) : SMS_TYPES.has(c.type as ChannelType) ? (
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-address-${c.id}`}>
                                  {c.type === "textbee"
                                    ? "Device phone number / sender id"
                                    : "Sender id"}
                                </Label>
                                <Input
                                  id={`edit-address-${c.id}`}
                                  required
                                  value={editForm.address}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      address: e.target.value,
                                    })
                                  }
                                  placeholder={
                                    c.type === "textbee"
                                      ? "+2348012345678"
                                      : "DeskNaija"
                                  }
                                />
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-address-${c.id}`}>
                                  {c.type === "smtp"
                                    ? "From email"
                                    : c.type === "email_inbound"
                                      ? "Mailbox address"
                                      : "Mailbox address"}
                                </Label>
                                <Input
                                  id={`edit-address-${c.id}`}
                                  type="email"
                                  required
                                  value={editForm.address}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      address: e.target.value,
                                    })
                                  }
                                />
                              </div>
                            ))}

                          {c.type === "email_graph" && (
                            <>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-tenant-${c.id}`}>
                                  Entra tenant id
                                </Label>
                                <Input
                                  id={`edit-tenant-${c.id}`}
                                  value={editForm.tenantId}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      tenantId: e.target.value,
                                    })
                                  }
                                  placeholder="Optional if GRAPH_TENANT_ID is set"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-client-${c.id}`}>
                                  Application (client) id
                                </Label>
                                <Input
                                  id={`edit-client-${c.id}`}
                                  value={editForm.clientId}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      clientId: e.target.value,
                                    })
                                  }
                                  placeholder="Optional if GRAPH_CLIENT_ID is set"
                                />
                              </div>
                            </>
                          )}

                          {c.type === "whatsapp" && (
                            <div className="space-y-1.5">
                              <Label htmlFor={`edit-pnid-${c.id}`}>
                                Phone number id
                              </Label>
                              <Input
                                id={`edit-pnid-${c.id}`}
                                required
                                value={editForm.phoneNumberId}
                                onChange={(e) =>
                                  setEditForm({
                                    ...editForm,
                                    phoneNumberId: e.target.value,
                                  })
                                }
                                placeholder="123456789012345"
                              />
                            </div>
                          )}

                          {c.type === "teams" && (
                            <>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-teamid-${c.id}`}>
                                  Team id
                                </Label>
                                <Input
                                  id={`edit-teamid-${c.id}`}
                                  required
                                  value={editForm.teamId}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      teamId: e.target.value,
                                    })
                                  }
                                  placeholder="team:..."
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-channelid-${c.id}`}>
                                  Channel id (optional)
                                </Label>
                                <Input
                                  id={`edit-channelid-${c.id}`}
                                  value={editForm.channelId}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      channelId: e.target.value,
                                    })
                                  }
                                />
                              </div>
                            </>
                          )}

                          {c.type === "smtp" && (
                            <>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-smtp-host-${c.id}`}>
                                  SMTP host
                                </Label>
                                <Input
                                  id={`edit-smtp-host-${c.id}`}
                                  required
                                  value={editForm.host}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      host: e.target.value,
                                    })
                                  }
                                  placeholder="smtp.zeptomail.com"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-smtp-port-${c.id}`}>
                                  Port
                                </Label>
                                <Input
                                  id={`edit-smtp-port-${c.id}`}
                                  type="number"
                                  min={1}
                                  max={65535}
                                  required
                                  value={editForm.port}
                                  onChange={(e) => {
                                    const port = e.target.value;
                                    setEditForm({
                                      ...editForm,
                                      port,
                                      secure:
                                        port === "465"
                                          ? true
                                          : port === "587"
                                            ? false
                                            : editForm.secure,
                                    });
                                  }}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-smtp-secure-${c.id}`}>
                                  Encryption
                                </Label>
                                <select
                                  id={`edit-smtp-secure-${c.id}`}
                                  value={editForm.secure ? "tls" : "starttls"}
                                  onChange={(e) => {
                                    const secure = e.target.value === "tls";
                                    setEditForm({
                                      ...editForm,
                                      secure,
                                      port:
                                        editForm.port === "587" ||
                                        editForm.port === "465"
                                          ? secure
                                            ? "465"
                                            : "587"
                                          : editForm.port,
                                    });
                                  }}
                                  className="flex h-10 w-full cursor-pointer appearance-none rounded-md border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground"
                                >
                                  <option value="starttls">
                                    STARTTLS (port 587)
                                  </option>
                                  <option value="tls">
                                    Implicit TLS / SSL (port 465)
                                  </option>
                                </select>
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-smtp-user-${c.id}`}>
                                  SMTP username
                                </Label>
                                <Input
                                  id={`edit-smtp-user-${c.id}`}
                                  value={editForm.username}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      username: e.target.value,
                                    })
                                  }
                                  placeholder="emailapikey"
                                  autoComplete="off"
                                />
                              </div>
                            </>
                          )}

                          {c.type === "email_imap" && (
                            <>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-imap-host-${c.id}`}>
                                  IMAP host
                                </Label>
                                <Input
                                  id={`edit-imap-host-${c.id}`}
                                  required
                                  value={editForm.imapHost}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      imapHost: e.target.value,
                                    })
                                  }
                                  placeholder="imap.gmail.com"
                                  autoComplete="off"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-imap-port-${c.id}`}>
                                  IMAP port
                                </Label>
                                <Input
                                  id={`edit-imap-port-${c.id}`}
                                  type="number"
                                  min={1}
                                  max={65535}
                                  required
                                  value={editForm.imapPort}
                                  onChange={(e) => {
                                    const port = e.target.value;
                                    setEditForm({
                                      ...editForm,
                                      imapPort: port,
                                      imapSecure:
                                        port === "993"
                                          ? true
                                          : port === "143"
                                            ? false
                                            : editForm.imapSecure,
                                    });
                                  }}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-imap-secure-${c.id}`}>
                                  IMAP encryption
                                </Label>
                                <select
                                  id={`edit-imap-secure-${c.id}`}
                                  value={
                                    editForm.imapSecure ? "tls" : "starttls"
                                  }
                                  onChange={(e) => {
                                    const secure = e.target.value === "tls";
                                    setEditForm({
                                      ...editForm,
                                      imapSecure: secure,
                                      imapPort:
                                        editForm.imapPort === "993" ||
                                        editForm.imapPort === "143"
                                          ? secure
                                            ? "993"
                                            : "143"
                                          : editForm.imapPort,
                                    });
                                  }}
                                  className="flex h-10 w-full cursor-pointer appearance-none rounded-md border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground"
                                >
                                  <option value="tls">
                                    Implicit TLS / SSL (port 993)
                                  </option>
                                  <option value="starttls">
                                    STARTTLS (port 143)
                                  </option>
                                </select>
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-imap-smtp-host-${c.id}`}>
                                  SMTP host
                                </Label>
                                <Input
                                  id={`edit-imap-smtp-host-${c.id}`}
                                  required
                                  value={editForm.imapSmtpHost}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      imapSmtpHost: e.target.value,
                                    })
                                  }
                                  placeholder="smtp.gmail.com"
                                  autoComplete="off"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-imap-smtp-port-${c.id}`}>
                                  SMTP port
                                </Label>
                                <Input
                                  id={`edit-imap-smtp-port-${c.id}`}
                                  type="number"
                                  min={1}
                                  max={65535}
                                  required
                                  value={editForm.imapSmtpPort}
                                  onChange={(e) => {
                                    const port = e.target.value;
                                    setEditForm({
                                      ...editForm,
                                      imapSmtpPort: port,
                                      imapSmtpSecure:
                                        port === "465"
                                          ? true
                                          : port === "587"
                                            ? false
                                            : editForm.imapSmtpSecure,
                                    });
                                  }}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-imap-smtp-secure-${c.id}`}>
                                  SMTP encryption
                                </Label>
                                <select
                                  id={`edit-imap-smtp-secure-${c.id}`}
                                  value={
                                    editForm.imapSmtpSecure ? "tls" : "starttls"
                                  }
                                  onChange={(e) => {
                                    const secure = e.target.value === "tls";
                                    setEditForm({
                                      ...editForm,
                                      imapSmtpSecure: secure,
                                      imapSmtpPort:
                                        editForm.imapSmtpPort === "465" ||
                                        editForm.imapSmtpPort === "587"
                                          ? secure
                                            ? "465"
                                            : "587"
                                          : editForm.imapSmtpPort,
                                    });
                                  }}
                                  className="flex h-10 w-full cursor-pointer appearance-none rounded-md border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground"
                                >
                                  <option value="starttls">
                                    STARTTLS (port 587)
                                  </option>
                                  <option value="tls">
                                    Implicit TLS / SSL (port 465)
                                  </option>
                                </select>
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-imap-user-${c.id}`}>
                                  Mailbox username
                                </Label>
                                <Input
                                  id={`edit-imap-user-${c.id}`}
                                  required
                                  value={editForm.imapUsername}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      imapUsername: e.target.value,
                                    })
                                  }
                                  placeholder="support@yourcompany.com"
                                  autoComplete="off"
                                />
                              </div>
                            </>
                          )}

                          {c.type === "textbee" && (
                            <div className="space-y-1.5">
                              <Label htmlFor={`edit-deviceid-${c.id}`}>
                                TextBee device id
                              </Label>
                              <Input
                                id={`edit-deviceid-${c.id}`}
                                required
                                value={editForm.deviceId}
                                onChange={(e) =>
                                  setEditForm({
                                    ...editForm,
                                    deviceId: e.target.value,
                                  })
                                }
                                placeholder="Device id from the TextBee dashboard"
                              />
                            </div>
                          )}

                          {c.type === "sms_gateway" && (
                            <>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-endpoint-${c.id}`}>
                                  Gateway endpoint URL
                                </Label>
                                <Input
                                  id={`edit-endpoint-${c.id}`}
                                  required
                                  value={editForm.endpoint}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      endpoint: e.target.value,
                                    })
                                  }
                                  placeholder="https://api.sms-provider.example/send"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-auth-header-${c.id}`}>
                                  Auth header name
                                </Label>
                                <Input
                                  id={`edit-auth-header-${c.id}`}
                                  value={editForm.authHeader}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      authHeader: e.target.value,
                                    })
                                  }
                                  placeholder="Authorization"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-auth-scheme-${c.id}`}>
                                  Auth header scheme
                                </Label>
                                <Input
                                  id={`edit-auth-scheme-${c.id}`}
                                  value={editForm.authScheme}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      authScheme: e.target.value,
                                    })
                                  }
                                  placeholder="Bearer (blank = raw key)"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-sender-field-${c.id}`}>
                                  Sender field
                                </Label>
                                <Input
                                  id={`edit-sender-field-${c.id}`}
                                  value={editForm.senderField}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      senderField: e.target.value,
                                    })
                                  }
                                  placeholder="sender"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-to-field-${c.id}`}>
                                  Recipient field
                                </Label>
                                <Input
                                  id={`edit-to-field-${c.id}`}
                                  value={editForm.toField}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      toField: e.target.value,
                                    })
                                  }
                                  placeholder="to"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`edit-message-field-${c.id}`}>
                                  Message field
                                </Label>
                                <Input
                                  id={`edit-message-field-${c.id}`}
                                  value={editForm.messageField}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      messageField: e.target.value,
                                    })
                                  }
                                  placeholder="message"
                                />
                              </div>
                            </>
                          )}
                        </div>

                        {social ? (
                          <p className="text-xs text-muted-foreground">
                            Social account credentials are managed by Reconnect.
                            Rename the channel here; reconnect to update the
                            account or tokens.
                          </p>
                        ) : oauthEmail ? (
                          <p className="text-xs text-muted-foreground">
                            Mailbox authorization is managed by Reconnect.
                            Rename the channel here; use Reconnect to re-authorize
                            the mailbox or change its tokens.
                          </p>
                        ) : c.type !== "email_inbound" ? (
                          <div className="space-y-1.5">
                            <Label htmlFor={`edit-secret-${c.id}`}>
                              {c.type === "smtp" || c.type === "email_imap"
                                ? c.type === "email_imap"
                                  ? "New mailbox password / app password"
                                  : "New password / API token"
                                : c.type === "whatsapp"
                                  ? "New access token"
                                  : c.type === "teams"
                                    ? "New Teams access token"
                                    : c.type === "textbee"
                                      ? "New TextBee API key"
                                      : c.type === "sms_gateway"
                                        ? "New API key / webhook secret"
                                        : "New client secret"}
                            </Label>
                            <Input
                              id={`edit-secret-${c.id}`}
                              type="password"
                              value={editForm.secret}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  secret: e.target.value,
                                })
                              }
                              placeholder="Leave blank to keep the stored secret"
                              autoComplete="new-password"
                            />
                            <p className="text-xs text-muted-foreground">
                              Stored encrypted and never returned by the API.
                              Leave blank unless rotating credentials.
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Use Rotate secret to change the webhook signing
                            secret for an inbound email channel.
                          </p>
                        )}

                        <div className="flex justify-end gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="submit"
                            variant="brand"
                            disabled={busy === `edit-${c.id}`}
                          >
                            {busy === `edit-${c.id}` ? (
                              <CircleNotch className="h-4 w-4 animate-spin" />
                            ) : (
                              <Check className="h-4 w-4" />
                            )}
                            {""}
                            Save changes
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {canManage && !showForm && (
            <Button variant="outline" onClick={() => setShowForm(true)}>
              <Plus className="h-4 w-4" /> Connect channel
            </Button>
          )}

          {canManage && showForm && (
            <form
              onSubmit={create}
              className="space-y-3 rounded-lg border bg-muted/40 p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ch-name">Display name</Label>
                  <Input
                    id="ch-name"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Support mailbox"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ch-type">Channel type</Label>
                  <select
                    id="ch-type"
                    value={form.type}
                    onChange={(e) =>
                      setForm({ ...form, type: e.target.value as ChannelType })
                    }
                    className="flex h-10 w-full cursor-pointer appearance-none rounded-md border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground"
                  >
                    <option value="email_graph">
                      Microsoft 365 email (Graph)
                    </option>
                    <option value="smtp">
                      Generic SMTP (ZeptoMail, Brevo, ...)
                    </option>
                    <option value="email_imap">
                      IMAP / SMTP mailbox (app password)
                    </option>
                    <option value="email_inbound">
                      Inbound email (forwarding webhook)
                    </option>
                    <option value="whatsapp">WhatsApp Cloud</option>
                    <option value="teams">Microsoft Teams</option>
                    <option value="textbee">TextBee SMS (Android device)</option>
                    <option value="sms_gateway">
                      Generic HTTP SMS gateway
                    </option>
                  </select>
                </div>
                {form.type === "textbee" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">
                        Device phone number / sender id
                      </Label>
                      <Input
                        id="ch-address"
                        required
                        value={form.address}
                        onChange={(e) =>
                          setForm({ ...form, address: e.target.value })
                        }
                        placeholder="+2348012345678"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-deviceid">TextBee device id</Label>
                      <Input
                        id="ch-deviceid"
                        required
                        value={form.deviceId}
                        onChange={(e) =>
                          setForm({ ...form, deviceId: e.target.value })
                        }
                        placeholder="Device id from the TextBee dashboard"
                        autoComplete="off"
                      />
                    </div>
                  </>
                ) : form.type === "sms_gateway" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">Sender id</Label>
                      <Input
                        id="ch-address"
                        required
                        value={form.address}
                        onChange={(e) =>
                          setForm({ ...form, address: e.target.value })
                        }
                        placeholder="DeskNaija"
                      />
                      <p className="text-xs text-muted-foreground">
                        Sent as the sender field on outbound messages; also
                        identifies this channel.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-endpoint">Gateway endpoint URL</Label>
                      <Input
                        id="ch-endpoint"
                        required
                        value={form.smsEndpoint}
                        onChange={(e) =>
                          setForm({ ...form, smsEndpoint: e.target.value })
                        }
                        placeholder="https://api.sms-provider.example/send"
                        autoComplete="off"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-auth-header">
                        Auth header name
                      </Label>
                      <Input
                        id="ch-auth-header"
                        value={form.smsAuthHeader}
                        onChange={(e) =>
                          setForm({ ...form, smsAuthHeader: e.target.value })
                        }
                        placeholder="Authorization"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-auth-scheme">
                        Auth header scheme
                      </Label>
                      <Input
                        id="ch-auth-scheme"
                        value={form.smsAuthScheme}
                        onChange={(e) =>
                          setForm({ ...form, smsAuthScheme: e.target.value })
                        }
                        placeholder="Bearer (blank = raw key)"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-sender-field">Sender field</Label>
                      <Input
                        id="ch-sender-field"
                        value={form.smsSenderField}
                        onChange={(e) =>
                          setForm({ ...form, smsSenderField: e.target.value })
                        }
                        placeholder="sender"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-to-field">Recipient field</Label>
                      <Input
                        id="ch-to-field"
                        value={form.smsToField}
                        onChange={(e) =>
                          setForm({ ...form, smsToField: e.target.value })
                        }
                        placeholder="to"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-message-field">Message field</Label>
                      <Input
                        id="ch-message-field"
                        value={form.smsMessageField}
                        onChange={(e) =>
                          setForm({ ...form, smsMessageField: e.target.value })
                        }
                        placeholder="message"
                      />
                    </div>
                  </>
                ) : form.type === "whatsapp" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">Phone number</Label>
                      <Input
                        id="ch-address"
                        required
                        value={form.address}
                        onChange={(e) =>
                          setForm({ ...form, address: e.target.value })
                        }
                        placeholder="+2348012345678"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-pnid">Phone number id</Label>
                      <Input
                        id="ch-pnid"
                        required
                        value={form.phoneNumberId}
                        onChange={(e) =>
                          setForm({ ...form, phoneNumberId: e.target.value })
                        }
                        placeholder="123456789012345"
                      />
                    </div>
                  </>
                ) : form.type === "teams" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">Team id</Label>
                      <Input
                        id="ch-address"
                        required
                        value={form.address}
                        onChange={(e) =>
                          setForm({ ...form, address: e.target.value })
                        }
                        placeholder="team:..."
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-teamid">Team id</Label>
                      <Input
                        id="ch-teamid"
                        required
                        value={form.teamId}
                        onChange={(e) =>
                          setForm({ ...form, teamId: e.target.value })
                        }
                        placeholder="team:..."
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-channelid">
                        Channel id (optional)
                      </Label>
                      <Input
                        id="ch-channelid"
                        value={form.channelId}
                        onChange={(e) =>
                          setForm({ ...form, channelId: e.target.value })
                        }
                        placeholder="optional channel inside the team"
                      />
                    </div>
                  </>
                ) : form.type === "smtp" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">From email</Label>
                      <Input
                        id="ch-address"
                        type="email"
                        required
                        value={form.address}
                        onChange={(e) =>
                          setForm({ ...form, address: e.target.value })
                        }
                        placeholder="support@yourcompany.ng"
                      />
                      <p className="text-xs text-muted-foreground">
                        Outbound mail is sent from this address; verify it (or
                        its domain) with your SMTP provider.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-smtp-host">SMTP host</Label>
                      <Input
                        id="ch-smtp-host"
                        required
                        value={form.smtpHost}
                        onChange={(e) =>
                          setForm({ ...form, smtpHost: e.target.value })
                        }
                        placeholder="smtp.zeptomail.com"
                        autoComplete="off"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-smtp-port">Port</Label>
                      <Input
                        id="ch-smtp-port"
                        type="number"
                        min={1}
                        max={65535}
                        required
                        value={form.smtpPort}
                        onChange={(e) => {
                          const port = e.target.value;
                          setForm({
                            ...form,
                            smtpPort: port,
                            smtpSecure:
                              port === "465"
                                ? true
                                : port === "587"
                                  ? false
                                  : form.smtpSecure,
                          });
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-smtp-secure">Encryption</Label>
                      <select
                        id="ch-smtp-secure"
                        value={form.smtpSecure ? "tls" : "starttls"}
                        onChange={(e) => {
                          const secure = e.target.value === "tls";
                          setForm({
                            ...form,
                            smtpSecure: secure,
                            smtpPort:
                              form.smtpPort === "587" || form.smtpPort === "465"
                                ? secure
                                  ? "465"
                                  : "587"
                                : form.smtpPort,
                          });
                        }}
                        className="flex h-10 w-full cursor-pointer appearance-none rounded-md border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground"
                      >
                        <option value="starttls">STARTTLS (port 587)</option>
                        <option value="tls">
                          Implicit TLS / SSL (port 465)
                        </option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-smtp-user">SMTP username</Label>
                      <Input
                        id="ch-smtp-user"
                        value={form.smtpUsername}
                        onChange={(e) =>
                          setForm({ ...form, smtpUsername: e.target.value })
                        }
                        placeholder="emailapikey"
                        autoComplete="off"
                      />
                      <p className="text-xs text-muted-foreground">
                        ZeptoMail uses the literal username{" "}
                        <code className="rounded bg-muted px-1">
                          emailapikey
                        </code>
                        . Leave username and password blank only for an
                        unauthenticated local relay.
                      </p>
                    </div>
                  </>
                ) : form.type === "email_imap" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">Mailbox address</Label>
                      <Input
                        id="ch-address"
                        type="email"
                        required
                        value={form.address}
                        onChange={(e) =>
                          setForm({ ...form, address: e.target.value })
                        }
                        placeholder="support@yourcompany.com"
                      />
                      <p className="text-xs text-muted-foreground">
                        Used as the From address for replies and the default
                        IMAP/SMTP username.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-imap-host">IMAP host</Label>
                      <Input
                        id="ch-imap-host"
                        required
                        value={form.imapHost}
                        onChange={(e) =>
                          setForm({ ...form, imapHost: e.target.value })
                        }
                        placeholder="imap.gmail.com"
                        autoComplete="off"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-imap-port">IMAP port</Label>
                      <Input
                        id="ch-imap-port"
                        type="number"
                        min={1}
                        max={65535}
                        required
                        value={form.imapPort}
                        onChange={(e) => {
                          const port = e.target.value;
                          setForm({
                            ...form,
                            imapPort: port,
                            imapSecure:
                              port === "993"
                                ? true
                                : port === "143"
                                  ? false
                                  : form.imapSecure,
                          });
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-imap-secure">IMAP encryption</Label>
                      <select
                        id="ch-imap-secure"
                        value={form.imapSecure ? "tls" : "starttls"}
                        onChange={(e) => {
                          const secure = e.target.value === "tls";
                          setForm({
                            ...form,
                            imapSecure: secure,
                            imapPort:
                              form.imapPort === "993" || form.imapPort === "143"
                                ? secure
                                  ? "993"
                                  : "143"
                                : form.imapPort,
                          });
                        }}
                        className="flex h-10 w-full cursor-pointer appearance-none rounded-md border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground"
                      >
                        <option value="tls">
                          Implicit TLS / SSL (port 993)
                        </option>
                        <option value="starttls">
                          STARTTLS (port 143)
                        </option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-imap-smtp-host">SMTP host</Label>
                      <Input
                        id="ch-imap-smtp-host"
                        required
                        value={form.imapSmtpHost}
                        onChange={(e) =>
                          setForm({ ...form, imapSmtpHost: e.target.value })
                        }
                        placeholder="smtp.gmail.com"
                        autoComplete="off"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-imap-smtp-port">SMTP port</Label>
                      <Input
                        id="ch-imap-smtp-port"
                        type="number"
                        min={1}
                        max={65535}
                        required
                        value={form.imapSmtpPort}
                        onChange={(e) => {
                          const port = e.target.value;
                          setForm({
                            ...form,
                            imapSmtpPort: port,
                            imapSmtpSecure:
                              port === "465"
                                ? true
                                : port === "587"
                                  ? false
                                  : form.imapSmtpSecure,
                          });
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-imap-smtp-secure">
                        SMTP encryption
                      </Label>
                      <select
                        id="ch-imap-smtp-secure"
                        value={form.imapSmtpSecure ? "tls" : "starttls"}
                        onChange={(e) => {
                          const secure = e.target.value === "tls";
                          setForm({
                            ...form,
                            imapSmtpSecure: secure,
                            imapSmtpPort:
                              form.imapSmtpPort === "465" ||
                              form.imapSmtpPort === "587"
                                ? secure
                                  ? "465"
                                  : "587"
                                : form.imapSmtpPort,
                          });
                        }}
                        className="flex h-10 w-full cursor-pointer appearance-none rounded-md border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground"
                      >
                        <option value="starttls">STARTTLS (port 587)</option>
                        <option value="tls">
                          Implicit TLS / SSL (port 465)
                        </option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-imap-user">Mailbox username</Label>
                      <Input
                        id="ch-imap-user"
                        value={form.imapUsername}
                        onChange={(e) =>
                          setForm({ ...form, imapUsername: e.target.value })
                        }
                        placeholder="Defaults to the mailbox address"
                        autoComplete="off"
                      />
                    </div>
                  </>
                ) : form.type === "email_inbound" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="ch-address">Support mailbox address</Label>
                    <Input
                      id="ch-address"
                      type="email"
                      required
                      value={form.address}
                      onChange={(e) =>
                        setForm({ ...form, address: e.target.value })
                      }
                      placeholder="support@yourcompany.ng"
                    />
                    <p className="text-xs text-muted-foreground">
                      The address customers write to. Forward it (or point your
                      provider&apos;s inbound webhook) at the webhook URL
                      created with this channel.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">Mailbox address</Label>
                      <Input
                        id="ch-address"
                        type="email"
                        required
                        value={form.address}
                        onChange={(e) =>
                          setForm({ ...form, address: e.target.value })
                        }
                        placeholder="support@yourcompany.ng"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-tenant">Entra tenant id</Label>
                      <Input
                        id="ch-tenant"
                        value={form.tenantId}
                        onChange={(e) =>
                          setForm({ ...form, tenantId: e.target.value })
                        }
                        placeholder="Optional if GRAPH_TENANT_ID is set"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-client">Application (client) id</Label>
                      <Input
                        id="ch-client"
                        value={form.clientId}
                        onChange={(e) =>
                          setForm({ ...form, clientId: e.target.value })
                        }
                        placeholder="Optional if GRAPH_CLIENT_ID is set"
                      />
                    </div>
                  </>
                )}
              </div>
              {form.type === "email_inbound" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="ch-secret">Webhook secret (optional)</Label>
                  <Input
                    id="ch-secret"
                    type="password"
                    value={form.secret}
                    onChange={(e) =>
                      setForm({ ...form, secret: e.target.value })
                    }
                    placeholder="Leave blank to generate a strong secret"
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">
                    Stored encrypted and shown once. If blank, a secret is
                    generated and revealed after creating the channel; you can
                    rotate it at any time.
                  </p>
                </div>
              ) : form.type === "textbee" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="ch-secret">TextBee API key</Label>
                  <Input
                    id="ch-secret"
                    type="password"
                    required
                    value={form.secret}
                    onChange={(e) =>
                      setForm({ ...form, secret: e.target.value })
                    }
                    placeholder="API key from the TextBee dashboard"
                    autoComplete="new-password"
                  />
                  <p className="text-xs text-muted-foreground">
                    Stored encrypted and sent as the x-api-key header to
                    TextBee. Never returned by the API.
                  </p>
                </div>
              ) : form.type === "sms_gateway" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="ch-secret">API key / webhook secret</Label>
                  <Input
                    id="ch-secret"
                    type="password"
                    required
                    value={form.secret}
                    onChange={(e) =>
                      setForm({ ...form, secret: e.target.value })
                    }
                    placeholder="Gateway API key or shared webhook secret"
                    autoComplete="new-password"
                  />
                  <p className="text-xs text-muted-foreground">
                    Stored encrypted. Used for the outbound auth header and to
                    verify inbound webhook calls via x-inbound-secret. Shown
                    once after creation.
                  </p>
                </div>
              ) : form.type === "email_imap" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="ch-secret">
                    Mailbox password / app password
                  </Label>
                  <Input
                    id="ch-secret"
                    type="password"
                    required
                    value={form.secret}
                    onChange={(e) =>
                      setForm({ ...form, secret: e.target.value })
                    }
                    placeholder="App password from your mail provider"
                    autoComplete="new-password"
                  />
                  <p className="text-xs text-muted-foreground">
                    Used for IMAP inbox sync and SMTP replies. Many providers
                    (Gmail, Zoho, Outlook, Yahoo) require an app-specific
                    password when 2FA is enabled. Stored encrypted with
                    AES-256-GCM and never returned by the API.
                  </p>
                </div>
              ) : form.type === "smtp" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="ch-secret">SMTP password / API token</Label>
                  <Input
                    id="ch-secret"
                    type="password"
                    required={Boolean(form.smtpUsername)}
                    value={form.secret}
                    onChange={(e) =>
                      setForm({ ...form, secret: e.target.value })
                    }
                    placeholder="ZeptoMail send-mail token or SMTP password"
                    autoComplete="new-password"
                  />
                  <p className="text-xs text-muted-foreground">
                    Sealed with AES-256-GCM and never returned by the API.
                    Required when an SMTP username is set.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="ch-secret">
                    {form.type === "whatsapp"
                      ? "Access token"
                      : form.type === "teams"
                        ? "Teams access token"
                        : "Client secret"}
                  </Label>
                  <Input
                    id="ch-secret"
                    type="password"
                    value={form.secret}
                    onChange={(e) =>
                      setForm({ ...form, secret: e.target.value })
                    }
                    placeholder="Stored encrypted; leave blank to use env"
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">
                    Secrets are sealed with AES-256-GCM and never returned by
                    the API.
                  </p>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowForm(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="brand"
                  disabled={busy === "create"}
                >
                  {busy === "create" ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plug className="h-4 w-4" />
                  )}{" "}
                  Connect
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function PendingSocialPicker({
  pending,
  busy,
  onComplete,
}: {
  pending: PendingSocialOAuth;
  busy: boolean;
  onComplete: (accountKeys: string[]) => void | Promise<void>;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const toggle = (key: string) =>
    setSelected((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  return (
    <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
      <div>
        <p className="text-sm font-medium">
          Choose which {pending.platform} accounts to add
        </p>
        <p className="text-xs text-muted-foreground">
          The provider returned these accounts. Selected accounts become support
          channels and are subscribed to the app webhook automatically.
        </p>
      </div>
      <div className="space-y-2">
        {pending.accounts.map((account) => {
          const active = selected.includes(account.key);
          return (
            <button
              key={account.key}
              type="button"
              onClick={() => toggle(account.key)}
              className={cn(
                "flex w-full items-center gap-3 rounded-md border p-3 text-left transition-colors",
                active
                  ? "border-primary bg-primary/10"
                  : "border-border bg-card hover:bg-muted/50",
              )}
            >
              <span
                className={cn(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded border",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input",
                )}
              >
                {active && <Check className="h-3.5 w-3.5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {account.name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {account.type} · {account.address}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="brand"
          disabled={busy || selected.length === 0}
          onClick={() => onComplete(selected)}
        >
          {busy ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plug className="h-3.5 w-3.5" />
          )}
          {""}
          Connect selected ({selected.length})
        </Button>
      </div>
    </div>
  );
}
