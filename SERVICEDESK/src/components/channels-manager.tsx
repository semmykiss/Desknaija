"use client";

import { useState } from "react";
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
  AlertTriangle,
  Check,
  ExternalLink,
  Facebook,
  Inbox,
  Instagram,
  KeyRound,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Twitter,
  Zap,
} from "lucide-react";

export type ChannelType =
  | "email_graph"
  | "smtp"
  | "whatsapp"
  | "teams"
  | "email_inbound"
  | "facebook"
  | "instagram"
  | "x";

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
    icon: Facebook,
    envHint: "META_APP_ID and META_APP_SECRET",
  },
  {
    platform: "instagram" as const,
    label: "Instagram Business",
    icon: Instagram,
    envHint: "META_APP_ID and META_APP_SECRET",
  },
  {
    platform: "x" as const,
    label: "X (Twitter)",
    icon: Twitter,
    envHint: "X_CLIENT_ID and X_CLIENT_SECRET",
  },
];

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
  email_inbound: "Inbound email",
  whatsapp: "WhatsApp",
  teams: "Teams",
  facebook: "Facebook",
  instagram: "Instagram",
  x: "X",
};

const SOCIAL_TYPES = new Set<ChannelType>(["facebook", "instagram", "x"]);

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
  secret: string;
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
  secret: "",
};

export function ChannelsManager({
  channels,
  canManage,
  encryptionReady,
  pendingSocial = [],
  socialOAuthConfigured = { facebook: false, instagram: false, x: false },
  socialChannelsEnabled = false,
  socialCallback,
}: {
  channels: ChannelRow[];
  canManage: boolean;
  encryptionReady: boolean;
  pendingSocial?: PendingSocialOAuth[];
  socialOAuthConfigured?: Record<"facebook" | "instagram" | "x", boolean>;
  socialChannelsEnabled?: boolean;
  socialCallback?: { connected?: boolean; error?: string };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(socialCallback?.error ?? "");
  const [notice, setNotice] = useState(
    socialCallback?.connected
      ? "Social account connected and subscribed to the app webhook."
      : "",
  );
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
          : r?.row?.type === "smtp"
            ? "SMTP connection saved. Use Send test email to verify delivery."
            : "Channel connected. Run a sync to pull the inbox.",
    );
    if (!created) return;
    const createdType = created.row?.type;
    if (createdType === "email_inbound" && created.row.webhookSecret) {
      setRevealed({
        url: created.row.webhookUrl ?? "",
        secret: created.row.webhookSecret,
        name: created.row.name,
      });
    }
    setForm({ ...EMPTY_FORM });
    setShowForm(false);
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
      secret: "",
    });
  }

  async function saveEdit(e: React.FormEvent, c: ChannelRow) {
    e.preventDefault();
    const social = SOCIAL_TYPES.has(c.type as ChannelType);
    const body: Record<string, unknown> = { name: editForm.name };
    if (!social) body.address = editForm.address;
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
        if (c.type === "smtp") {
          return result.outcome === "sent"
            ? `Test email sent to ${result.to ?? "the workspace admin"} via SMTP.`
            : `SMTP test failed: ${result.error ?? result.reason ?? "unknown error"}.`;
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
            <Inbox className="h-4 w-4" /> Email &amp; messaging channels
          </CardTitle>
          <CardDescription>
            Connect outbound email through a Microsoft Graph mailbox or any
            generic SMTP provider (Zoho ZeptoMail, Brevo, Mailgun, Postmark,
            SES, ...), or add an inbound email address that turns forwarded mail
            into tickets through a signed webhook. Every channel feeds the same
            ingestion pipeline. For Graph, the app registration needs{" "}
            <code className="rounded bg-muted px-1">Mail.ReadWrite</code> and
            {""}
            <code className="rounded bg-muted px-1">Mail.Send</code>, restricted
            to the mailbox with an Exchange Online application access policy.
            For SMTP, enter the provider host, port, username and password/token
            below; credentials are stored encrypted and never returned by the
            API.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!encryptionReady && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/20 bg-warning/10 p-3 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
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
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          )}

          {revealed && (
            <div className="space-y-3 rounded-lg border border-success/30 bg-success/5 p-4">
              <div className="flex items-start gap-2">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-success" />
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

          {socialChannelsEnabled && canManage && (
            <div className="space-y-3 rounded-lg border p-4">
              <div>
                <p className="text-sm font-medium">Social accounts</p>
                <p className="text-xs text-muted-foreground">
                  Connect a Facebook Page, Instagram Business account or X
                  profile through the provider&apos;s authorization screen.
                  Tokens are stored encrypted and webhooks are subscribed
                  automatically.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {SOCIAL_PROVIDERS.map((provider) => {
                  const Icon = provider.icon;
                  const configured = socialOAuthConfigured[provider.platform];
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
                        onClick={() => startSocialConnect(provider.platform)}
                      >
                        {working ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plug className="h-3.5 w-3.5" />
                        )}
                        {""}
                        {connected ? "Reconnect" : "Connect"}
                      </Button>
                      {!configured && (
                        <p className="text-[11px] text-muted-foreground">
                          Set {provider.envHint} on the server.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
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
                const social = SOCIAL_TYPES.has(c.type as ChannelType);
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
                          {!inbound && !social && !smtp && (
                            <>
                              {" "}
                              · Subscription:{" "}
                              {c.subscriptionExpiresAt
                                ? formatRelative(c.subscriptionExpiresAt)
                                : "none"}
                            </>
                          )}
                        </p>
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
                      </div>
                      {canManage && (
                        <div className="flex flex-wrap gap-2">
                          {smtp ? (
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
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Send className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Send test email
                              </Button>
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
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Send className="h-3.5 w-3.5" />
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
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <KeyRound className="h-3.5 w-3.5" />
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
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Send className="h-3.5 w-3.5" />
                                )}
                                {""}
                                Send test message
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  busy === `oauth-${c.type}` ||
                                  !socialOAuthConfigured[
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
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="h-3.5 w-3.5" />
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
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="h-3.5 w-3.5" />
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
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Zap className="h-3.5 w-3.5" />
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
                          {!inbound && !social && !smtp && c.hasSecret && (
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
                              <Trash2 className="h-3.5 w-3.5" /> Secret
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
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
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
                        </div>

                        {social ? (
                          <p className="text-xs text-muted-foreground">
                            Social account credentials are managed by Reconnect.
                            Rename the channel here; reconnect to update the
                            account or tokens.
                          </p>
                        ) : c.type !== "email_inbound" ? (
                          <div className="space-y-1.5">
                            <Label htmlFor={`edit-secret-${c.id}`}>
                              {c.type === "smtp"
                                ? "New password / API token"
                                : c.type === "whatsapp"
                                  ? "New access token"
                                  : c.type === "teams"
                                    ? "New Teams access token"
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
                              <Loader2 className="h-4 w-4 animate-spin" />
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
                    <option value="email_inbound">
                      Inbound email (forwarding webhook)
                    </option>
                    <option value="whatsapp">WhatsApp Cloud</option>
                    <option value="teams">Microsoft Teams</option>
                  </select>
                </div>
                {form.type === "whatsapp" ? (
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
                    <Loader2 className="h-4 w-4 animate-spin" />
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
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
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
