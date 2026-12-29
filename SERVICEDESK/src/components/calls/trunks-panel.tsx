"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { formatRelative } from "@/lib/utils";
import {
  CheckCircle,
  Copy,
  CircleNotch,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  ArrowsClockwise,
  ArrowUUpLeft,
  FloppyDisk,
  CellSignalHigh,
  Warning,
  X,
  Lightning,
} from "@phosphor-icons/react/ssr";
import type { TrunkRow } from "./types";

type TrunkFormState = {
  name: string;
  country: string;
  sipServer: string;
  sipPort: string;
  transport: "udp" | "tcp" | "tls";
  outboundProxy: string;
  authUsername: string;
  authPassword: string;
  callerId: string;
  didNumbers: string;
  codec: string;
  gatewayUrl: string;
  gatewaySecret: string;
  clearAuthPassword: boolean;
  clearGatewaySecret: boolean;
};

const EMPTY_FORM: TrunkFormState = {
  name: "",
  country: "NG",
  sipServer: "",
  sipPort: "5060",
  transport: "udp",
  outboundProxy: "",
  authUsername: "",
  authPassword: "",
  callerId: "",
  didNumbers: "",
  codec: "opus,g711a,g711u",
  gatewayUrl: "",
  gatewaySecret: "",
  clearAuthPassword: false,
  clearGatewaySecret: false,
};

const COUNTRIES = [
  { code: "NG", label: "Nigeria (NG)" },
  { code: "GH", label: "Ghana (GH)" },
  { code: "KE", label: "Kenya (KE)" },
  { code: "ZA", label: "South Africa (ZA)" },
  { code: "GB", label: "United Kingdom (GB)" },
  { code: "US", label: "United States (US)" },
];

