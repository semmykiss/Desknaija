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
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api-client";
import {
  cn,
  PRIORITY_LABELS,
  CHANNEL_LABELS,
  TICKET_TYPE_LABELS,
} from "@/lib/utils";
import {
  statusLabelOf,
  useActiveStatusOptions,
  type StatusOption,
} from "@/components/status-catalogue";
import {
  Plus,
  Trash2,
  Loader2,
  Zap,
  ArrowRight,
  Power,
  Save,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";

type Condition = { field: string; op: string; value: string };
type Action = { type: string; value?: string };
type Rule = {
  id: string;
  name: string;
  description: string | null;
  event: string;
  conditions: Condition[];
  actions: Action[];
  active: boolean;
  position: number;
  runCount: number;
};

const FIELDS: { value: string; label: string }[] = [
  { value: "subject", label: "Subject" },
  { value: "body", label: "Description" },
  { value: "priority", label: "Priority" },
  { value: "channel", label: "Channel" },
  { value: "type", label: "Type" },
  { value: "customerCompany", label: "Customer company" },
  { value: "customerEmailDomain", label: "Customer email domain" },
  { value: "tag", label: "Tag" },
];
const OPS: { value: string; label: string }[] = [
  { value: "contains", label: "contains" },
  { value: "not_contains", label: "does not contain" },
  { value: "is", label: "is" },
  { value: "is_not", label: "is not" },
];

const ACTION_LABELS: Record<string, string> = {
  assign_least_loaded: "Assign to least-loaded agent",
  assign_user: "Assign to agent",
  assign_team: "Assign to team",
  set_priority: "Set priority",
  set_status: "Set status",
  set_type: "Set type",
  add_tag: "Add tag",
  notify_team: "Notify assignee/team",
  auto_reply: "Send auto-acknowledgement email",
};

function describeAction(
  a: Action,
  agents: { id: string; name: string }[],
  teams: { id: string; name: string }[],
  statuses: StatusOption[] = [],
): string {
  switch (a.type) {
    case "assign_least_loaded":
      return a.value
        ? `Assign to least-loaded agent in ${teams.find((t) => t.id === a.value)?.name ?? "team"}`
        : "Assign to least-loaded agent";
    case "assign_user":
      return `Assign to ${agents.find((x) => x.id === a.value)?.name ?? "agent"}`;
    case "assign_team":
      return `Assign to team ${teams.find((x) => x.id === a.value)?.name ?? "team"}`;
    case "set_priority":
      return `Set priority to ${PRIORITY_LABELS[a.value ?? ""] ?? a.value}`;
    case "set_status":
      return `Set status to ${a.value ? statusLabelOf(statuses, a.value) : ""}`;
    case "set_type":
      return `Set type to ${TICKET_TYPE_LABELS[a.value ?? ""] ?? a.value}`;
    case "add_tag":
      return `Add tag “${a.value}”`;
    case "auto_reply":
      return `Auto-reply: “${(a.value ?? "").slice(0, 60)}${(a.value ?? "").length > 60 ? "…" : ""}”`;
    default:
      return ACTION_LABELS[a.type] ?? a.type;
  }
}

function ConditionValue({
  c,
  onChange,
}: {
  c: Condition;
  onChange: (v: string) => void;
}) {
  if (c.field === "priority") {
    return (
      <Select
        value={c.value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 flex-1"
      >
        <option value="">Choose…</option>
        {Object.entries(PRIORITY_LABELS).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    );
  }
  if (c.field === "channel") {
    return (
      <Select
        value={c.value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 flex-1"
      >
        <option value="">Choose…</option>
        {Object.entries(CHANNEL_LABELS).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    );
  }
  if (c.field === "type") {
    return (
      <Select
        value={c.value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 flex-1"
      >
        <option value="">Choose…</option>
        {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    );
  }
  return (
    <Input
      value={c.value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="Value…"
      className="h-9 flex-1"
    />
  );
}

function ActionEditor({
  action,
  agents,
  teams,
  onChange,
  onRemove,
}: {
  action: Action;
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  onChange: (a: Action) => void;
  onRemove: () => void;
}) {
  const needsValue = !["assign_least_loaded", "notify_team"].includes(
    action.type,
  );
  const statusOptions = useActiveStatusOptions();
  return (
    <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
      <div className="flex items-center gap-2">
        <Select
          value={action.type}
          onChange={(e) => onChange({ type: e.target.value, value: "" })}
          className="h-9 flex-1"
        >
          {Object.entries(ACTION_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
        <button
          type="button"
          onClick={onRemove}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {action.type === "assign_user" && (
        <Select
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          className="h-9"
        >
          <option value="">Choose agent…</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      )}
      {action.type === "assign_team" && (
        <Select
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          className="h-9"
        >
          <option value="">Choose team…</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      )}
      {action.type === "assign_least_loaded" && (
        <Select
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          className="h-9"
        >
          <option value="">Any agent in the workspace</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              Only {t.name}
            </option>
          ))}
        </Select>
      )}
      {action.type === "set_priority" && (
        <Select
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          className="h-9"
        >
          <option value="">Choose priority…</option>
          {Object.entries(PRIORITY_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      )}
      {action.type === "set_status" && (
        <Select
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          className="h-9"
        >
          <option value="">Choose status…</option>
          {statusOptions.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </Select>
      )}
      {action.type === "set_type" && (
        <Select
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          className="h-9"
        >
          <option value="">Choose type…</option>
          {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      )}
      {action.type === "add_tag" && (
        <Input
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          placeholder="Tag name, e.g. billing"
          className="h-9"
        />
      )}
      {action.type === "auto_reply" && (
        <textarea
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          placeholder="Message sent to the customer when the ticket is created…"
          rows={3}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
      )}
      {!needsValue && action.type !== "assign_least_loaded" && (
        <p className="text-[11px] text-muted-foreground">
          Notifies the assigned agent or team in-app.
        </p>
      )}
    </div>
  );
}

function RuleForm({
  initial,
  agents,
  teams,
  onSaved,
  onCancel,
}: {
  initial?: Rule;
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [conditions, setConditions] = useState<Condition[]>(
    initial?.conditions?.length
      ? initial.conditions
      : [{ field: "subject", op: "contains", value: "" }],
  );
  const [actions, setActions] = useState<Action[]>(
    initial?.actions?.length
      ? initial.actions
      : [{ type: "assign_least_loaded", value: "" }],
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [event, setEvent] = useState(initial?.event ?? "ticket.created");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function updateCondition(i: number, patch: Partial<Condition>) {
    setConditions((cs) =>
      cs.map((c, idx) => (idx === i ? { ...c, ...patch } : c)),
    );
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const cleanConditions = conditions.filter((c) => c.value.trim() !== "");
    if (
      actions.some(
        (a) =>
          [
            "assign_user",
            "assign_team",
            "set_priority",
            "set_status",
            "set_type",
            "add_tag",
            "auto_reply",
          ].includes(a.type) && !a.value?.trim(),
      )
    ) {
      setError("Every action needs a value - pick one or remove the action.");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name,
        description,
        event,
        conditions: cleanConditions,
        actions,
        active,
        position: initial?.position ?? 0,
      };
      if (initial)
        await api(`/api/manage/automation-rules/${initial.id}`, {
          method: "PATCH",
          body: payload,
        });
      else
        await api("/api/manage/automation-rules", {
          method: "POST",
          body: payload,
        });
      onSaved();
    } catch (e: any) {
      setError(e.message ?? "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Rule name</Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Route billing issues"
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label>Description</Label>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What this rule does"
          />
        </div>
        <div className="space-y-1.5">
          <Label>Trigger event</Label>
          <Select
            value={event}
            onChange={(e) => setEvent(e.target.value)}
            className="h-10"
          >
            <option value="ticket.created">Ticket created</option>
            <option value="sla.at_risk">SLA at risk</option>
            <option value="sla.breached">SLA breached</option>
          </Select>
        </div>
      </div>

      <div className="rounded-lg border bg-card p-3">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {event === "ticket.created"
            ? "When a ticket is created and…"
            : event === "sla.at_risk"
              ? "When an SLA warning fires and…"
              : "When an SLA deadline is breached and…"}
        </p>
        <div className="space-y-2">
          {conditions.map((c, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              {i === 0 ? (
                <span className="w-10 text-xs text-muted-foreground">If</span>
              ) : (
                <span className="w-10 text-xs text-muted-foreground">and</span>
              )}
              <Select
                value={c.field}
                onChange={(e) =>
                  updateCondition(i, { field: e.target.value, value: "" })
                }
                className="h-9 w-44"
              >
                {FIELDS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </Select>
              <Select
                value={c.op}
                onChange={(e) => updateCondition(i, { op: e.target.value })}
                className="h-9 w-36"
              >
                {OPS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
              <ConditionValue
                c={c}
                onChange={(v) => updateCondition(i, { value: v })}
              />
              <button
                type="button"
                onClick={() =>
                  setConditions((cs) => cs.filter((_, idx) => idx !== i))
                }
                disabled={conditions.length === 1}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() =>
            setConditions((cs) => [
              ...cs,
              { field: "priority", op: "is", value: "" },
            ])
          }
          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <Plus className="h-3.5 w-3.5" /> Add condition
        </button>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Conditions with an empty value are ignored. No conditions = every new
          ticket.
        </p>
      </div>

      <div className="rounded-lg border bg-card p-3">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Then do these actions
        </p>
        <div className="space-y-2">
          {actions.map((a, i) => (
            <ActionEditor
              key={i}
              action={a}
              agents={agents}
              teams={teams}
              onChange={(next) =>
                setActions((as) => as.map((x, idx) => (idx === i ? next : x)))
              }
              onRemove={() =>
                setActions((as) => as.filter((_, idx) => idx !== i))
              }
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() =>
            setActions((as) => [...as, { type: "add_tag", value: "" }])
          }
          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <Plus className="h-3.5 w-3.5" /> Add action
        </button>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-4 w-4 accent-primary"
        />{" "}
        Rule is active
      </label>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="brand" disabled={busy}>
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}{" "}
          Save rule
        </Button>
      </div>
    </form>
  );
}

export function AutomationsManager({
  rules,
  agents,
  teams,
}: {
  rules: Rule[];
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
}) {
  const router = useRouter();
  const statusOptions = useActiveStatusOptions();
  const [mode, setMode] = useState<"none" | "new" | string>("none");
  const [busy, setBusy] = useState("");

  async function toggle(r: Rule) {
    setBusy(r.id);
    try {
      await api(`/api/manage/automation-rules/${r.id}`, {
        method: "PATCH",
        body: { active: !r.active },
      });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this automation rule?")) return;
    setBusy(id);
    try {
      await api(`/api/manage/automation-rules/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Automations"
        subtitle="Route, tag and acknowledge new tickets automatically - like Freshdesk Dispatch'r and Zendesk Triggers."
        icon={<Zap className="h-5 w-5" />}
        action={
          mode !== "new" ? (
            <Button variant="brand" onClick={() => setMode("new")}>
              <Plus className="h-4 w-4" /> New rule
            </Button>
          ) : undefined
        }
      />

      {mode === "new" && (
        <Card className="border-primary/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Zap className="h-4 w-4 text-chart-5" /> New automation rule
            </CardTitle>
            <CardDescription>
              Runs when a ticket is created, in order of creation among rules.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RuleForm
              agents={agents}
              teams={teams}
              onSaved={() => {
                setMode("none");
                router.refresh();
              }}
              onCancel={() => setMode("none")}
            />
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {rules.length === 0 && mode !== "new" && (
          <Card>
            <CardContent className="p-10 text-center text-sm text-muted-foreground">
              No automation rules yet. Create one to auto-assign, tag, or
              acknowledge incoming tickets.
            </CardContent>
          </Card>
        )}
        {rules.map((r) => (
          <Card key={r.id} className={cn(!r.active && "opacity-70")}>
            <CardContent className="p-5">
              {mode === r.id ? (
                <RuleForm
                  initial={r}
                  agents={agents}
                  teams={teams}
                  onSaved={() => {
                    setMode("none");
                    router.refresh();
                  }}
                  onCancel={() => setMode("none")}
                />
              ) : (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{r.name}</p>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium",
                          r.active
                            ? "bg-success/15 text-success"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {r.active ? "Active" : "Paused"}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        ran {r.runCount}×
                      </span>
                    </div>
                    {r.description && (
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {r.description}
                      </p>
                    )}
                    <div className="mt-3 space-y-2 text-sm">
                      <div className="flex flex-wrap items-start gap-2">
                        <span className="w-12 shrink-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          When
                        </span>
                        <span className="flex flex-wrap gap-1.5">
                          {r.conditions.length === 0 && (
                            <span className="rounded-md bg-muted px-2 py-0.5 text-xs">
                              Any new ticket
                            </span>
                          )}
                          {r.conditions.map((c, i) => {
                            const field =
                              FIELDS.find((f) => f.value === c.field)?.label ??
                              c.field;
                            const op =
                              OPS.find((o) => o.value === c.op)?.label ?? c.op;
                            const val =
                              c.field === "priority"
                                ? (PRIORITY_LABELS[c.value] ?? c.value)
                                : c.field === "channel"
                                  ? (CHANNEL_LABELS[c.value] ?? c.value)
                                  : c.field === "type"
                                    ? (TICKET_TYPE_LABELS[c.value] ?? c.value)
                                    : c.value;
                            return (
                              <span
                                key={i}
                                className="rounded-md bg-muted px-2 py-0.5 text-xs"
                              >
                                {field} {op} “{val}”
                              </span>
                            );
                          })}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-start gap-2">
                        <span className="w-12 shrink-0 pt-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Then
                        </span>
                        <div className="flex-1 space-y-1">
                          {r.actions.map((a, i) => (
                            <p
                              key={i}
                              className="flex items-start gap-1.5 text-xs text-foreground/80"
                            >
                              <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-chart-5" />{" "}
                              {describeAction(a, agents, teams, statusOptions)}
                            </p>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      onClick={() => toggle(r)}
                      disabled={busy === r.id}
                      className={cn(
                        "rounded-md p-2 transition",
                        r.active
                          ? "text-success hover:bg-success/10"
                          : "text-muted-foreground/70 hover:bg-muted",
                      )}
                      title={r.active ? "Pause rule" : "Activate rule"}
                    >
                      <Power className="h-4 w-4" />
                    </button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setMode(r.id)}
                    >
                      Edit
                    </Button>
                    <button
                      onClick={() => remove(r.id)}
                      disabled={busy === r.id}
                      className="rounded-md p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      title="Delete rule"
                    >
                      {busy === r.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
