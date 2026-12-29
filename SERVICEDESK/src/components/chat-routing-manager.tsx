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
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import { describeRoutingRule } from "@/lib/chat-routing-engine";
import {
  ArrowLeft,
  ClockCounterClockwise,
  CircleNotch,
  Pencil,
  Plus,
  Power,
  Path,
  FloppyDisk,
  Trash,
} from "@phosphor-icons/react/ssr";

export type RoutingRuleView = {
  id: string;
  name: string;
  description: string | null;
  matchMode: string;
  keywords: string[];
  urlPattern: string | null;
  departmentId: string | null;
  groupId: string | null;
  strategy: string;
  status: string;
  priority: number;
  createdAt: string;
  updatedAt: string;
};

export type RoutingDecisionView = {
  id: string;
  conversationId: string | null;
  ruleId: string | null;
  ruleName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  reason: string;
  createdAt: string;
};

type Option = { id: string; name: string };

type FormState = {
  id?: string;
  name: string;
  description: string;
  matchMode: "any_match" | "all_match";
  keywords: string;
  urlPattern: string;
  departmentId: string;
  groupId: string;
  strategy: "round_robin" | "least_loaded";
  status: "active" | "disabled";
  priority: number;
};

const STATUS_STYLE: Record<string, string> = {
  active: "bg-success/15 text-success",
  disabled: "bg-muted text-muted-foreground",
};

function blankForm(): FormState {
  return {
    name: "",
    description: "",
    matchMode: "any_match",
    keywords: "",
    urlPattern: "",
    departmentId: "",
    groupId: "",
    strategy: "round_robin",
    status: "active",
    priority: 100,
  };
}

function fromRule(r: RoutingRuleView): FormState {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? "",
    matchMode: r.matchMode === "all_match" ? "all_match" : "any_match",
    keywords: r.keywords.join(","),
    urlPattern: r.urlPattern ?? "",
    departmentId: r.departmentId ?? "",
    groupId: r.groupId ?? "",
    strategy: r.strategy === "least_loaded" ? "least_loaded" : "round_robin",
    status: r.status === "disabled" ? "disabled" : "active",
    priority: r.priority,
  };
}

