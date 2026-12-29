"use client";

import { useState } from "react";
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
  Bell,
  Buildings,
  ChatText,
  CheckCircle,
  CircleNotch,
  Clock,
  Code,
  Envelope,
  FacebookLogo,
  Flag,
  FloppyDisk,
  Funnel,
  GlobeHemisphereWest,
  InstagramLogo,
  Lightning,
  PaperPlaneTilt,
  PencilSimple,
  Phone,
  PhoneTransfer,
  Plus,
  Sparkle,
  Tag,
  Timer,
  Trash,
  TwitterLogo,
  UserCircle,
  UserGear,
  Users,
  UsersThree,
  Warning,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";

type IconType = typeof Lightning;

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
type DeptOption = { id: string; name: string };

/* ------------------------------------------------------------------ */
/* Catalogue: fields, operators, actions, icons                        */
/* ------------------------------------------------------------------ */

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
  route_to_department: "Route to department",
  route_to_group: "Route to group",
  transfer_call: "Transfer live call",
  set_priority: "Set priority",
  set_status: "Set status",
  set_type: "Set type",
  add_tag: "Add tag",
  notify_team: "Notify assignee/team",
  auto_reply: "Send auto-acknowledgement email",
};

const ACTION_ICONS: Record<string, IconType> = {
  assign_least_loaded: UserGear,
  assign_user: UserCircle,
  assign_team: UsersThree,
  route_to_department: Buildings,
  route_to_group: Users,
  transfer_call: PhoneTransfer,
  set_priority: Flag,
  set_status: CheckCircle,
  set_type: Tag,
  add_tag: Tag,
  notify_team: Bell,
  auto_reply: PaperPlaneTilt,
};

const CHANNEL_ICONS: Record<string, IconType> = {
  email: Envelope,
  portal: GlobeHemisphereWest,
  chat: ChatText,
  call: Phone,
  whatsapp: PaperPlaneTilt,
  api: Code,
  facebook: FacebookLogo,
  instagram: InstagramLogo,
  x: TwitterLogo,
  sms: PaperPlaneTilt,
};

const EVENT_META: Record<
  string,
  { label: string; short: string; icon: IconType; tile: string }
> = {
  "ticket.created": {
    label: "Runs when a ticket is created",
    short: "Ticket created",
    icon: Lightning,
    tile: "bg-primary/10 text-primary",
  },
  "sla.at_risk": {
    label: "Runs when an SLA warning fires",
    short: "SLA at risk",
    icon: Clock,
    tile: "bg-warning/15 text-warning",
  },
  "sla.breached": {
    label: "Runs when an SLA deadline is breached",
    short: "SLA breached",
    icon: Warning,
    tile: "bg-destructive/10 text-destructive",
  },
};

function eventMeta(event: string) {
  return EVENT_META[event] ?? EVENT_META["ticket.created"]!;
}

function describeAction(
  a: Action,
  agents: { id: string; name: string }[],
  teams: { id: string; name: string }[],
  statuses: StatusOption[] = [],
  departments: DeptOption[] = [],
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
    case "route_to_department":
      return `Route to department ${departments.find((d) => d.id === a.value)?.name ?? ""}`.trim();
    case "route_to_group":
      return `Route to group ${teams.find((x) => x.id === a.value)?.name ?? ""}`.trim();
    case "transfer_call":
      return a.value
        ? `Transfer the live call to the least-loaded agent in ${teams.find((t) => t.id === a.value)?.name ?? "team"}`
        : "Transfer the live call to the least-loaded agent";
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

/* ------------------------------------------------------------------ */
/* Small building blocks                                               */
/* ------------------------------------------------------------------ */

function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50",
        checked ? "border-primary bg-primary" : "border-border bg-muted",
      )}
    >
      <span
        className={cn(
          "pointer-events-none absolute h-4 w-4 rounded-full bg-card shadow-sm transition-transform",
          checked ? "translate-x-6" : "translate-x-1",
        )}
      />
    </button>
  );
}

