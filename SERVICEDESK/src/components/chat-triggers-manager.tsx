"use client";

import { useEffect, useState } from "react";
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
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import {
  Lightning,
  Plus,
  CircleNotch,
  Trash,
  Power,
} from "@phosphor-icons/react/ssr";
import type { TriggerView } from "@/lib/services/chat-engagement";

type Kind =
  "time_on_page" | "scroll_depth" | "exit_intent" | "page_views" | "url_match";

const KINDS: { value: Kind; label: string; hint: string }[] = [
  {
    value: "time_on_page",
    label: "Time on page",
    hint: "Fires after the visitor stays on the page for N seconds.",
  },
  {
    value: "scroll_depth",
    label: "Scroll depth",
    hint: "Fires after the visitor scrolls N% of the page.",
  },
  {
    value: "exit_intent",
    label: "Exit intent",
    hint: "Fires when the pointer leaves the top of the viewport.",
  },
  {
    value: "page_views",
    label: "Page views",
    hint: "Fires after the visitor has viewed N pages in the session.",
  },
  {
    value: "url_match",
    label: "URL match",
    hint: "Fires on pages whose URL matches a wildcard pattern (e.g. *pricing*).",
  },
];

function configSummary(kind: string, config: Record<string, unknown>): string {
  switch (kind) {
    case "time_on_page":
      return `after ${String(config.seconds ?? 30)}s on page`;
    case "scroll_depth":
      return `at ${String(config.percent ?? 50)}% scroll depth`;
    case "page_views":
      return `on visit #${String(config.count ?? 3)}`;
    case "url_match":
      return `URL matches ${String(config.pattern ?? "")}`;
    case "exit_intent":
      return "on exit intent";
    default:
      return kind;
  }
}

