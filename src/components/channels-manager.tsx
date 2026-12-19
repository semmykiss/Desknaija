"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import { AlertTriangle, Inbox, Loader2, Plug, Plus, RefreshCw, Trash2, Zap } from "lucide-react";

export type ChannelType = "email_graph" | "whatsapp" | "teams";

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
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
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
  const [showForm, setShowForm] = useState(channels.length === 0);
  const [form, setForm] = useState({
    type: "email_graph" as ChannelType,
    name: "",
    address: "",
    tenantId: "",
    clientId: "",
    phoneNumberId: "",
    teamId: "",
    channelId: "",
    secret: "",
  });

  async function run(key: string, fn: () => Promise<unknown>, success?: string) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await fn();
      if (success) setNotice(success);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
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
    } else {
      body = {
        type,
        name: form.name,
        address: form.address,
        config: { teamId: form.teamId, channelId: form.channelId || null },
        secret: form.secret || undefined,
      };
    }
    await run(
      "create",
      () => api("/api/manage/channels", { method: "POST", body }),
      "Channel connected. Run a sync to pull the inbox."
    );
    setForm({ type: "email_graph", name: "", address: "", tenantId: "", clientId: "", phoneNumberId: "", teamId: "", channelId: "", secret: "" });
    setShowForm(false);
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Inbox className="h-4 w-4" /> Microsoft 365 email channel</CardTitle>
          <CardDescription>
            Connect a shared mailbox with Microsoft Graph. Inbound mail becomes tickets (threaded by conversation and
            Message-ID) and outbound replies are sent from the same mailbox. The app registration needs the Graph
            application permission <code className="rounded bg-muted px-1">Mail.ReadWrite</code> and{" "}
            <code className="rounded bg-muted px-1">Mail.Send</code>, restricted to this mailbox with an Exchange
            Online application access policy.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!encryptionReady && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/20 bg-warning/10 p-3 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <code className="font-medium">APP_ENCRYPTION_KEY</code> is not set, so client secrets cannot be stored.
                Configure the credentials through <code>GRAPH_*</code> environment variables, or set an encryption key
                first.
              </span>
            </div>
          )}
          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          {notice && <p className="rounded-md bg-success/10 px-3 py-2 text-sm text-success">{notice}</p>}

          {channels.length === 0 ? (
            <p className="text-sm text-muted-foreground">No mailbox connected yet.</p>
          ) : (
            <div className="divide-y rounded-lg border">
              {channels.map((c) => (
                <div key={c.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{c.name}</span>
                        <Badge className={cn("border-0", STATUS_STYLE[c.status] ?? "bg-muted")}>{c.status}</Badge>
                        <Badge className="border-0 bg-muted text-muted-foreground">{c.type}</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-sm text-muted-foreground">{c.address}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Credentials: {CRED_LABEL[c.credentialSource]} · Last sync:{" "}
                        {c.lastSyncAt ? formatRelative(c.lastSyncAt) : "never"} · Subscription:{" "}
                        {c.subscriptionExpiresAt ? formatRelative(c.subscriptionExpiresAt) : "none"}
                      </p>
                    </div>
                    {canManage && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy === `sync-${c.id}`}
                          onClick={() => run(`sync-${c.id}`, () => api(`/api/manage/channels/${c.id}/sync`, { method: "POST" }), "Inbox synced.")}
                        >
                          {busy === `sync-${c.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Sync
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy === `sub-${c.id}`}
                          onClick={() =>
                            run(
                              `sub-${c.id}`,
                              () => api(`/api/manage/channels/${c.id}/subscription`, { method: c.subscriptionId ? "PATCH" : "POST" }),
                              c.subscriptionId ? "Subscription renewed." : "Subscription created."
                            )
                          }
                        >
                          {busy === `sub-${c.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                          {c.subscriptionId ? "Renew" : "Subscribe"}
                        </Button>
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
                        {c.hasSecret && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            disabled={busy === `secret-${c.id}`}
                            onClick={() => run(`secret-${c.id}`, () => api(`/api/manage/channels/${c.id}`, { method: "PATCH", body: { clearSecret: true } }), "Stored secret removed.")}
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Secret
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  {c.lastError && (
                    <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">Last error: {c.lastError}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {canManage && !showForm && (
            <Button variant="outline" onClick={() => setShowForm(true)}>
              <Plus className="h-4 w-4" /> Connect mailbox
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
                    <option value="email_graph">Microsoft 365 email</option>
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
              <div className="space-y-1.5">
                <Label htmlFor="ch-secret">{form.type === "whatsapp" ? "Access token" : form.type === "teams" ? "Teams access token" : "Client secret"}</Label>
                <Input id="ch-secret" type="password" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} placeholder="Stored encrypted; leave blank to use env" autoComplete="off" />
                <p className="text-xs text-muted-foreground">Secrets are sealed with AES-256-GCM and never returned by the API.</p>
              </div>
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
