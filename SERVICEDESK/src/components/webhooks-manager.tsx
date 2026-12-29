"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_WILDCARD,
} from "@/lib/webhooks/events";
import {
  Check,
  Copy,
  Key,
  CircleNotch,
  Plus,
  Power,
  PaperPlaneTilt,
  WebhooksLogo,
} from "@phosphor-icons/react/ssr";

export type WebhookRow = {
  id: string;
  name: string;
  description: string | null;
  url: string;
  events: string[];
  status: string;
  hasSecret: boolean;
  createdAt: string;
  updatedAt: string;
};

export type WebhookDeliveryRow = {
  id: string;
  eventType: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  responseStatus: number | null;
  error: string | null;
  durationMs: number | null;
  deliveredAt: string | null;
  createdAt: string;
};

const STATUS_STYLE: Record<string, string> = {
  active: "bg-success/15 text-success",
  disabled: "bg-muted text-muted-foreground",
};

const DELIVERY_STYLE: Record<string, string> = {
  pending: "bg-muted text-muted-foreground",
  retrying: "bg-warning/15 text-warning",
  success: "bg-success/15 text-success",
  failed: "bg-destructive/10 text-destructive",
};

function eventLabel(event: string): string {
  if (event === WEBHOOK_WILDCARD) return "All events";
  return (
    WEBHOOK_EVENT_LABELS[event as keyof typeof WEBHOOK_EVENT_LABELS] ?? event
  );
}

