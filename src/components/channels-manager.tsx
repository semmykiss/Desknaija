"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  AlertTriangle,
  ExternalLink,
  Inbox,
  KeyRound,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Zap,
} from "lucide-react";

export type ChannelType = "email_graph" | "whatsapp" | "teams" | "email_inbound";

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
  email_inbound: "Inbound email",
  whatsapp: "WhatsApp",
  teams: "Teams",
};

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
};

export function ChannelsManager({
  channels,
  canManage,
  encryptionReady,
}: {
  channels: ChannelRow[];
  canManage: boolean;
  encryptionReady: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [testTicket, setTestTicket] = useState<TestTicket | null>(null);
  const [revealed, setRevealed] = useState<{ url: string; secret: string; name: string } | null>(null);
  const [showForm, setShowForm] = useState(channels.length === 0);
  const [form, setForm] = useState({ ...EMPTY_FORM });

  async function run(
    key: string,
    fn: () => Promise<unknown>,
    success?: string | ((result: any) => string)
  ): Promise<any | null> {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const result = await fn();
      if (success) setNotice(typeof success === "function" ? success(result) : success);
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
        config: { tenantId: form.tenantId || null, clientId: form.clientId || null },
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
      () => api<{ row: ChannelRowWithSecret }>("/api/manage/channels", { method: "POST", body }),
      (r) =>
        r?.row?.type === "email_inbound"
          ? "Inbound email channel created. Copy the webhook URL and secret now — the secret is shown only once."
          : "Channel connected. Run a sync to pull the inbox."
    );
    if (!created) return;
    if (created.row?.type === "email_inbound" && created.row.webhookSecret) {
      setRevealed({
        url: created.row.webhookUrl ?? "",
        secret: created.row.webhookSecret,
        name: created.row.name,
      });
    }
    setForm({ ...EMPTY_FORM });
    setShowForm(false);
  }

  async function rotateSecret(c: ChannelRow) {
    const res = await run(
      `rotate-${c.id}`,
      () => api<{ row: ChannelRowWithSecret }>(`/api/manage/channels/${c.id}/rotate-secret`, { method: "POST" }),
      "Webhook secret rotated. Update your email provider before it sends more mail."
    );
    if (res?.row?.webhookSecret) {
      setRevealed({ url: res.row.webhookUrl ?? "", secret: res.row.webhookSecret, name: res.row.name });
    }
  }

  async function sendTestEmail(c: ChannelRow) {
    setTestTicket(null);
    const res = await run(
      `test-${c.id}`,
      () => api<{ result: { outcome: string; reason: string | null; ticket: TestTicket | null } }>(
        `/api/manage/channels/${c.id}/test-email`,
        { method: "POST" }
      ),
      (r) => {
        const result = r?.result;
        if (!result) return "Test email sent.";
        if (result.ticket && (result.outcome === "created" || result.outcome === "reply")) {
          return `Test email processed (${result.outcome}): ticket #${result.ticket.number} ${result.ticket.subject}.`;
        }
        return `Test email outcome: ${result.outcome}${result.reason ? ` (${result.reason})` : ""}.`;
      }
    );
    const ticket = res?.result?.ticket;
    if (ticket && (res.result.outcome === "created" || res.result.outcome === "reply")) {
      setTestTicket(ticket);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Inbox className="h-4 w-4" /> Email &amp; messaging channels</CardTitle>
          <CardDescription>
            Connect a shared mailbox with Microsoft Graph, or add an inbound email address that turns forwarded mail
            into tickets through a signed webhook. Every channel feeds the same ingestion pipeline: idempotent
            retries, skip rules and Message-ID threading. For Graph, the app registration needs{" "}
            <code className="rounded bg-muted px-1">Mail.ReadWrite</code> and{" "}
            <code className="rounded bg-muted px-1">Mail.Send</code>, restricted to the mailbox with an Exchange Online
            application access policy.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!encryptionReady && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/20 bg-warning/10 p-3 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <code className="font-medium">APP_ENCRYPTION_KEY</code> is not set, so channel secrets cannot be
                stored. Configure the credentials through environment variables, or set an encryption key first.
              </span>
            </div>
          )}
          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          {notice && (
            <div className="space-y-1 rounded-md bg-success/10 px-3 py-2 text-sm text-success">
              <p>{notice}</p>
              {testTicket && (
                <Link
                  href={`/dashboard/tickets/${testTicket.id}`}
                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                >
                  Open ticket #{testTicket.number} <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          )}

          {revealed && (
            <div className="space-y-3 rounded-lg border border-success/30 bg-success/5 p-4">
              <div className="flex items-start gap-2">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                <div>
                  <p className="text-sm font-medium">Copy these now — the webhook secret is shown only once.</p>
                  <p className="text-xs text-muted-foreground">
                    Channel: {revealed.name}. Configure your email provider to POST to the URL below with the header{" "}
                    <code className="rounded bg-muted px-1">x-inbound-secret</code> (or{" "}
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
              <Button type="button" variant="outline" size="sm" onClick={() => setRevealed(null)}>
                Dismiss
              </Button>
            </div>
          )}

          {channels.length === 0 ? (
            <p className="text-sm text-muted-foreground">No channel connected yet.</p>
          ) : (
            <div className="divide-y rounded-lg border">
              {channels.map((c) => {
                const inbound = c.type === "email_inbound";
                const graph = c.type === "email_graph";
                return (
                  <div key={c.id} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{c.name}</span>
                          <Badge className={cn("border-0", STATUS_STYLE[c.status] ?? "bg-muted")}>{c.status}</Badge>
                          <Badge className="border-0 bg-muted text-muted-foreground">
                            {TYPE_LABEL[c.type] ?? c.type}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-sm text-muted-foreground">{c.address}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Credentials: {CRED_LABEL[c.credentialSource]} · Last activity:{" "}
                          {c.lastSyncAt ? formatRelative(c.lastSyncAt) : "never"}
                          {!inbound && (
                            <> · Subscription: {c.subscriptionExpiresAt ? formatRelative(c.subscriptionExpiresAt) : "none"}</>
                          )}
                        </p>
                        {inbound && c.webhookUrl && (
                          <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                            Webhook: {c.webhookUrl}
                          </p>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex flex-wrap gap-2">
                          {inbound ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy === `test-${c.id}` || c.status === "disabled"}
                                onClick={() => sendTestEmail(c)}
                              >
                                {busy === `test-${c.id}` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Send className="h-3.5 w-3.5" />
                                )}{" "}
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
                                )}{" "}
                                Rotate secret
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
                                    () => api(`/api/manage/channels/${c.id}/sync`, { method: "POST" }),
                                    "Inbox synced."
                                  )
                                }
                              >
                                {busy === `sync-${c.id}` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="h-3.5 w-3.5" />
                                )}{" "}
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
                                        api(`/api/manage/channels/${c.id}/subscription`, {
                                          method: c.subscriptionId ? "PATCH" : "POST",
                                        }),
                                      c.subscriptionId ? "Subscription renewed." : "Subscription created."
                                    )
                                  }
                                >
                                  {busy === `sub-${c.id}` ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Zap className="h-3.5 w-3.5" />
                                  )}{" "}
                                  {c.subscriptionId ? "Renew" : "Subscribe"}
                                </Button>
                              )}
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === `toggle-${c.id}`}
                            onClick={() =>
                              run(`toggle-${c.id}`, () =>
                                api(`/api/manage/channels/${c.id}`, {
                                  method: "PATCH",
                                  body: { status: c.status === "disabled" ? "active" : "disabled" },
                                })
                              )
                            }
                          >
                            <Plug className="h-3.5 w-3.5" /> {c.status === "disabled" ? "Enable" : "Disable"}
                          </Button>
                          {!inbound && c.hasSecret && (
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
                                  "Stored secret removed."
                                )
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Secret
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                    {c.lastError && (
                      <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        Last error: {c.lastError}
                      </p>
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
            <form onSubmit={create} className="space-y-3 rounded-lg border bg-muted/40 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ch-name">Display name</Label>
                  <Input id="ch-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Support mailbox" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ch-type">Channel type</Label>
                  <select
                    id="ch-type"
                    value={form.type}
                    onChange={(e) => setForm({ ...form, type: e.target.value as ChannelType })}
                    className="flex h-10 w-full cursor-pointer appearance-none rounded-[10px] border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground shadow-xs"
                  >
                    <option value="email_graph">Microsoft 365 email (Graph)</option>
                    <option value="email_inbound">Inbound email (forwarding webhook)</option>
                    <option value="whatsapp">WhatsApp Cloud</option>
                    <option value="teams">Microsoft Teams</option>
                  </select>
                </div>
                {form.type === "whatsapp" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">Phone number</Label>
                      <Input id="ch-address" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="+2348012345678" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-pnid">Phone number id</Label>
                      <Input id="ch-pnid" required value={form.phoneNumberId} onChange={(e) => setForm({ ...form, phoneNumberId: e.target.value })} placeholder="123456789012345" />
                    </div>
                  </>
                ) : form.type === "teams" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">Team id</Label>
                      <Input id="ch-address" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="team:..." />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-teamid">Team id</Label>
                      <Input id="ch-teamid" required value={form.teamId} onChange={(e) => setForm({ ...form, teamId: e.target.value })} placeholder="team:..." />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-channelid">Channel id (optional)</Label>
                      <Input id="ch-channelid" value={form.channelId} onChange={(e) => setForm({ ...form, channelId: e.target.value })} placeholder="optional channel inside the team" />
                    </div>
                  </>
                ) : form.type === "email_inbound" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="ch-address">Support mailbox address</Label>
                    <Input id="ch-address" type="email" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="support@yourcompany.ng" />
                    <p className="text-xs text-muted-foreground">
                      The address customers write to. Forward it (or point your provider&apos;s inbound webhook) at the
                      webhook URL created with this channel.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-address">Mailbox address</Label>
                      <Input id="ch-address" type="email" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="support@yourcompany.ng" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-tenant">Entra tenant id</Label>
                      <Input id="ch-tenant" value={form.tenantId} onChange={(e) => setForm({ ...form, tenantId: e.target.value })} placeholder="Optional if GRAPH_TENANT_ID is set" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-client">Application (client) id</Label>
                      <Input id="ch-client" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} placeholder="Optional if GRAPH_CLIENT_ID is set" />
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
                    onChange={(e) => setForm({ ...form, secret: e.target.value })}
                    placeholder="Leave blank to generate a strong secret"
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">
                    Stored encrypted and shown once. If blank, a secret is generated and revealed after creating the
                    channel; you can rotate it at any time.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="ch-secret">{form.type === "whatsapp" ? "Access token" : form.type === "teams" ? "Teams access token" : "Client secret"}</Label>
                  <Input id="ch-secret" type="password" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} placeholder="Stored encrypted; leave blank to use env" autoComplete="off" />
                  <p className="text-xs text-muted-foreground">Secrets are sealed with AES-256-GCM and never returned by the API.</p>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>Cancel</Button>
                <Button type="submit" variant="brand" disabled={busy === "create"}>
                  {busy === "create" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />} Connect
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