export function TrunksPanel({
  trunks,
  canManage,
  encryptionReady,
  tenantSlug,
}: {
  trunks: TrunkRow[];
  canManage: boolean;
  encryptionReady: boolean;
  tenantSlug: string;
}) {
  const router = useRouter();
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<TrunkFormState>(EMPTY_FORM);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  function set<K extends keyof TrunkFormState>(
    key: K,
    value: TrunkFormState[K],
  ) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function openCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function openEdit(t: TrunkRow) {
    setEditingId(t.id);
    setForm({
      name: t.name,
      country: t.country || "NG",
      sipServer: t.sipServer,
      sipPort: String(t.sipPort),
      transport:
        t.transport === "tcp" || t.transport === "tls"
          ? t.transport
          : "udp",
      outboundProxy: t.outboundProxy ?? "",
      authUsername: t.authUsername ?? "",
      authPassword: "",
      callerId: t.callerId ?? "",
      didNumbers: t.didNumbers.join("\n"),
      codec: t.codec || "opus,g711a,g711u",
      gatewayUrl: t.gatewayUrl ?? "",
      gatewaySecret: "",
      clearAuthPassword: false,
      clearGatewaySecret: false,
    });
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const port = Number(form.sipPort);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("SIP port must be between 1 and 65535");
      }
      const payload: Record<string, unknown> = {
        name: form.name,
        country: form.country,
        sipServer: form.sipServer,
        sipPort: port,
        transport: form.transport,
        outboundProxy: form.outboundProxy.trim() || null,
        authUsername: form.authUsername.trim() || null,
        callerId: form.callerId.trim() || null,
        didNumbers: form.didNumbers
          .split(/[\n,;]+/)
          .map((v) => v.trim())
          .filter(Boolean),
        codec: form.codec.trim() || "opus,g711a,g711u",
        gatewayUrl: form.gatewayUrl.trim() || null,
      };
      if (form.authPassword.trim())
        payload.authPassword = form.authPassword.trim();
      if (form.gatewaySecret.trim())
        payload.gatewaySecret = form.gatewaySecret.trim();
      if (editingId) {
        if (form.clearAuthPassword) payload.clearAuthPassword = true;
        if (form.clearGatewaySecret) payload.clearGatewaySecret = true;
      }
      await api(
        editingId
          ? `/api/manage/calls/trunks/${editingId}`
          : "/api/manage/calls/trunks",
        { method: editingId ? "PATCH" : "POST", body: payload },
      );
      setNotice(
        editingId
          ? "SIP trunk updated."
          : "SIP trunk created. Copy the webhook URL and secret into your SIP bridge.",
      );
      closeForm();
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not save SIP trunk");
    } finally {
      setBusy("");
    }
  }

  async function toggle(t: TrunkRow) {
    setBusy(`toggle-${t.id}`);
    setError("");
    setNotice("");
    try {
      await api(`/api/manage/calls/trunks/${t.id}`, {
        method: "PATCH",
        body: { status: t.status === "disabled" ? "active" : "disabled" },
      });
      setNotice(
        t.status === "disabled" ? "SIP trunk enabled." : "SIP trunk disabled.",
      );
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not update SIP trunk");
    } finally {
      setBusy("");
    }
  }

  async function test(t: TrunkRow) {
    setBusy(`test-${t.id}`);
    setError("");
    setNotice("");
    try {
      const data = await api<{ ok: boolean; message: string }>(
        `/api/manage/calls/trunks/${t.id}/test`,
        { method: "POST", body: {} },
      );
      if (data.ok) setNotice(data.message);
      else setError(data.message);
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not test SIP trunk");
    } finally {
      setBusy("");
    }
  }

  async function rotate(t: TrunkRow) {
    if (
      !window.confirm(
        "Rotate the webhook signing secret? The SIP bridge must be updated with the new secret immediately.",
      )
    )
      return;
    setBusy(`rotate-${t.id}`);
    setError("");
    setNotice("");
    try {
      await api(`/api/manage/calls/trunks/${t.id}`, {
        method: "POST",
        body: { action: "rotate-webhook-secret" },
      });
      setNotice("Webhook secret rotated. Copy the new secret below.");
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? "Could not rotate webhook secret");
    } finally {
      setBusy("");
    }
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${label} copied.`);
      setError("");
    } catch {
      setError("Clipboard is unavailable. Select and copy the value manually.");
    }
  }

  return (
    <div className="space-y-4">
      <Card className="!pt-0">
        <CardContent className="!pt-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <CellSignalHigh className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">
                  Generic SIP trunk integration
                </p>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                  Connect any Nigerian ITSP, SIP trunk reseller or on-premise
                  PBX that hands you a SIP server, username, password and
                  Nigerian DIDs. Local numbers such as 08012345678 are
                  normalised to +2348012345678. Use the optional HTTP SIP
                  bridge for outbound calls and in-call controls; inbound
                  events are verified with each trunk&apos;s webhook secret.
                </p>
              </div>
            </div>
            {canManage && (
              <Button
                size="sm"
                variant="brand"
                className="shrink-0"
                onClick={openCreate}
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Add SIP trunk
              </Button>
            )}
          </div>
          {!encryptionReady && canManage && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/10 px-3 py-2.5 text-xs text-warning">
              <Warning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <p>
                APP_ENCRYPTION_KEY is not configured on the backend. You can
                save a trunk without a password or bridge token, but credentials
                cannot be stored until the key is set.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-success/10 px-4 py-2.5 text-sm text-success">
          {notice}
        </div>
      )}

      {formOpen && canManage && (
        <Card className="!pt-0">
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
            <div>
              <CardTitle className="text-base">
                {editingId ? "Edit SIP trunk" : "New SIP trunk"}
              </CardTitle>
              <CardDescription>
                Credentials are encrypted at rest and never returned by the
                API.
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={closeForm}
              aria-label="Close trunk form"
            >
              <X className="h-4 w-4" />
            </Button>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="trunk-name">Trunk name</Label>
                  <Input
                    id="trunk-name"
                    required
                    value={form.name}
                    onChange={(e) => set("name", e.target.value)}
                    placeholder="Lagos support trunk"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="trunk-country">Country</Label>
                  <select
                    id="trunk-country"
                    value={form.country}
                    onChange={(e) => set("country", e.target.value)}
                    className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Signalling
                </p>
                <div className="grid gap-3 sm:grid-cols-6">
                  <div className="space-y-1.5 sm:col-span-3">
                    <Label htmlFor="trunk-server">SIP server</Label>
                    <Input
                      id="trunk-server"
                      required
                      value={form.sipServer}
                      onChange={(e) => set("sipServer", e.target.value)}
                      placeholder="sip.your-provider.ng"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-1">
                    <Label htmlFor="trunk-port">Port</Label>
                    <Input
                      id="trunk-port"
                      type="number"
                      min={1}
                      max={65535}
                      required
                      value={form.sipPort}
                      onChange={(e) => set("sipPort", e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="trunk-transport">Transport</Label>
                    <select
                      id="trunk-transport"
                      value={form.transport}
                      onChange={(e) =>
                        set(
                          "transport",
                          e.target.value as "udp" | "tcp" | "tls",
                        )
                      }
                      className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                    >
                      <option value="udp">UDP</option>
                      <option value="tcp">TCP</option>
                      <option value="tls">TLS</option>
                    </select>
                  </div>
                  <div className="space-y-1.5 sm:col-span-3">
                    <Label htmlFor="trunk-proxy">
                      Outbound proxy (optional)
                    </Label>
                    <Input
                      id="trunk-proxy"
                      value={form.outboundProxy}
                      onChange={(e) => set("outboundProxy", e.target.value)}
                      placeholder="sbc.your-provider.ng"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-3">
                    <Label htmlFor="trunk-codec">Codecs</Label>
                    <Input
                      id="trunk-codec"
                      value={form.codec}
                      onChange={(e) => set("codec", e.target.value)}
                      placeholder="opus,g711a,g711u"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Authentication and Nigerian caller ID
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="trunk-username">SIP username</Label>
                    <Input
                      id="trunk-username"
                      value={form.authUsername}
                      onChange={(e) => set("authUsername", e.target.value)}
                      placeholder="2348012345678 or account username"
                      autoComplete="off"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="trunk-password">
                      SIP password{" "}
                      {editingId && (
                        <span className="font-normal text-muted-foreground">
                          (leave blank to keep)
                        </span>
                      )}
                    </Label>
                    <Input
                      id="trunk-password"
                      type="password"
                      value={form.authPassword}
                      onChange={(e) => set("authPassword", e.target.value)}
                      placeholder="SIP account password"
                      autoComplete="new-password"
                    />
                    {editingId && (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={form.clearAuthPassword}
                          onChange={(e) =>
                            set("clearAuthPassword", e.target.checked)
                          }
                        />
                        Clear stored SIP password
                      </label>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="trunk-caller-id">
                      Caller ID / CLI (optional)
                    </Label>
                    <Input
                      id="trunk-caller-id"
                      value={form.callerId}
                      onChange={(e) => set("callerId", e.target.value)}
                      placeholder="+2348012345678 or 08012345678"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="trunk-dids">DID numbers</Label>
                    <textarea
                      id="trunk-dids"
                      value={form.didNumbers}
                      onChange={(e) => set("didNumbers", e.target.value)}
                      placeholder={"+2348012345678\n08023456789"}
                      rows={2}
                      className="w-full rounded-lg border border-input bg-secondary/40 px-3 py-2 text-sm"
                    />
                    <p className="text-xs text-muted-foreground">
                      One per line or comma separated. Local 0-prefixed numbers
                      are expanded with the country code.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  HTTP SIP bridge (optional, for outbound + call controls)
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="trunk-gateway">Bridge URL</Label>
                    <Input
                      id="trunk-gateway"
                      value={form.gatewayUrl}
                      onChange={(e) => set("gatewayUrl", e.target.value)}
                      placeholder="https://sip-bridge.internal or http://127.0.0.1:8088"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="trunk-gateway-secret">
                      Bridge token{" "}
                      {editingId && (
                        <span className="font-normal text-muted-foreground">
                          (leave blank to keep)
                        </span>
                      )}
                    </Label>
                    <Input
                      id="trunk-gateway-secret"
                      type="password"
                      value={form.gatewaySecret}
                      onChange={(e) => set("gatewaySecret", e.target.value)}
                      placeholder="Bearer token expected by the bridge"
                      autoComplete="new-password"
                    />
                    {editingId && (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={form.clearGatewaySecret}
                          onChange={(e) =>
                            set("clearGatewaySecret", e.target.checked)
                          }
                        />
                        Clear stored bridge token
                      </label>
                    )}
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Bridge contract: POST {"{bridge}"}/calls to originate, POST{" "}
                  {"{bridge}"}/calls/{"{callId}"}/actions for hold, resume,
                  mute, unmute, transfer, conference and DTMF, POST{" "}
                  {"{bridge}"}/hangup to end a call, and GET {"{bridge}"}/health
                  to probe readiness. Every request sends Authorization: Bearer
                  {" "}
                  {"<bridge token>"}.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button type="submit" variant="brand" disabled={busy === "save"}>
                  {busy === "save" ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <FloppyDisk className="h-4 w-4" />
                  )}
                  {editingId ? "Save changes" : "Create SIP trunk"}
                </Button>
                <Button type="button" variant="outline" onClick={closeForm}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {trunks.length === 0 ? (
        <Card className="!pt-0">
          <CardContent className="!pt-10 !pb-10 text-center">
            <CellSignalHigh className="mx-auto h-6 w-6 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium">No SIP trunks yet</p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
              Add the SIP server, username, password and Nigerian DIDs from your
              provider. Once saved, DeskNaija shows a signed webhook URL to
              configure on your SIP bridge or PBX.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {trunks.map((t) => {
            const webhookPath = `/api/telephony/sip?tenant=${encodeURIComponent(tenantSlug)}&trunk=${encodeURIComponent(t.id)}`;
            const webhookUrl = origin ? `${origin}${webhookPath}` : webhookPath;
            const webhookSecret = t.webhookSecret;
            return (
              <Card key={t.id} className="!pt-0">
                <CardContent className="!pt-5 space-y-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold">{t.name}</p>
                        <Badge
                          variant={t.status === "active" ? "success" : "secondary"}
                          size="sm"
                        >
                          {t.status}
                        </Badge>
                        <Badge variant="info" size="sm">
                          Generic SIP
                        </Badge>
                        <Badge variant="outline" size="sm">
                          {t.country}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t.sipServer}:{t.sipPort}/{t.transport.toUpperCase()}
                        {t.outboundProxy ? ` via ${t.outboundProxy}` : ""}
                        {t.callerId ? ` · caller ID ${t.callerId}` : ""}
                      </p>
                      {t.didNumbers.length > 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          DIDs: {t.didNumbers.join(", ")}
                        </p>
                      )}
                    </div>
                    {canManage && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEdit(t)}
                          disabled={busy === `toggle-${t.id}`}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" /> Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => test(t)}
                          disabled={busy === `test-${t.id}`}
                        >
                          {busy === `test-${t.id}` ? (
                            <CircleNotch className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Lightning className="mr-1 h-3.5 w-3.5" />
                          )}
                          Test
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => toggle(t)}
                          disabled={busy === `toggle-${t.id}`}
                          title={
                            t.status === "active"
                              ? "Disable SIP trunk"
                              : "Enable SIP trunk"
                          }
                        >
                          {busy === `toggle-${t.id}` ? (
                            <CircleNotch className="h-4 w-4 animate-spin" />
                          ) : t.status === "active" ? (
                            <PauseCircle className="h-4 w-4" />
                          ) : (
                            <PlayCircle className="h-4 w-4" />
                          )}
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-2">
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">SIP password</span>
                      <Badge variant={t.hasAuthPassword ? "success" : "secondary"} size="sm">
                        {t.hasAuthPassword ? "Encrypted" : "Not set"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">Bridge token</span>
                      <Badge variant={t.hasGatewaySecret ? "success" : "secondary"} size="sm">
                        {t.hasGatewaySecret ? "Encrypted" : "Not set"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">Bridge URL</span>
                      <span className="truncate">
                        {t.gatewayUrl ?? "Not configured (inbound only)"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-muted-foreground">Last test</span>
                      {t.lastTestedAt ? (
                        <>
                          <Badge
                            variant={t.lastTestOk ? "success" : "destructive"}
                            size="sm"
                          >
                            {t.lastTestOk ? "Healthy" : "Failed"}
                          </Badge>
                          <span
                            suppressHydrationWarning
                            className="text-muted-foreground"
                          >
                            {formatRelative(t.lastTestedAt)}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Never</span>
                      )}
                    </div>
                    {t.lastTestedAt && t.lastError && (
                      <p className="text-destructive sm:col-span-2">
                        {t.lastError}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2 rounded-lg border border-primary/15 bg-primary/5 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold">
                        Signed inbound webhook
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => copy(webhookUrl, "Webhook URL")}
                        >
                          <Copy className="mr-1 h-3.5 w-3.5" /> Copy URL
                        </Button>
                        {canManage && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => rotate(t)}
                            disabled={busy === `rotate-${t.id}`}
                          >
                            {busy === `rotate-${t.id}` ? (
                              <CircleNotch className="mr-1 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ArrowUUpLeft className="mr-1 h-3.5 w-3.5" />
                            )}
                            Rotate secret
                          </Button>
                        )}
                      </div>
                    </div>
                    <code className="block break-all rounded bg-background/80 px-2 py-1.5 font-mono text-[11px]">
                      POST {webhookUrl}
                    </code>
                    {canManage && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-muted-foreground">
                            Sign raw body with HMAC-SHA256 using this secret and
                            send it in the x-desknaija-signature header
                            (sha256=&lt;hex&gt;).
                          </span>
                          {webhookSecret && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="shrink-0"
                              onClick={() =>
                                copy(webhookSecret, "Webhook secret")
                              }
                            >
                              <Copy className="mr-1 h-3.5 w-3.5" /> Copy secret
                            </Button>
                          )}
                        </div>
                        <code className="block break-all rounded bg-background/80 px-2 py-1.5 font-mono text-[11px]">
                          {webhookSecret ?? "Secret hidden"}
                        </code>
                      </div>
                    )}
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Events: inbound, answered, status, dtmf, completed,
                      consent, recording. Start a call with an inbound event;
                      DeskNaija returns the IVR greeting and replies to DTMF
                      with gather, forward, ticket or hangup actions.
                    </p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