function StatusPill({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide",
        active
          ? "border-success/25 bg-success/10 text-success"
          : "border-border bg-muted text-muted-foreground",
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          active ? "bg-success" : "bg-muted-foreground/60",
        )}
      />
      {active ? "Active" : "Paused"}
    </span>
  );
}

function ConditionChip({ c }: { c: Condition }) {
  const field = FIELDS.find((f) => f.value === c.field)?.label ?? c.field;
  const op = OPS.find((o) => o.value === c.op)?.label ?? c.op;
  const val =
    c.field === "priority"
      ? (PRIORITY_LABELS[c.value] ?? c.value)
      : c.field === "channel"
        ? (CHANNEL_LABELS[c.value] ?? c.value)
        : c.field === "type"
          ? (TICKET_TYPE_LABELS[c.value] ?? c.value)
          : c.value;
  const ChannelIcon = c.field === "channel" ? CHANNEL_ICONS[c.value] : null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/50 px-2.5 py-1 text-xs">
      {ChannelIcon && <ChannelIcon className="h-3.5 w-3.5 text-primary" />}
      <span className="text-muted-foreground">{field}</span>
      <span className="text-muted-foreground/60">{op}</span>
      <span className="font-medium text-foreground">“{val}”</span>
    </span>
  );
}

function StatTile({
  icon: Icon,
  label,
  value,
}: {
  icon: IconType;
  label: string;
  value: number;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/60 bg-card px-4 py-3 shadow-xs">
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="text-xl font-semibold leading-none">{value}</p>
        <p className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {label}
        </p>
      </div>
    </div>
  );
}

