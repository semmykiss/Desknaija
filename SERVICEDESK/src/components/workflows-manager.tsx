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
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, PRIORITY_LABELS, CHANNEL_LABELS } from "@/lib/utils";
import { useActiveStatusOptions } from "@/components/status-catalogue";
import {
  ArrowDown,
  ArrowUp,
  Flask,
  ClockCounterClockwise,
  CircleNotch,
  Pencil,
  Plus,
  Power,
  FloppyDisk,
  Trash,
  FlowArrow as WorkflowIcon,
  X,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";
import {
  describeWorkflowConditions,
  WORKFLOW_CONDITION_FIELDS,
  WORKFLOW_CONDITION_OPS,
} from "@/lib/workflows/conditions";
import {
  describeWorkflowStep,
  MAX_WORKFLOW_STEPS,
  PRIORITIES,
  STEP_LABELS,
  WORKFLOW_STEP_TYPES,
} from "@/lib/workflows/steps";
import type { WorkflowConditionGroup, WorkflowStep } from "@/lib/db/schema";

export type WorkflowRow = {
  id: string;
  name: string;
  description: string | null;
  event: string;
  conditions: WorkflowConditionGroup | null;
  steps: WorkflowStep[];
  active: boolean;
  position: number;
  runCount: number;
  departmentId: string | null;
  groupId: string | null;
};

export type WorkflowRunRow = {
  id: string;
  workflowId: string | null;
  workflowName: string | null;
  ticketId: string | null;
  ticketNumber: number | null;
  event: string;
  status: string;
  stepResults: Array<{ type: string; status: string; detail: string }>;
  error: string | null;
  createdAt: string;
};

type AgentOption = { id: string; name: string };
type TeamOption = { id: string; name: string; departmentId: string | null };
type DeptOption = { id: string; name: string };

const EVENT_LABELS: Record<string, string> = {
  "ticket.created": "Ticket created",
  "ticket.updated": "Ticket updated",
  "sla.at_risk": "SLA at risk",
  "sla.breached": "SLA breached",
};

const FIELD_LABELS: Record<string, string> = {
  priority: "Priority",
  channel: "Channel",
  subject: "Subject",
  body: "Description",
  type: "Type",
  tag: "Tag",
  status: "Status",
  customerCompany: "Customer company",
  customerEmailDomain: "Customer email domain",
};

const OP_LABELS: Record<string, string> = {
  is: "is",
  is_not: "is not",
  contains: "contains",
  not_contains: "does not contain",
  in: "is one of",
};

const RUN_STATUS_STYLE: Record<string, string> = {
  completed: "bg-success/15 text-success",
  failed: "bg-destructive/10 text-destructive",
  skipped: "bg-muted text-muted-foreground",
};

function isGroup(
  value: WorkflowConditionGroup["rules"][number] | any,
): value is WorkflowConditionGroup {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    Array.isArray((value as WorkflowConditionGroup).rules)
  );
}

function emptyGroup(): WorkflowConditionGroup {
  return { match: "all", rules: [{ field: "priority", op: "is", value: "" }] };
}

function updateGroupAtPath(
  root: WorkflowConditionGroup,
  path: number[],
  updater: (g: WorkflowConditionGroup) => WorkflowConditionGroup,
): WorkflowConditionGroup {
  if (path.length === 0) return updater(root);
  const [idx, ...rest] = path;
  const rules = [...root.rules];
  const child = rules[idx];
  if (isGroup(child)) rules[idx] = updateGroupAtPath(child, rest, updater);
  return { ...root, rules };
}

/** Count rules at any depth (used for the"all tickets" hint). */
function countRules(group: WorkflowConditionGroup | null): number {
  if (!group) return 0;
  return group.rules.reduce((n, r) => n + (isGroup(r) ? countRules(r) : 1), 0);
}