export function WebhooksManager({
  webhooks,
  canManage,
  encryptionReady,
}: {
  webhooks: WebhookRow[];
  canManage: boolean;
  encryptionReady: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [secretReveal, setSecretReveal] = useState<{
    name: string;
    secret: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [showForm, setShowForm] = useState(webhooks.length === 0);
  const [form, setForm] = useState({
    name: "",
    url: "",
    description: "",
    events: ["*"] as string[],
  });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<
    Record<string, WebhookDeliveryRow[]>
  >({});
  const [testResult, setTestResult] = useState<Record<string, string>>({});

  async function run(
    key: string,
    fn: () => Promise<unknown>,
    success?: string,
  ) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const result = await fn();
      if (success) setNotice(success);
      router.refresh();
      return result;
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
      return null;
    } finally {
      setBusy("");
    }
  }

  function toggleFormEvent(event: string) {
    setForm((prev) => {
      if (event === WEBHOOK_WILDCARD)
        return {
          ...prev,
          events: prev.events.includes(WEBHOOK_WILDCARD)
            ? []
            : [WEBHOOK_WILDCARD],
        };
      const withoutWildcard = prev.events.filter((e) => e !== WEBHOOK_WILDCARD);
      return withoutWildcard.includes(event)
        ? { ...prev, events: withoutWildcard.filter((e) => e !== event) }
        : { ...prev, events: [...withoutWildcard, event] };
    });
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!form.events.length) {
      setError("Choose at least one event (or All events).");
      return;
    }
    const result: any = await run(
      "create",
      () =>
        api("/api/manage/webhooks", {
          method: "POST",
          body: {
            name: form.name,
            url: form.url,
            description: form.description || null,
            events: form.events,
          },
        }),
      "Webhook created. Copy the signing secret now - it will not be shown again.",
    );
    if (result?.secret) {
      setSecretReveal({
        name: result.row?.name ?? form.name,
        secret: result.secret,
      });
      setCopied(false);
      setForm({ name: "", url: "", description: "", events: ["*"] });
      setShowForm(false);
    }
  }

  async function rotate(w: WebhookRow) {
    const result: any = await run(
      `rotate-${w.id}`,
      () =>
        api(`/api/manage/webhooks/${w.id}/rotate-secret`, { method: "POST" }),
      "Signing secret rotated.",
    );
    if (result?.secret) {
      setSecretReveal({ name: w.name, secret: result.secret });
      setCopied(false);
    }
  }

  async function sendTest(w: WebhookRow) {
    setBusy(`test-${w.id}`);
    setError("");
    try {
      const result: any = await api(`/api/manage/webhooks/${w.id}/test`, {
        method: "POST",
      });
      const d = result?.delivery;
      setTestResult({
        ...testResult,
        [w.id]:
          d?.status === "success"
            ? `Test delivered (HTTP ${d.responseStatus}).`
            : `Test failed: ${d?.error ?? "no response"}.`,
      });
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
    } finally {
      setBusy("");
    }
  }

  async function toggleDeliveries(w: WebhookRow) {
    if (expanded === w.id) {
      setExpanded(null);
      return;
    }
    setBusy(`deliveries-${w.id}`);
    setError("");
    try {
      const result: any = await api(`/api/manage/webhooks/${w.id}`);
      setDeliveries({ ...deliveries, [w.id]: result?.deliveries ?? [] });
      setExpanded(w.id);
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
    } finally {
      setBusy("");
    }
  }

  async function copySecret() {
    if (!secretReveal) return;
    try {
      await navigator.clipboard.writeText(secretReveal.secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <WebhooksLogo className="h-4 w-4" /> Outbound webhooks
          </CardTitle>
          <CardDescription>
            Send signed HTTP POST callbacks to your systems when ticket events
            happen. Each delivery is signed with HMAC-SHA256 in{" "}
            <code className="rounded bg-muted px-1">X-DeskNaija-Signature</code>{" "}
            over{""}
            <code className="rounded bg-muted px-1">
              {"<timestamp>.<raw body>"}
            </code>
            ; verify it against the timestamp header and reject requests older
            than 5 minutes. Failed deliveries are retried with exponential
            backoff from the{" "}
            <code className="rounded bg-muted px-1">/api/cron/webhooks</code>{" "}
            job.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!encryptionReady && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/20 bg-warning/10 p-3 text-sm text-warning">
              <Key className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <code className="font-medium">APP_ENCRYPTION_KEY</code> is not
                set, so signing secrets cannot be stored. Webhooks are read-only
                until an encryption key is configured.
              </span>
            </div>
          )}
          {error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <p className="rounded-md bg-success/10 px-3 py-2 text-sm text-success">
              {notice}
            </p>
          )}
          {secretReveal && (
            <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/10 p-4">
              <p className="text-sm font-medium text-primary">
                Signing secret for “{secretReveal.name}” - shown once, store it
                securely.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded-md border bg-card px-3 py-2 font-mono text-xs">
                  {secretReveal.secret}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={copySecret}
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}{" "}
                  {copied ? "Copied" : "Copy"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSecretReveal(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {webhooks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No webhooks configured yet.
            </p>
          ) : (
            <div className="divide-y rounded-lg border">
              {webhooks.map((w) => (
                <div key={w.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{w.name}</span>
                        <Badge
                          className={cn(
                            "border-0",
                            STATUS_STYLE[w.status] ?? "bg-muted",
                          )}
                        >
                          {w.status}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                        {w.url}
                      </p>
                      {w.description && (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {w.description}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {w.events.map((ev) => (
                          <span
                            key={ev}
                            className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                          >
                            {eventLabel(ev)}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          !canManage ||
                          w.status !== "active" ||
                          busy === `test-${w.id}`
                        }
                        onClick={() => sendTest(w)}
                      >
                        {busy === `test-${w.id}` ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <PaperPlaneTilt className="h-3.5 w-3.5" />
                        )}{" "}
                        Send test
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy === `deliveries-${w.id}`}
                        onClick={() => toggleDeliveries(w)}
                      >
                        {busy === `deliveries-${w.id}` ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        ) : null}
                        {expanded === w.id ? "Hide deliveries" : "Deliveries"}
                      </Button>
                      {canManage && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === `rotate-${w.id}`}
                            onClick={() => rotate(w)}
                          >
                            {busy === `rotate-${w.id}` ? (
                              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Key className="h-3.5 w-3.5" />
                            )}{" "}
                            Rotate secret
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === `toggle-${w.id}`}
                            onClick={() =>
                              run(`toggle-${w.id}`, () =>
                                api(`/api/manage/webhooks/${w.id}`, {
                                  method:
                                    w.status === "active" ? "DELETE" : "PATCH",
                                  body:
                                    w.status === "active"
                                      ? undefined
                                      : { status: "active" },
                                }),
                              )
                            }
                          >
                            <Power className="h-3.5 w-3.5" />{" "}
                            {w.status === "active" ? "Disable" : "Enable"}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {testResult[w.id] && (
                    <p
                      className={cn(
                        "rounded-md px-3 py-2 text-xs",
                        testResult[w.id].startsWith("Test delivered")
                          ? "bg-success/10 text-success"
                          : "bg-destructive/10 text-destructive",
                      )}
                    >
                      {testResult[w.id]}
                    </p>
                  )}

                  {expanded === w.id && (
                    <div className="overflow-x-auto rounded-md border bg-muted/40">
                      {(deliveries[w.id] ?? []).length === 0 ? (
                        <p className="p-3 text-xs text-muted-foreground">
                          No deliveries recorded for this webhook yet.
                        </p>
                      ) : (
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b text-left text-muted-foreground">
                              <th className="px-3 py-2 font-medium">Event</th>
                              <th className="px-3 py-2 font-medium">Status</th>
                              <th className="px-3 py-2 font-medium">
                                Attempts
                              </th>
                              <th className="px-3 py-2 font-medium">
                                Response
                              </th>
                              <th className="px-3 py-2 font-medium">When</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(deliveries[w.id] ?? []).map((d) => (
                              <tr key={d.id} className="border-b last:border-0">
                                <td className="px-3 py-2 font-mono">
                                  {d.eventType}
                                </td>
                                <td className="px-3 py-2">
                                  <span
                                    className={cn(
                                      "rounded-full px-2 py-0.5 text-[11px] font-medium",
                                      DELIVERY_STYLE[d.status] ?? "bg-muted",
                                    )}
                                  >
                                    {d.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2">
                                  {d.attempts}/{d.maxAttempts}
                                </td>
                                <td className="max-w-[260px] truncate px-3 py-2 text-muted-foreground">
                                  {d.error
                                    ? d.error
                                    : d.responseStatus
                                      ? `HTTP ${d.responseStatus}`
                                      : "-"}
                                  {d.durationMs != null
                                    ? ` · ${d.durationMs}ms`
                                    : ""}
                                </td>
                                <td
                                  suppressHydrationWarning
                                  className="whitespace-nowrap px-3 py-2 text-muted-foreground"
                                >
                                  {formatRelative(d.createdAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {canManage && !showForm && (
            <Button variant="outline" onClick={() => setShowForm(true)}>
              <Plus className="h-4 w-4" /> Add webhook
            </Button>
          )}

          {canManage && showForm && (
            <form
              onSubmit={create}
              className="space-y-3 rounded-lg border bg-muted/40 p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wh-name">Name</Label>
                  <Input
                    id="wh-name"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Billing sync"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wh-url">Endpoint URL</Label>
                  <Input
                    id="wh-url"
                    type="url"
                    required
                    value={form.url}
                    onChange={(e) => setForm({ ...form, url: e.target.value })}
                    placeholder="https://hooks.yourcompany.ng/desknaija"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wh-desc">Description (optional)</Label>
                <Textarea
                  id="wh-desc"
                  rows={2}
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  placeholder="What consumes this webhook and who owns it"
                />
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Events</legend>
                <label className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.events.includes(WEBHOOK_WILDCARD)}
                    onChange={() => toggleFormEvent(WEBHOOK_WILDCARD)}
                  />
                  <span className="font-medium">All events</span>
                  <span className="text-xs text-muted-foreground">
                    (subscribe to everything, including future ticket events)
                  </span>
                </label>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {WEBHOOK_EVENTS.map((ev) => (
                    <label
                      key={ev}
                      className="flex items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={form.events.includes(ev)}
                        onChange={() => toggleFormEvent(ev)}
                      />
                      <span>{WEBHOOK_EVENT_LABELS[ev]}</span>
                      <code className="ml-auto text-[11px] text-muted-foreground">
                        {ev}
                      </code>
                    </label>
                  ))}
                </div>
              </fieldset>
              <p className="text-xs text-muted-foreground">
                HTTPS endpoints on public addresses only. A signing secret is
                generated when you create the webhook.
              </p>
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
                    <Plus className="h-4 w-4" />
                  )}{" "}
                  Create webhook
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