function Step({
  n,
  title,
  hint,
  children,
}: {
  n: number;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border/60 bg-muted/20 p-4">
      <div className="mb-3 flex items-start gap-2.5">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
          {n}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-none">{title}</p>
          {hint && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
              {hint}
            </p>
          )}
        </div>
      </div>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Rule editor                                                         */
/* ------------------------------------------------------------------ */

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
  departments,
  onChange,
  onRemove,
}: {
  action: Action;
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  departments: DeptOption[];
  onChange: (a: Action) => void;
  onRemove: () => void;
}) {
  const needsValue = ![
    "assign_least_loaded",
    "notify_team",
    "transfer_call",
  ].includes(action.type);
  const statusOptions = useActiveStatusOptions();
  const Icon = ACTION_ICONS[action.type] ?? Lightning;
  return (
    <div className="space-y-2.5 rounded-lg border border-border/60 bg-card p-3 shadow-xs">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="h-4 w-4" />
        </span>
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
          className="rounded-md p-1.5 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
          aria-label="Remove action"
        >
          <Trash className="h-4 w-4" />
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
      {action.type === "route_to_department" && (
        <Select
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          className="h-9"
        >
          <option value="">Choose department…</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      )}
      {action.type === "route_to_group" && (
        <Select
          value={action.value ?? ""}
          onChange={(e) => onChange({ ...action, value: e.target.value })}
          className="h-9"
        >
          <option value="">Choose group…</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      )}
      {action.type === "transfer_call" && (
        <>
          <Select
            value={action.value ?? ""}
            onChange={(e) => onChange({ ...action, value: e.target.value })}
            className="h-9"
          >
            <option value="">Any team (workspace-wide)</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                Only {t.name}
              </option>
            ))}
          </Select>
          <p className="text-[11px] text-muted-foreground">
            Moves the most recent live-chat voice call to the least-loaded
            available agent. Does nothing when no call is active.
          </p>
        </>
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
      {!needsValue &&
        action.type !== "assign_least_loaded" &&
        action.type !== "transfer_call" && (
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
  departments,
  onSaved,
  onCancel,
}: {
  initial?: Rule;
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  departments: DeptOption[];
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
            "route_to_department",
            "route_to_group",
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
    <form onSubmit={save} className="space-y-4">
      <Step
        n={1}
        title="Trigger"
        hint={eventMeta(event).label + ". Rules run in order, top to bottom."}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="rule-name">Rule name</Label>
            <Input
              id="rule-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Route billing issues"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rule-desc">Description</Label>
            <Input
              id="rule-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this rule does"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rule-event">When this happens</Label>
            <Select
              id="rule-event"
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
      </Step>

      <Step
        n={2}
        title="Conditions"
        hint="All conditions must match. Conditions with an empty value are ignored - with none at all, every new ticket matches."
      >
        <div className="space-y-2">
          {conditions.map((c, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <span className="w-10 shrink-0 text-xs font-semibold text-muted-foreground">
                {i === 0 ? "If" : "and"}
              </span>
              <Select
                value={c.field}
                onChange={(e) =>
                  updateCondition(i, { field: e.target.value, value: "" })
                }
                className="h-9 w-44"
                aria-label="Condition field"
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
                aria-label="Condition operator"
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
                className="rounded-md p-1.5 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                aria-label="Remove condition"
              >
                <Trash className="h-4 w-4" />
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
          className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <Plus className="h-3.5 w-3.5" /> Add condition
        </button>
      </Step>

      <Step
        n={3}
        title="Actions"
        hint="These run, in order, when the trigger and conditions match."
      >
        <div className="space-y-2">
          {actions.map((a, i) => (
            <ActionEditor
              key={i}
              action={a}
              agents={agents}
              teams={teams}
              departments={departments}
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
          className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <Plus className="h-3.5 w-3.5" /> Add action
        </button>
      </Step>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <Toggle
            checked={active}
            onChange={() => setActive(!active)}
            label="Rule is active"
          />
          <span>
            Rule is <span className="font-medium">active</span>
          </span>
        </label>
        <div className="flex items-center gap-2">
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="button" variant="outline" onClick={onCancel}>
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
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Rule card                                                           */
/* ------------------------------------------------------------------ */

function RuleCard({
  rule,
  editing,
  busy,
  agents,
  teams,
  departments,
  statusOptions,
  onEdit,
  onToggle,
  onRemove,
  onSaved,
  onCancel,
}: {
  rule: Rule;
  editing: boolean;
  busy: boolean;
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  departments: DeptOption[];
  statusOptions: StatusOption[];
  onEdit: () => void;
  onToggle: () => void;
  onRemove: () => void;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const meta = eventMeta(rule.event);
  const EventIcon = meta.icon;
  return (
    <Card
      className={cn(
        "shadow-xs transition-colors hover:border-border",
        !rule.active && "opacity-70",
      )}
    >
      <CardContent className="p-5">
        {editing ? (
          <RuleForm
            initial={rule}
            agents={agents}
            teams={teams}
            departments={departments}
            onSaved={onSaved}
            onCancel={onCancel}
          />
        ) : (
          <>
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  className={cn(
                    "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
                    meta.tile,
                  )}
                >
                  <EventIcon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold leading-tight">{rule.name}</p>
                    <StatusPill active={rule.active} />
                    {rule.runCount > 0 && (
                      <span className="text-[11px] text-muted-foreground">
                        ran {rule.runCount}×
                      </span>
                    )}
                  </div>
                  {rule.description && (
                    <p className="mt-1 text-sm leading-snug text-muted-foreground">
                      {rule.description}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                    {meta.short}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Toggle
                  checked={rule.active}
                  onChange={onToggle}
                  disabled={busy}
                  label={rule.active ? "Pause rule" : "Activate rule"}
                />
                <button
                  type="button"
                  onClick={onEdit}
                  className="rounded-md p-2 text-muted-foreground transition hover:bg-accent hover:text-foreground"
                  aria-label={`Edit ${rule.name}`}
                  title="Edit rule"
                >
                  <PencilSimple className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={onRemove}
                  disabled={busy}
                  className="rounded-md p-2 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                  aria-label={`Delete ${rule.name}`}
                  title="Delete rule"
                >
                  <Trash className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-3 border-t border-border/60 pt-4">
              <div className="flex gap-3">
                <span className="w-12 shrink-0 pt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  When
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {rule.conditions.length === 0 && (
                    <span className="rounded-full border border-border/70 bg-muted/50 px-2.5 py-1 text-xs text-muted-foreground">
                      Any new ticket
                    </span>
                  )}
                  {rule.conditions.map((c, i) => (
                    <ConditionChip key={i} c={c} />
                  ))}
                </div>
              </div>
              <div className="flex gap-3">
                <span className="w-12 shrink-0 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Then
                </span>
                <div className="min-w-0 flex-1 space-y-1.5">
                  {rule.actions.map((a, i) => {
                    const ActionIcon = ACTION_ICONS[a.type] ?? Lightning;
                    return (
                      <p
                        key={i}
                        className="flex items-center gap-2 text-xs text-foreground/85"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                          <ActionIcon className="h-3 w-3" />
                        </span>
                        {describeAction(a, agents, teams, statusOptions, departments)}
                      </p>
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function AutomationsManager({
  rules,
  agents,
  teams,
  departments = [],
}: {
  rules: Rule[];
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  departments?: DeptOption[];
}) {
  const router = useRouter();
  const statusOptions = useActiveStatusOptions();
  const [mode, setMode] = useState<"none" | "new" | string>("none");
  const [busy, setBusy] = useState("");

  const activeCount = rules.filter((r) => r.active).length;
  const totalRuns = rules.reduce((sum, r) => sum + (r.runCount ?? 0), 0);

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

  async function remove(id: string, name: string) {
    if (
      !confirm(
        `Delete rule “${name}”? Tickets will no longer be routed by this rule.`,
      )
    )
      return;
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
        subtitle="Route, tag and acknowledge tickets automatically. Rules run in order whenever their trigger fires."
        icon={<Lightning className="h-5 w-5" />}
        action={
          mode !== "new" ? (
            <Button variant="brand" onClick={() => setMode("new")}>
              <Plus className="h-4 w-4" /> New rule
            </Button>
          ) : undefined
        }
      />

      {rules.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatTile icon={Funnel} label="Rules" value={rules.length} />
          <StatTile icon={Sparkle} label="Active" value={activeCount} />
          <StatTile icon={Timer} label="Total runs" value={totalRuns} />
        </div>
      )}

      {mode === "new" && (
        <Card className="border-primary/30 shadow-sm animate-fade-in">
          <CardHeader>
            <CardTitle className="flex items-center gap-2.5 text-base">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Lightning className="h-4 w-4" />
              </span>
              New automation rule
            </CardTitle>
            <CardDescription>
              Define the trigger, the conditions and what should happen.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RuleForm
              agents={agents}
              teams={teams}
              departments={departments}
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
            <CardContent className="flex flex-col items-center gap-4 p-12 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Lightning className="h-7 w-7" />
              </span>
              <div className="space-y-1">
                <p className="font-semibold">No automation rules yet</p>
                <p className="mx-auto max-w-sm text-sm text-muted-foreground">
                  Auto-assign incoming tickets, route them by channel or
                  keyword, set priorities, add tags and acknowledge customers -
                  all without lifting a finger.
                </p>
              </div>
              <Button variant="brand" onClick={() => setMode("new")}>
                <Plus className="h-4 w-4" /> Create your first rule
              </Button>
            </CardContent>
          </Card>
        )}
        {rules.map((r) => (
          <RuleCard
            key={r.id}
            rule={r}
            editing={mode === r.id}
            busy={busy === r.id}
            agents={agents}
            teams={teams}
            departments={departments}
            statusOptions={statusOptions}
            onEdit={() => setMode(r.id)}
            onToggle={() => void toggle(r)}
            onRemove={() => void remove(r.id, r.name)}
            onSaved={() => {
              setMode("none");
              router.refresh();
            }}
            onCancel={() => setMode("none")}
          />
        ))}
      </div>
    </div>
  );
}