function RuleForm({
  initial,
  departments,
  groups,
  onSaved,
  onCancel,
}: {
  initial?: RoutingRuleView;
  departments: Option[];
  groups: Array<Option & { departmentId: string | null }>;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<FormState>(
    initial ? fromRule(initial) : blankForm(),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const groupsForDept = groups.filter(
    (g) => !form.departmentId || g.departmentId === form.departmentId,
  );

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const keywords = form.keywords
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    if (!keywords.length && !form.urlPattern.trim()) {
      setError(
        "Add at least one keyword or a URL pattern - an empty rule never matches.",
      );
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: form.name,
        description: form.description || null,
        matchMode: form.matchMode,
        keywords,
        urlPattern: form.urlPattern || null,
        departmentId: form.departmentId || null,
        groupId: form.groupId || null,
        strategy: form.strategy,
        status: form.status,
        priority: Number(form.priority) || 0,
      };
      if (form.id)
        await api(`/api/manage/chat/routing/${form.id}`, {
          method: "PATCH",
          body: payload,
        });
      else
        await api("/api/manage/chat/routing", {
          method: "POST",
          body: payload,
        });
      onSaved();
    } catch (e: any) {
      setError(e?.message ?? "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={save}
      className="space-y-4 rounded-lg border bg-muted/30 p-4"
    >
      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="rr-name">Name</Label>
          <Input
            id="rr-name"
            required
            minLength={2}
            maxLength={150}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="e.g. Billing questions"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rr-priority">Priority (lower runs first)</Label>
          <Input
            id="rr-priority"
            type="number"
            min={0}
            value={form.priority}
            onChange={(e) =>
              setForm({ ...form, priority: Number(e.target.value) || 0 })
            }
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="rr-desc">Description (optional)</Label>
        <Input
          id="rr-desc"
          maxLength={300}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="What this rule is for"
        />
      </div>

      <div className="space-y-2">
        <Label>When a visitor matches</Label>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label
              htmlFor="rr-keywords"
              className="text-xs text-muted-foreground"
            >
              Message keywords (comma separated)
            </Label>
            <Input
              id="rr-keywords"
              value={form.keywords}
              onChange={(e) => setForm({ ...form, keywords: e.target.value })}
              placeholder="refund, invoice, charge"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rr-url" className="text-xs text-muted-foreground">
              Page URL pattern (glob, * is a wildcard)
            </Label>
            <Input
              id="rr-url"
              value={form.urlPattern}
              onChange={(e) => setForm({ ...form, urlPattern: e.target.value })}
              placeholder="*pricing*"
            />
          </div>
        </div>
        <Select
          value={form.matchMode}
          onChange={(e) =>
            setForm({
              ...form,
              matchMode: e.target.value as FormState["matchMode"],
            })
          }
          className="h-9 w-48"
        >
          <option value="any_match">Any condition matches</option>
          <option value="all_match">All conditions match</option>
        </Select>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Department hint</Label>
          <Select
            value={form.departmentId}
            onChange={(e) =>
              setForm({ ...form, departmentId: e.target.value, groupId: "" })
            }
          >
            <option value="">None</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Agent group</Label>
          <Select
            value={form.groupId}
            onChange={(e) => setForm({ ...form, groupId: e.target.value })}
            disabled={!form.departmentId}
          >
            <option value="">
              {form.departmentId
                ? "Any online agent"
                : "Pick a department first"}
            </option>
            {groupsForDept.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Assignment strategy</Label>
          <Select
            value={form.strategy}
            onChange={(e) =>
              setForm({
                ...form,
                strategy: e.target.value as FormState["strategy"],
              })
            }
          >
            <option value="round_robin">
              Round-robin (oldest assignment first)
            </option>
            <option value="least_loaded">
              Least loaded (fewest open chats)
            </option>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Status</Label>
          <Select
            value={form.status}
            onChange={(e) =>
              setForm({
                ...form,
                status: e.target.value as FormState["status"],
              })
            }
          >
            <option value="active">Active</option>
            <option value="disabled">Disabled</option>
          </Select>
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="brand" disabled={busy}>
          {busy ? (
            <CircleNotch className="h-4 w-4 animate-spin" />
          ) : (
            <FloppyDisk className="h-4 w-4" />
          )}{" "}
          Save rule
        </Button>
      </div>
    </form>
  );
}

export function ChatRoutingManager({
  rules,
  decisions,
  departments,
  groups,
  canManage,
  autoAssignUnmatched: initialAutoAssign,
}: {
  rules: RoutingRuleView[];
  decisions: RoutingDecisionView[];
  departments: Option[];
  groups: Array<Option & { departmentId: string | null }>;
  canManage: boolean;
  autoAssignUnmatched: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<RoutingRuleView | "new" | null>(null);
  const [showDecisions, setShowDecisions] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [autoAssign, setAutoAssign] = useState(initialAutoAssign);

  async function saveAutoAssign(value: boolean) {
    setBusy("settings");
    setError("");
    try {
      await api("/api/manage/chat/routing", {
        method: "PATCH",
        body: { autoAssignUnmatched: value },
      });
      setAutoAssign(value);
      setNotice(
        value
          ? "Unmatched chats are now round-robin'd to online agents."
          : "Unmatched chats now stay in the unassigned queue.",
      );
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not update routing settings");
    } finally {
      setBusy("");
    }
  }

  async function toggle(r: RoutingRuleView) {
    setBusy(`toggle-${r.id}`);
    setError("");
    try {
      await api(`/api/manage/chat/routing/${r.id}`, {
        method: "PATCH",
        body: { status: r.status === "active" ? "disabled" : "active" },
      });
      setNotice(
        r.status === "active"
          ? `Rule"${r.name}" disabled.`
          : `Rule"${r.name}" enabled.`,
      );
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not update the rule");
    } finally {
      setBusy("");
    }
  }

  async function disable(r: RoutingRuleView) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Disable rule"${r.name}"? Its history is kept.`)
    )
      return;
    setBusy(`disable-${r.id}`);
    setError("");
    try {
      await api(`/api/manage/chat/routing/${r.id}`, { method: "DELETE" });
      setNotice(`Rule"${r.name}" disabled.`);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not disable the rule");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Chat routing</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Path new conversations by message keywords or page URL, then assign
            them to an online agent.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowDecisions((v) => !v)}
          >
            <ClockCounterClockwise className="h-3.5 w-3.5" />{" "}
            {showDecisions ? "Hide" : "Decisions"}
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href="/dashboard/chat/triggers">
              <ArrowLeft className="h-3.5 w-3.5" /> Triggers
            </Link>
          </Button>
          {canManage && !editing && (
            <Button variant="brand" size="sm" onClick={() => setEditing("new")}>
              <Plus className="h-3.5 w-3.5" /> New rule
            </Button>
          )}
        </div>
      </div>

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
      {!canManage && (
        <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          You can view routing rules. Editing them needs tenant-scoped{" "}
          <code className="rounded bg-muted px-1">chat.manage</code>.
        </p>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Unmatched chats</CardTitle>
          <CardDescription>
            What happens to a new conversation when no active rule matches it.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={autoAssign}
              disabled={!canManage || busy === "settings"}
              onChange={(e) => void saveAutoAssign(e.target.checked)}
              className="mt-1"
            />
            <span>
              <span className="font-medium">
                Auto-assign to an online agent
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Round-robin unmatched conversations across online agents. When
                off they stay in the shared unassigned queue and the reason is
                recorded in the decision log.
              </span>
            </span>
          </label>
          {busy === "settings" && (
            <p className="text-xs text-muted-foreground">Saving…</p>
          )}
        </CardContent>
      </Card>

      {editing && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              {editing === "new" ? "New routing rule" : `Edit"${editing.name}"`}
            </CardTitle>
            <CardDescription>
              Rules run in priority order; the first match assigns the
              conversation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RuleForm
              initial={editing === "new" ? undefined : editing}
              departments={departments}
              groups={groups}
              onSaved={() => {
                setEditing(null);
                setNotice("Routing rule saved.");
                router.refresh();
              }}
              onCancel={() => setEditing(null)}
            />
          </CardContent>
        </Card>
      )}

      {!editing && rules.length === 0 && (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No routing rules yet. New chats go to the general inbox unassigned.
          </CardContent>
        </Card>
      )}

      {!editing && rules.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {rules.map((r) => (
            <Card key={r.id}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                      <Path className="h-4 w-4" /> {r.name}
                      <Badge
                        className={cn(
                          "border-0",
                          STATUS_STYLE[r.status] ?? "bg-muted",
                        )}
                      >
                        {r.status}
                      </Badge>
                    </CardTitle>
                    <CardDescription className="mt-1">
                      Priority {r.priority} ·{" "}
                      {r.strategy === "least_loaded"
                        ? "least loaded"
                        : "round-robin"}
                      {r.departmentId
                        ? ` · ${departments.find((d) => d.id === r.departmentId)?.name ?? "department"}`
                        : ""}
                      {r.groupId
                        ? ` · ${groups.find((g) => g.id === r.groupId)?.name ?? "group"}`
                        : ""}
                    </CardDescription>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(r)}
                        aria-label={`Edit ${r.name}`}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy === `toggle-${r.id}`}
                        onClick={() => toggle(r)}
                        aria-label="Toggle status"
                      >
                        <Power
                          className={cn(
                            "h-4 w-4",
                            r.status === "active"
                              ? "text-success"
                              : "text-muted-foreground",
                          )}
                        />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy === `disable-${r.id}`}
                        onClick={() => disable(r)}
                        aria-label={`Disable ${r.name}`}
                      >
                        <Trash className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <p className="text-xs text-muted-foreground">
                  {describeRoutingRule({ ...r })}
                </p>
                {r.description && (
                  <p className="text-xs text-muted-foreground">
                    {r.description}
                  </p>
                )}
                <p
                  suppressHydrationWarning
                  className="text-[11px] text-muted-foreground"
                >
                  Updated {formatRelative(r.updatedAt)}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {showDecisions && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ClockCounterClockwise className="h-4 w-4" /> Recent decisions
            </CardTitle>
            <CardDescription>Who got which chat and why.</CardDescription>
          </CardHeader>
          <CardContent>
            {decisions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No routing decisions yet.
              </p>
            ) : (
              <div className="divide-y rounded-lg border">
                {decisions.map((d) => (
                  <div key={d.id} className="space-y-1 p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      {d.assigneeName ? (
                        <Badge className="bg-primary/10 text-primary">
                          assigned to {d.assigneeName}
                        </Badge>
                      ) : (
                        <Badge className="bg-muted text-muted-foreground">
                          unassigned
                        </Badge>
                      )}
                      {d.ruleName && (
                        <span className="font-medium">{d.ruleName}</span>
                      )}
                      {d.conversationId && (
                        <Link
                          href={`/dashboard/chat/${d.conversationId}`}
                          className="text-xs text-primary underline-offset-4 hover:underline"
                        >
                          open chat
                        </Link>
                      )}
                      <span
                        suppressHydrationWarning
                        className="ml-auto text-xs text-muted-foreground"
                      >
                        {formatRelative(d.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{d.reason}</p>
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