function ConditionValueInput({
  field,
  value,
  onChange,
}: {
  field: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const statusOptions = useActiveStatusOptions();
  if (field === "priority") {
    return (
      <Select
        value={value}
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
  if (field === "channel") {
    return (
      <Select
        value={value}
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
  if (field === "status") {
    return (
      <Select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 flex-1"
      >
        <option value="">Choose…</option>
        {statusOptions.map((s) => (
          <option key={s.key} value={s.key}>
            {s.label}
          </option>
        ))}
      </Select>
    );
  }
  return (
    <Input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field === "tag" ? "e.g. vip" : "Value…"}
      className="h-9 flex-1"
    />
  );
}

function ConditionGroupEditor({
  group,
  path,
  depth,
  onPatch,
}: {
  group: WorkflowConditionGroup;
  path: number[];
  depth: number;
  onPatch: (
    path: number[],
    updater: (g: WorkflowConditionGroup) => WorkflowConditionGroup,
  ) => void;
}) {
  return (
    <div
      className={cn(
        "space-y-2 rounded-lg border p-3",
        depth > 0 ? "border-dashed bg-muted/20" : "bg-muted/40",
      )}
    >
      <div className="flex items-center gap-2">
        <Label className="text-xs text-muted-foreground">Match</Label>
        <Select
          value={group.match}
          onChange={(e) =>
            onPatch(path, (g) => ({
              ...g,
              match: e.target.value as "all" | "any",
            }))
          }
          className="h-8 w-28 text-xs"
        >
          <option value="all">all of</option>
          <option value="any">any of</option>
        </Select>
        {depth > 0 && (
          <button
            type="button"
            onClick={() =>
              onPatch(path.slice(0, -1), (g) => ({
                ...g,
                rules: g.rules.filter((_, i) => i !== path[path.length - 1]),
              }))
            }
            className="ml-auto rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            aria-label="Remove group"
          >
            <Trash className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="space-y-2">
        {group.rules.map((rule, i) =>
          isGroup(rule) ? (
            <ConditionGroupEditor
              key={i}
              group={rule}
              path={[...path, i]}
              depth={depth + 1}
              onPatch={onPatch}
            />
          ) : (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Select
                value={rule.field}
                onChange={(e) =>
                  onPatch(path, (g) => ({
                    ...g,
                    rules: g.rules.map((r, idx) =>
                      idx === i && !isGroup(r)
                        ? { ...r, field: e.target.value as typeof r.field }
                        : r,
                    ),
                  }))
                }
                className="h-9 w-44"
              >
                {WORKFLOW_CONDITION_FIELDS.map((f) => (
                  <option key={f} value={f}>
                    {FIELD_LABELS[f] ?? f}
                  </option>
                ))}
              </Select>
              <Select
                value={rule.op}
                onChange={(e) =>
                  onPatch(path, (g) => ({
                    ...g,
                    rules: g.rules.map((r, idx) =>
                      idx === i && !isGroup(r)
                        ? { ...r, op: e.target.value as typeof r.op }
                        : r,
                    ),
                  }))
                }
                className="h-9 w-40"
              >
                {WORKFLOW_CONDITION_OPS.map((o) => (
                  <option key={o} value={o}>
                    {OP_LABELS[o] ?? o}
                  </option>
                ))}
              </Select>
              <ConditionValueInput
                field={rule.field}
                value={rule.value}
                onChange={(v) =>
                  onPatch(path, (g) => ({
                    ...g,
                    rules: g.rules.map((r, idx) =>
                      idx === i && !isGroup(r) ? { ...r, value: v } : r,
                    ),
                  }))
                }
              />
              <button
                type="button"
                onClick={() =>
                  onPatch(path, (g) => ({
                    ...g,
                    rules: g.rules.filter((_, idx) => idx !== i),
                  }))
                }
                className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label="Remove condition"
              >
                <Trash className="h-4 w-4" />
              </button>
            </div>
          ),
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            onPatch(path, (g) => ({
              ...g,
              rules: [
                ...g.rules,
                { field: "subject", op: "contains", value: "" },
              ],
            }))
          }
        >
          <Plus className="h-3.5 w-3.5" /> Condition
        </Button>
        {depth < 2 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              onPatch(path, (g) => ({
                ...g,
                rules: [...g.rules, emptyGroup()],
              }))
            }
          >
            <Plus className="h-3.5 w-3.5" /> Nested group
          </Button>
        )}
      </div>
    </div>
  );
}

function StepConfig({
  step,
  agents,
  teams,
  departments,
  onChange,
}: {
  step: WorkflowStep;
  agents: AgentOption[];
  teams: TeamOption[];
  departments: DeptOption[];
  onChange: (step: WorkflowStep) => void;
}) {
  const statusOptions = useActiveStatusOptions();
  switch (step.type) {
    case "assign_least_loaded":
      return (
        <Select
          value={step.teamId ?? ""}
          onChange={(e) =>
            onChange({
              type: "assign_least_loaded",
              teamId: e.target.value || undefined,
            })
          }
          className="h-9"
        >
          <option value="">Any agent in the workspace</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              Only members of {t.name}
            </option>
          ))}
        </Select>
      );
    case "assign_user":
      return (
        <Select
          value={step.userId}
          onChange={(e) =>
            onChange({ type: "assign_user", userId: e.target.value })
          }
          className="h-9"
        >
          <option value="">Choose agent…</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      );
    case "assign_team":
    case "set_group":
      return (
        <Select
          value={step.teamId}
          onChange={(e) =>
            onChange({ ...step, teamId: e.target.value } as WorkflowStep)
          }
          className="h-9"
        >
          <option value="">Choose group…</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      );
    case "set_priority":
      return (
        <Select
          value={step.priority}
          onChange={(e) =>
            onChange({ type: "set_priority", priority: e.target.value })
          }
          className="h-9"
        >
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABELS[p] ?? p}
            </option>
          ))}
        </Select>
      );
    case "set_status":
      return (
        <Select
          value={step.status}
          onChange={(e) =>
            onChange({ type: "set_status", status: e.target.value })
          }
          className="h-9"
        >
          {statusOptions.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </Select>
      );
    case "set_type":
      return (
        <Input
          value={step.ticketType}
          onChange={(e) =>
            onChange({ type: "set_type", ticketType: e.target.value })
          }
          placeholder="Ticket type slug, e.g. incident"
          className="h-9"
        />
      );
    case "set_department":
      return (
        <Select
          value={step.departmentId}
          onChange={(e) =>
            onChange({ type: "set_department", departmentId: e.target.value })
          }
          className="h-9"
        >
          <option value="">Choose department…</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      );
    case "add_tag":
      return (
        <Input
          value={step.tag}
          onChange={(e) => onChange({ type: "add_tag", tag: e.target.value })}
          placeholder="Tag name, e.g. billing"
          className="h-9"
        />
      );
    case "notify_users":
      return (
        <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border bg-background p-2">
          {agents.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No agents available.
            </p>
          )}
          {agents.map((a) => {
            const checked = step.userIds.includes(a.id);
            return (
              <label key={a.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      userIds: e.target.checked
                        ? [...step.userIds, a.id]
                        : step.userIds.filter((id) => id !== a.id),
                    })
                  }
                />
                {a.name}
              </label>
            );
          })}
        </div>
      );
    case "internal_note":
      return (
        <textarea
          value={step.text}
          onChange={(e) =>
            onChange({ type: "internal_note", text: e.target.value })
          }
          placeholder="Internal note added to the ticket timeline…"
          rows={2}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
      );
    case "auto_reply":
      return (
        <textarea
          value={step.text}
          onChange={(e) =>
            onChange({ type: "auto_reply", text: e.target.value })
          }
          placeholder="Email sent to the customer…"
          rows={3}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
      );
    case "create_approval":
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            value={step.title}
            onChange={(e) => onChange({ ...step, title: e.target.value })}
            placeholder='Approval title, e.g."Refund over ₦50,000"'
            className="h-9"
          />
          <Input
            type="number"
            min={0}
            step="0.01"
            value={step.amount ?? ""}
            onChange={(e) =>
              onChange({
                ...step,
                amount: e.target.value === "" ? null : Number(e.target.value),
              })
            }
            placeholder="Amount (optional)"
            className="h-9"
          />
        </div>
      );
    case "notify_team":
      return (
        <p className="text-[11px] text-muted-foreground">
          Notifies the assignee, the ticket group, or every agent.
        </p>
      );
    default:
      return null;
  }
}