export function ChatTriggersManager({
  triggers,
  canManage,
}: {
  triggers: TriggerView[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<TriggerView[]>(triggers);
  useEffect(() => setRows(triggers), [triggers]);

  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: "",
    kind: "time_on_page" as Kind,
    seconds: 30,
    percent: 50,
    count: 3,
    pattern: "*pricing*",
    message: "Need a hand? We're here to help.",
    priority: 100,
  });

  async function run(
    key: string,
    fn: () => Promise<unknown>,
    success?: string,
  ) {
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

  function configFor(kind: Kind): Record<string, unknown> {
    switch (kind) {
      case "time_on_page":
        return { seconds: Number(form.seconds) || 30 };
      case "scroll_depth":
        return { percent: Number(form.percent) || 50 };
      case "page_views":
        return { count: Number(form.count) || 3 };
      case "url_match":
        return { pattern: form.pattern.trim() || "*" };
      case "exit_intent":
      default:
        return {};
    }
  }

  function createTrigger(e: React.FormEvent) {
    e.preventDefault();
    void run(
      "create",
      async () => {
        const res = await api<{ row: TriggerView }>(
          "/api/manage/chat/triggers",
          {
            method: "POST",
            body: {
              name: form.name,
              kind: form.kind,
              config: configFor(form.kind),
              message: form.message,
              priority: Number(form.priority) || 100,
            },
          },
        );
        setRows((prev) =>
          [...prev, res.row].sort((a, b) => a.priority - b.priority),
        );
        setShowForm(false);
        setForm({
          name: "",
          kind: "time_on_page",
          seconds: 30,
          percent: 50,
          count: 3,
          pattern: "*pricing*",
          message: "Need a hand? We're here to help.",
          priority: 100,
        });
      },
      "Engagement trigger created.",
    );
  }

  function toggleTrigger(t: TriggerView) {
    const next = t.status === "active" ? "disabled" : "active";
    void run(
      `toggle-${t.id}`,
      async () => {
        const res = await api<{ row: TriggerView }>(
          `/api/manage/chat/triggers/${t.id}`,
          {
            method: "PATCH",
            body: { status: next },
          },
        );
        setRows((prev) => prev.map((r) => (r.id === t.id ? res.row : r)));
      },
      next === "active" ? "Trigger enabled." : "Trigger disabled.",
    );
  }

  function disableTrigger(t: TriggerView) {
    void run(
      `disable-${t.id}`,
      async () => {
        const res = await api<{ row: TriggerView }>(
          `/api/manage/chat/triggers/${t.id}`,
          { method: "DELETE" },
        );
        setRows((prev) => prev.map((r) => (r.id === t.id ? res.row : r)));
      },
      "Trigger disabled (soft).",
    );
  }

  const activeKind = KINDS.find((k) => k.value === form.kind);

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="">
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Lightning className="h-4 w-4 text-primary" /> Proactive invitations
              </CardTitle>
              <CardDescription>
                Each trigger fires at most once per visitor and page. The lowest
                priority number wins when several match at once.
              </CardDescription>
            </div>
            {canManage && (
              <Button
                size="sm"
                variant="brand"
                className="h-8 shrink-0 px-3 text-xs"
                onClick={() => setShowForm((v) => !v)}
              >
                <Plus className="h-3.5 w-3.5" /> New trigger
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {error && (
              <p className="mx-4 mb-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}
            {notice && (
              <p className="mx-4 mb-3 rounded-md bg-success/10 px-3 py-2 text-xs text-success">
                {notice}
              </p>
            )}
            {rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary">
                  <Lightning className="h-6 w-6 text-muted-foreground/60" />
                </div>
                <p className="mt-3 text-sm font-medium">
                  No engagement triggers yet
                </p>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  Add a time-on-page, scroll-depth, exit-intent, page-view or
                  URL-match rule to greet visitors proactively in the chat
                  widget.
                </p>
              </div>
            ) : (
              <ul className="divide-y">
                {rows.map((t) => (
                  <li
                    key={t.id}
                    className="flex flex-wrap items-start gap-3 px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {t.name}
                        <Badge variant="outline" className="text-[10px]">
                          {KINDS.find((k) => k.value === t.kind)?.label ??
                            t.kind}
                        </Badge>
                        <Badge
                          variant={
                            t.status === "active" ? "success" : "secondary"
                          }
                          className="text-[10px]"
                        >
                          {t.status}
                        </Badge>
                        <span className="text-[10px] font-normal text-muted-foreground">
                          priority {t.priority}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {configSummary(t.kind, t.config ?? {})}
                      </p>
                      <p className="mt-1.5 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-foreground">
                        &ldquo;{t.message}&rdquo;
                      </p>
                    </div>
                    {canManage && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 px-2.5 text-[11px]"
                          disabled={busy === `toggle-${t.id}`}
                          onClick={() => toggleTrigger(t)}
                        >
                          {busy === `toggle-${t.id}` ? (
                            <CircleNotch className="h-3 w-3 animate-spin" />
                          ) : (
                            <Power className="h-3 w-3" />
                          )}
                          {t.status === "active" ? "Disable" : "Enable"}
                        </Button>
                        {t.status === "active" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2 text-muted-foreground hover:text-destructive"
                            aria-label={`Disable ${t.name}`}
                            disabled={busy === `disable-${t.id}`}
                            onClick={() => disableTrigger(t)}
                          >
                            <Trash className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {canManage && showForm && (
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="text-base">New trigger</CardTitle>
              <CardDescription>
                Visitors see this invitation in the chat widget.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={createTrigger} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="tr-name">Name</Label>
                  <Input
                    id="tr-name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Pricing page helper"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tr-kind">When to fire</Label>
                  <Select
                    id="tr-kind"
                    value={form.kind}
                    onChange={(e) =>
                      setForm({ ...form, kind: e.target.value as Kind })
                    }
                  >
                    {KINDS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </Select>
                  {activeKind && (
                    <p className="text-[11px] text-muted-foreground">
                      {activeKind.hint}
                    </p>
                  )}
                </div>

                {form.kind === "time_on_page" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="tr-seconds">Seconds on page</Label>
                    <Input
                      id="tr-seconds"
                      type="number"
                      min={1}
                      value={form.seconds}
                      onChange={(e) =>
                        setForm({ ...form, seconds: Number(e.target.value) })
                      }
                    />
                  </div>
                )}
                {form.kind === "scroll_depth" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="tr-percent">Scroll depth (%)</Label>
                    <Input
                      id="tr-percent"
                      type="number"
                      min={1}
                      max={100}
                      value={form.percent}
                      onChange={(e) =>
                        setForm({ ...form, percent: Number(e.target.value) })
                      }
                    />
                  </div>
                )}
                {form.kind === "page_views" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="tr-count">Page views</Label>
                    <Input
                      id="tr-count"
                      type="number"
                      min={1}
                      value={form.count}
                      onChange={(e) =>
                        setForm({ ...form, count: Number(e.target.value) })
                      }
                    />
                  </div>
                )}
                {form.kind === "url_match" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="tr-pattern">
                      URL pattern (wildcards with *)
                    </Label>
                    <Input
                      id="tr-pattern"
                      value={form.pattern}
                      onChange={(e) =>
                        setForm({ ...form, pattern: e.target.value })
                      }
                      placeholder="*pricing*"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="tr-message">Invitation message</Label>
                  <Textarea
                    id="tr-message"
                    rows={3}
                    value={form.message}
                    onChange={(e) =>
                      setForm({ ...form, message: e.target.value })
                    }
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tr-priority">Priority (lower wins)</Label>
                  <Input
                    id="tr-priority"
                    type="number"
                    min={0}
                    max={10000}
                    value={form.priority}
                    onChange={(e) =>
                      setForm({ ...form, priority: Number(e.target.value) })
                    }
                  />
                </div>
                {error && (
                  <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    {error}
                  </p>
                )}
                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowForm(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="brand"
                    size="sm"
                    disabled={busy === "create"}
                  >
                    {busy === "create" ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Create trigger
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {!showForm && (
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="text-base">How it works</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs text-muted-foreground">
              <p>
                The chat widget reports visitor signals (time on page, scroll
                depth, exit intent, page views) to the public engagement
                endpoint.
              </p>
              <p>
                When a rule matches, the widget shows the invitation message
                instead of its generic greeting. Each trigger fires once per
                visitor per page.
              </p>
              <p>
                Invitations only appear while the visitor has not opened a chat,
                and turning a trigger off takes effect on the next widget check.
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