type FormState = {
  id?: string;
  name: string;
  description: string;
  event: string;
  departmentId: string;
  groupId: string;
  position: number;
  active: boolean;
  conditions: WorkflowConditionGroup | null;
  steps: WorkflowStep[];
};

type TestSample = {
  subject: string;
  body: string;
  priority: string;
  channel: string;
  type: string;
  status: string;
  tags: string;
  customerEmail: string;
  customerCompany: string;
};

type TestResult = {
  event: string;
  matched: boolean;
  conditionSummary: string;
  plan: Array<{ type: string; status: "planned" | "skipped"; detail: string }>;
};

function WorkflowForm({
  initial,
  agents,
  teams,
  departments,
  onSaved,
  onCancel,
}: {
  initial?: WorkflowRow;
  agents: AgentOption[];
  teams: TeamOption[];
  departments: DeptOption[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<FormState>({
    id: initial?.id,
    name: initial?.name ?? "",
    description: initial?.description ?? "",
    event: initial?.event ?? "ticket.created",
    departmentId: initial?.departmentId ?? "",
    groupId: initial?.groupId ?? "",
    position: initial?.position ?? 0,
    active: initial?.active ?? true,
    conditions: initial?.conditions ?? null,
    steps: initial?.steps ?? [],
  });
  const statusOptions = useActiveStatusOptions();
  const [sample, setSample] = useState<TestSample>({
    subject: "",
    body: "",
    priority: "urgent",
    channel: "email",
    type: "",
    status: statusOptions[0]?.key ?? "open",
    tags: "",
    customerEmail: "",
    customerCompany: "",
  });
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const patchGroup = (
    path: number[],
    updater: (g: WorkflowConditionGroup) => WorkflowConditionGroup,
  ) => {
    setForm((f) => ({
      ...f,
      conditions: f.conditions
        ? updateGroupAtPath(f.conditions, path, updater)
        : f.conditions,
    }));
  };

  const groupsForDepartment = teams.filter(
    (t) => !form.departmentId || t.departmentId === form.departmentId,
  );

  async function runTest() {
    setError("");
    setBusy("test");
    setTestResult(null);
    try {
      const payload = {
        event: form.event,
        conditions:
          form.conditions && countRules(form.conditions) > 0
            ? form.conditions
            : null,
        steps: form.steps,
        sample: {
          subject: sample.subject,
          body: sample.body,
          priority: sample.priority || undefined,
          channel: sample.channel || undefined,
          type: sample.type || undefined,
          status: sample.status || undefined,
          tags: sample.tags
            ? sample.tags
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean)
            : [],
          customerEmail: sample.customerEmail || null,
          customerCompany: sample.customerCompany || null,
        },
      };
      const result: any = await api("/api/manage/workflows/test", {
        method: "POST",
        body: payload,
      });
      setTestResult(result.result as TestResult);
    } catch (e: any) {
      setError(e?.message ?? "Test failed");
    } finally {
      setBusy("");
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (form.steps.length === 0) {
      setError("Add at least one step.");
      return;
    }
    if (form.conditions && countRules(form.conditions) === 0) {
      setError("The condition group is empty - remove it or add a condition.");
      return;
    }
    setBusy("save");
    try {
      const payload = {
        name: form.name,
        description: form.description || null,
        event: form.event,
        conditions:
          form.conditions && countRules(form.conditions) > 0
            ? form.conditions
            : null,
        steps: form.steps,
        departmentId: form.departmentId || null,
        groupId: form.groupId || null,
        position: form.position,
        active: form.active,
      };
      if (form.id)
        await api(`/api/manage/workflows/${form.id}`, {
          method: "PATCH",
          body: payload,
        });
      else
        await api("/api/manage/workflows", { method: "POST", body: payload });
      onSaved();
    } catch (e: any) {
      setError(e?.message ?? "Save failed");
    } finally {
      setBusy("");
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="wf-name">Name</Label>
          <Input
            id="wf-name"
            required
            minLength={2}
            maxLength={200}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="e.g. VIP incident escalation"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wf-event">Trigger</Label>
          <Select
            id="wf-event"
            value={form.event}
            onChange={(e) => setForm({ ...form, event: e.target.value })}
          >
            {Object.entries(EVENT_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="wf-desc">Description (optional)</Label>
        <Input
          id="wf-desc"
          maxLength={300}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="What this workflow is for"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Department scope</Label>
          <Select
            value={form.departmentId}
            onChange={(e) =>
              setForm({ ...form, departmentId: e.target.value, groupId: "" })
            }
          >
            <option value="">Whole workspace</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Group scope</Label>
          <Select
            value={form.groupId}
            onChange={(e) => setForm({ ...form, groupId: e.target.value })}
            disabled={!form.departmentId}
          >
            <option value="">
              {form.departmentId ? "Any group" : "Pick a department first"}
            </option>
            {groupsForDepartment.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wf-position">Position</Label>
          <Input
            id="wf-position"
            type="number"
            min={0}
            value={form.position}
            onChange={(e) =>
              setForm({ ...form, position: Number(e.target.value) || 0 })
            }
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>
            Conditions{" "}
            {countRules(form.conditions) === 0 && (
              <span className="text-muted-foreground">(every ticket)</span>
            )}
          </Label>
          {form.conditions ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setForm({ ...form, conditions: null })}
            >
              <X className="h-3.5 w-3.5" /> Remove conditions
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setForm({ ...form, conditions: emptyGroup() })}
            >
              <Plus className="h-3.5 w-3.5" /> Add conditions
            </Button>
          )}
        </div>
        {form.conditions && (
          <ConditionGroupEditor
            group={form.conditions}
            path={[]}
            depth={0}
            onPatch={patchGroup}
          />
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>
            Steps ({form.steps.length}/{MAX_WORKFLOW_STEPS})
          </Label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={form.steps.length >= MAX_WORKFLOW_STEPS}
            onClick={() =>
              setForm({
                ...form,
                steps: [...form.steps, { type: "assign_least_loaded" }],
              })
            }
          >
            <Plus className="h-3.5 w-3.5" /> Add step
          </Button>
        </div>
        {form.steps.map((step, i) => (
          <div key={i} className="space-y-2 rounded-lg border bg-muted/40 p-3">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                {i + 1}
              </span>
              <Select
                value={step.type}
                onChange={(e) => {
                  const t = e.target.value as WorkflowStep["type"];
                  const fresh: Record<string, WorkflowStep> = {
                    assign_least_loaded: { type: "assign_least_loaded" },
                    assign_user: { type: "assign_user", userId: "" },
                    assign_team: { type: "assign_team", teamId: "" },
                    set_priority: { type: "set_priority", priority: "high" },
                    set_status: { type: "set_status", status: "pending" },
                    set_type: { type: "set_type", ticketType: "" },
                    set_department: {
                      type: "set_department",
                      departmentId: "",
                    },
                    set_group: { type: "set_group", teamId: "" },
                    add_tag: { type: "add_tag", tag: "" },
                    notify_team: { type: "notify_team" },
                    notify_users: { type: "notify_users", userIds: [] },
                    internal_note: { type: "internal_note", text: "" },
                    auto_reply: { type: "auto_reply", text: "" },
                    create_approval: { type: "create_approval", title: "" },
                  };
                  setForm({
                    ...form,
                    steps: form.steps.map((s, idx) =>
                      idx === i ? fresh[t] : s,
                    ),
                  });
                }}
                className="h-9 flex-1"
              >
                {WORKFLOW_STEP_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {STEP_LABELS[t]}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                disabled={i === 0}
                onClick={() => {
                  const steps = [...form.steps];
                  [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
                  setForm({ ...form, steps });
                }}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                aria-label="Move step up"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={i === form.steps.length - 1}
                onClick={() => {
                  const steps = [...form.steps];
                  [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
                  setForm({ ...form, steps });
                }}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                aria-label="Move step down"
              >
                <ArrowDown className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    steps: form.steps.filter((_, idx) => idx !== i),
                  })
                }
                className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label="Remove step"
              >
                <Trash className="h-4 w-4" />
              </button>
            </div>
            <StepConfig
              step={step}
              agents={agents}
              teams={teams}
              departments={departments}
              onChange={(s) =>
                setForm({
                  ...form,
                  steps: form.steps.map((old, idx) => (idx === i ? s : old)),
                })
              }
            />
          </div>
        ))}
        {form.steps.length === 0 && (
          <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
            No steps yet. Steps run top to bottom when the trigger fires and the
            conditions match.
          </p>
        )}
      </div>

      <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
        <div className="flex items-center justify-between">
          <Label className="flex items-center gap-1.5">
            <Flask className="h-3.5 w-3.5" /> Dry run (no changes are saved)
          </Label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy === "test"}
            onClick={runTest}
          >
            {busy === "test" ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Flask className="h-3.5 w-3.5" />
            )}{" "}
            Test
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Input
            value={sample.subject}
            onChange={(e) => setSample({ ...sample, subject: e.target.value })}
            placeholder="Sample subject"
            className="h-9 sm:col-span-2"
          />
          <Input
            value={sample.tags}
            onChange={(e) => setSample({ ...sample, tags: e.target.value })}
            placeholder="Tags (comma separated)"
            className="h-9"
          />
          <Select
            value={sample.priority}
            onChange={(e) => setSample({ ...sample, priority: e.target.value })}
            className="h-9"
          >
            {Object.entries(PRIORITY_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
          <Select
            value={sample.channel}
            onChange={(e) => setSample({ ...sample, channel: e.target.value })}
            className="h-9"
          >
            {Object.entries(CHANNEL_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
          <Select
            value={sample.status}
            onChange={(e) => setSample({ ...sample, status: e.target.value })}
            className="h-9"
          >
            {statusOptions.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </Select>
          <Input
            value={sample.customerEmail}
            onChange={(e) =>
              setSample({ ...sample, customerEmail: e.target.value })
            }
            placeholder="Customer email"
            className="h-9"
          />
          <Input
            value={sample.customerCompany}
            onChange={(e) =>
              setSample({ ...sample, customerCompany: e.target.value })
            }
            placeholder="Customer company"
            className="h-9"
          />
          <Input
            value={sample.type}
            onChange={(e) => setSample({ ...sample, type: e.target.value })}
            placeholder="Type slug"
            className="h-9"
          />
        </div>
        <Input
          value={sample.body}
          onChange={(e) => setSample({ ...sample, body: e.target.value })}
          placeholder="Sample description"
          className="h-9"
        />
        {testResult && (
          <div className="space-y-1.5 rounded-md border bg-background p-3 text-sm">
            <p className="font-medium">
              {testResult.matched ? (
                <Badge className="bg-success/15 text-success">
                  Conditions matched
                </Badge>
              ) : (
                <Badge className="bg-muted text-muted-foreground">
                  Conditions did not match
                </Badge>
              )}
              {""}
              <span className="text-xs text-muted-foreground">
                {testResult.conditionSummary}
              </span>
            </p>
            {testResult.matched &&
              testResult.plan.map((item, i) => (
                <p key={i} className="flex items-center gap-2 text-xs">
                  <Badge
                    className={
                      item.status === "planned"
                        ? "bg-primary/10 text-primary"
                        : "bg-muted text-muted-foreground"
                    }
                  >
                    {item.status}
                  </Badge>
                  <span className="font-medium">
                    {STEP_LABELS[item.type as keyof typeof STEP_LABELS] ??
                      item.type}
                  </span>
                  <span className="text-muted-foreground">{item.detail}</span>
                </p>
              ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => setForm({ ...form, active: e.target.checked })}
          />
          Active
        </label>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant="brand" disabled={busy === "save"}>
            {busy === "save" ? (
              <CircleNotch className="h-4 w-4 animate-spin" />
            ) : (
              <FloppyDisk className="h-4 w-4" />
            )}{" "}
            Save workflow
          </Button>
        </div>
      </div>
    </form>
  );
}

export function WorkflowsManager({
  workflows,
  runs,
  agents,
  teams,
  departments,
  canManage,
}: {
  workflows: WorkflowRow[];
  runs: WorkflowRunRow[];
  agents: AgentOption[];
  teams: TeamOption[];
  departments: DeptOption[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<WorkflowRow | "new" | null>(null);
  const [showRuns, setShowRuns] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const deptName = (id: string | null) =>
    departments.find((d) => d.id === id)?.name ?? null;
  const teamName = (id: string | null) =>
    teams.find((t) => t.id === id)?.name ?? null;

  async function toggleActive(w: WorkflowRow) {
    setBusy(`toggle-${w.id}`);
    setError("");
    try {
      await api(`/api/manage/workflows/${w.id}`, {
        method: "PATCH",
        body: { active: !w.active },
      });
      setNotice(
        w.active
          ? `Workflow"${w.name}" disabled.`
          : `Workflow"${w.name}" enabled.`,
      );
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not update the workflow");
    } finally {
      setBusy("");
    }
  }

  async function remove(w: WorkflowRow) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Delete workflow"${w.name}"? Run history is kept.`)
    )
      return;
    setBusy(`delete-${w.id}`);
    setError("");
    try {
      await api(`/api/manage/workflows/${w.id}`, { method: "DELETE" });
      setNotice(`Workflow"${w.name}" deleted.`);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not delete the workflow");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Workflows"
        subtitle="Multi-step ticket workflows: trigger, conditions and ordered actions, with a dry-run tester and a full run ledger."
        icon={<WorkflowIcon className="h-5 w-5" />}
        action={
          canManage && !editing ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setShowRuns((v) => !v)}>
                <ClockCounterClockwise className="h-4 w-4" />{" "}
                {showRuns ? "Hide runs" : "Run history"}
              </Button>
              <Button variant="brand" onClick={() => setEditing("new")}>
                <Plus className="h-4 w-4" /> New workflow
              </Button>
            </div>
          ) : undefined
        }
      />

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
          You can view workflows but need tenant-scoped{" "}
          <code className="rounded bg-muted px-1">workflow.manage</code> to
          create or edit them.
        </p>
      )}

      {editing ? (
        <Card>
          <CardHeader>
            <CardTitle>
              {editing === "new" ? "New workflow" : `Edit"${editing.name}"`}
            </CardTitle>
            <CardDescription>
              Steps run in order when the trigger fires and every condition
              matches. Use the dry run to verify before saving.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <WorkflowForm
              initial={editing === "new" ? undefined : editing}
              agents={agents}
              teams={teams}
              departments={departments}
              onSaved={() => {
                setEditing(null);
                setNotice("Workflow saved.");
                router.refresh();
              }}
              onCancel={() => setEditing(null)}
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {workflows.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No workflows yet. Create one to automate routing, tagging,
                notifications and approvals.
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {workflows.map((w) => (
                <Card key={w.id}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                          {w.name}
                          <Badge
                            className={
                              w.active
                                ? "bg-success/15 text-success"
                                : "bg-muted text-muted-foreground"
                            }
                          >
                            {w.active ? "active" : "disabled"}
                          </Badge>
                        </CardTitle>
                        <CardDescription className="mt-1">
                          {EVENT_LABELS[w.event] ?? w.event}
                          {w.departmentId || w.groupId
                            ? ` · scope: ${deptName(w.departmentId) ?? "department"}${w.groupId ? ` / ${teamName(w.groupId)}` : ""}`
                            : " · whole workspace"}
                          {" · ran"}
                          {w.runCount}×
                        </CardDescription>
                      </div>
                      {canManage && (
                        <div className="flex shrink-0 gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditing(w)}
                            aria-label={`Edit ${w.name}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy === `toggle-${w.id}`}
                            onClick={() => toggleActive(w)}
                            aria-label={
                              w.active ? "Disable workflow" : "Enable workflow"
                            }
                          >
                            <Power
                              className={cn(
                                "h-4 w-4",
                                w.active
                                  ? "text-success"
                                  : "text-muted-foreground",
                              )}
                            />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy === `delete-${w.id}`}
                            onClick={() => remove(w)}
                            aria-label={`Delete ${w.name}`}
                          >
                            <Trash className="h-4 w-4" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <p className="text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">When:</span>{" "}
                      {describeWorkflowConditions(w.conditions)}
                    </p>
                    <ol className="space-y-1">
                      {w.steps.map((s, i) => (
                        <li key={i} className="flex items-center gap-2">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                            {i + 1}
                          </span>
                          <span className="text-xs">
                            {describeWorkflowStep(s)}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {showRuns && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ClockCounterClockwise className="h-4 w-4" /> Run history
                </CardTitle>
                <CardDescription>
                  Newest first. Failed runs keep their error; skipped steps
                  explain why.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {runs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No workflow runs yet.
                  </p>
                ) : (
                  <div className="divide-y rounded-lg border">
                    {runs.map((r) => (
                      <div key={r.id} className="space-y-1 p-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            className={cn(
                              "border-0",
                              RUN_STATUS_STYLE[r.status] ?? "bg-muted",
                            )}
                          >
                            {r.status}
                          </Badge>
                          <span className="font-medium">
                            {r.workflowName ?? "(deleted workflow)"}
                          </span>
                          {r.ticketId && r.ticketNumber !== null && (
                            <Link
                              href={`/dashboard/tickets/${r.ticketId}`}
                              className="text-xs text-primary underline-offset-4 hover:underline"
                            >
                              ticket #{r.ticketNumber}
                            </Link>
                          )}
                          <span className="text-xs text-muted-foreground">
                            {EVENT_LABELS[r.event] ?? r.event}
                          </span>
                          <span className="ml-auto text-xs text-muted-foreground">
                            {new Date(r.createdAt).toLocaleString()}
                          </span>
                        </div>
                        {r.error && (
                          <p className="text-xs text-destructive">{r.error}</p>
                        )}
                        {r.stepResults.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {r.stepResults.map((s, i) => (
                              <span
                                key={i}
                                className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                              >
                                {s.status === "applied"
                                  ? "✓"
                                  : s.status === "skipped"
                                    ? "-"
                                    : "✕"}{" "}
                                {s.detail}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
