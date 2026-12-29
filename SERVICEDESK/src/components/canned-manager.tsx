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
import { cn, PRIORITY_LABELS, TICKET_TYPE_LABELS } from "@/lib/utils";
import {
  statusLabelOf,
  useActiveStatusOptions,
} from "@/components/status-catalogue";
import {
  Plus,
  Trash,
  CircleNotch,
  Quotes,
  PlayCircle,
  FloppyDisk,
  Pencil,
  X,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";

type Canned = {
  id: string;
  title: string;
  shortcut: string | null;
  category: string | null;
  body: string;
};
type MacroAction = { type: string; value?: string };
type Macro = {
  id: string;
  name: string;
  description: string | null;
  body: string;
  actions: MacroAction[];
  useCount: number;
};

const MACRO_ACTION_LABELS: Record<string, string> = {
  assign_me: "Assign to me",
  set_status: "Set status",
  set_priority: "Set priority",
  set_type: "Set type",
  add_tag: "Add tag",
  reply: "Send reply",
};

function MacroForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: Macro;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [actions, setActions] = useState<MacroAction[]>(
    initial?.actions?.length
      ? initial.actions
      : [
          { type: "assign_me" },
          { type: "set_status", value: "resolved" },
          { type: "reply", value: "" },
        ],
  );
  const statusOptions = useActiveStatusOptions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function update(i: number, patch: Partial<MacroAction>) {
    setActions((as) =>
      as.map((a, idx) => (idx === i ? { ...a, ...patch } : a)),
    );
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const reply = actions
      .filter((a) => a.type === "reply")
      .map((a) => a.value ?? "")
      .filter(Boolean)
      .join("\n\n");
    const cleanActions = actions.filter(
      (a) => a.type !== "reply" || (a.value ?? "").trim(),
    );
    if (
      cleanActions.some(
        (a) => a.type !== "assign_me" && !(a.value ?? "").trim(),
      )
    ) {
      setError("Every action needs a value - fill it in or remove the action.");
      return;
    }
    if (cleanActions.length === 0) {
      setError("Add at least one action.");
      return;
    }
    setBusy(true);
    try {
      const payload = { name, description, body: reply, actions: cleanActions };
      if (initial)
        await api(`/api/manage/macros/${initial.id}`, {
          method: "PATCH",
          body: payload,
        });
      else await api("/api/manage/macros", { method: "POST", body: payload });
      onSaved();
    } catch (e: any) {
      setError(e.message ?? "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Macro name</Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Close as resolved"
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label>Description</Label>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="When to use this macro"
          />
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Actions (run in order)
        </p>
        {actions.map((a, i) => (
          <div
            key={i}
            className="flex flex-wrap items-start gap-2 rounded-lg border bg-muted/40 p-3"
          >
            <Select
              value={a.type}
              onChange={(e) => update(i, { type: e.target.value, value: "" })}
              className="h-9 w-40"
            >
              {Object.entries(MACRO_ACTION_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
            {a.type === "set_status" && (
              <Select
                value={a.value ?? ""}
                onChange={(e) => update(i, { value: e.target.value })}
                className="h-9 w-36"
              >
                <option value="">Choose…</option>
                {statusOptions.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </Select>
            )}
            {a.type === "set_priority" && (
              <Select
                value={a.value ?? ""}
                onChange={(e) => update(i, { value: e.target.value })}
                className="h-9 w-36"
              >
                <option value="">Choose…</option>
                {Object.entries(PRIORITY_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
            {a.type === "set_type" && (
              <Select
                value={a.value ?? ""}
                onChange={(e) => update(i, { value: e.target.value })}
                className="h-9 w-40"
              >
                <option value="">Choose…</option>
                {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
            {a.type === "add_tag" && (
              <Input
                value={a.value ?? ""}
                onChange={(e) => update(i, { value: e.target.value })}
                placeholder="Tag name"
                className="h-9 w-40"
              />
            )}
            {a.type === "reply" && (
              <textarea
                value={a.value ?? ""}
                onChange={(e) => update(i, { value: e.target.value })}
                placeholder="Message sent to the customer when this macro is applied…"
                rows={3}
                className="w-full flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm sm:min-w-[16rem]"
              />
            )}
            <button
              type="button"
              onClick={() =>
                setActions((as) => as.filter((_, idx) => idx !== i))
              }
              className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            setActions((as) => [...as, { type: "add_tag", value: "" }])
          }
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <Plus className="h-3.5 w-3.5" /> Add action
        </button>
        <p className="text-[11px] text-muted-foreground">
          If a status of Resolved is set alongside a reply, the reply resolves
          the ticket and triggers the CSAT survey.
        </p>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="brand" disabled={busy}>
          {busy ? (
            <CircleNotch className="h-4 w-4 animate-spin" />
          ) : (
            <FloppyDisk className="h-4 w-4" />
          )}{" "}
          Save macro
        </Button>
      </div>
    </form>
  );
}

export function CannedManager({
  canned,
  macros,
  agents,
  teams,
}: {
  canned: Canned[];
  macros: Macro[];
  agents: { id: string; name: string }[];
  teams: { id: string; name: string }[];
}) {
  const router = useRouter();
  const statusOptions = useActiveStatusOptions();
  const [form, setForm] = useState({
    title: "",
    shortcut: "",
    category: "",
    body: "",
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    title: "",
    shortcut: "",
    category: "",
    body: "",
  });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [macroMode, setMacroMode] = useState<"none" | "new" | string>("none");

  async function addCanned(e: React.FormEvent) {
    e.preventDefault();
    setBusy("new-canned");
    setError("");
    try {
      await api("/api/manage/canned-replies", { method: "POST", body: form });
      setForm({ title: "", shortcut: "", category: "", body: "" });
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Could not save");
    } finally {
      setBusy("");
    }
  }

  async function saveCanned(id: string) {
    setBusy(id);
    setError("");
    try {
      await api(`/api/manage/canned-replies/${id}`, {
        method: "PATCH",
        body: editForm,
      });
      setEditing(null);
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Could not save");
    } finally {
      setBusy("");
    }
  }

  async function removeCanned(id: string) {
    if (!confirm("Delete this canned reply?")) return;
    setBusy(id);
    try {
      await api(`/api/manage/canned-replies/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function removeMacro(id: string) {
    if (!confirm("Delete this macro?")) return;
    setBusy(id);
    try {
      await api(`/api/manage/macros/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Canned Replies & Macros"
        subtitle="Save time with reusable responses and one-click actions on tickets."
        icon={<Quotes className="h-5 w-5" />}
      />

      <div className="grid gap-6 xl:grid-cols-2">
        {/* Canned replies */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Quotes className="h-5 w-5 text-brass-text" weight="light" />
            <h3 className="font-display text-[1.35rem] font-normal tracking-[-0.01em]">Canned replies</h3>
            <span className="text-sm text-muted-foreground">
              ({canned.length})
            </span>
          </div>
          {canned.map((c) => (
            <Card key={c.id}>
              <CardContent className="p-4">
                {editing === c.id ? (
                  <div className="space-y-3">
                    <Input
                      value={editForm.title}
                      onChange={(e) =>
                        setEditForm({ ...editForm, title: e.target.value })
                      }
                      placeholder="Title"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        value={editForm.shortcut}
                        onChange={(e) =>
                          setEditForm({ ...editForm, shortcut: e.target.value })
                        }
                        placeholder="Shortcut e.g. /thanks"
                      />
                      <Input
                        value={editForm.category}
                        onChange={(e) =>
                          setEditForm({ ...editForm, category: e.target.value })
                        }
                        placeholder="Category"
                      />
                    </div>
                    <textarea
                      value={editForm.body}
                      onChange={(e) =>
                        setEditForm({ ...editForm, body: e.target.value })
                      }
                      rows={4}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="brand"
                        onClick={() => saveCanned(c.id)}
                        disabled={busy === c.id}
                      >
                        {busy === c.id && (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        )}{" "}
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">{c.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {c.shortcut && (
                            <code className="mr-2 rounded bg-muted px-1 py-0.5">
                              {c.shortcut}
                            </code>
                          )}
                          {c.category && (
                            <span className="rounded-full bg-muted px-2 py-0.5">
                              {c.category}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button
                          onClick={() => {
                            setEditing(c.id);
                            setEditForm({
                              title: c.title,
                              shortcut: c.shortcut ?? "",
                              category: c.category ?? "",
                              body: c.body,
                            });
                          }}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          title="Edit"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => removeCanned(c.id)}
                          disabled={busy === c.id}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          title="Delete"
                        >
                          <Trash className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap line-clamp-3 text-sm text-muted-foreground">
                      {c.body}
                    </p>
                  </>
                )}
              </CardContent>
            </Card>
          ))}
          {canned.length === 0 && (
            <Card>
              <CardContent className="p-6 text-center text-sm text-muted-foreground">
                No canned replies yet.
              </CardContent>
            </Card>
          )}

          <Card className="border-dashed">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Plus className="h-4 w-4" /> New canned reply
              </CardTitle>
              <CardDescription>
                Agents can insert these from the ticket composer.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={addCanned} className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Title</Label>
                  <Input
                    value={form.title}
                    onChange={(e) =>
                      setForm({ ...form, title: e.target.value })
                    }
                    placeholder="e.g. Bank transfer details"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Shortcut</Label>
                    <Input
                      value={form.shortcut}
                      onChange={(e) =>
                        setForm({ ...form, shortcut: e.target.value })
                      }
                      placeholder="/bank"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Category</Label>
                    <Input
                      value={form.category}
                      onChange={(e) =>
                        setForm({ ...form, category: e.target.value })
                      }
                      placeholder="Billing"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Message</Label>
                  <textarea
                    value={form.body}
                    onChange={(e) => setForm({ ...form, body: e.target.value })}
                    rows={4}
                    placeholder="Hi {{customer.name}}, thanks for reaching out."
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    required
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {
                      "Variables: {{customer.name}}, {{customer.email}}, {{ticket.number}}, {{agent.name}}"
                    }
                  </p>
                </div>
                {error && !editing && (
                  <p className="text-sm text-destructive">{error}</p>
                )}
                <Button
                  type="submit"
                  variant="outline"
                  className="w-full"
                  disabled={busy === "new-canned"}
                >
                  {busy === "new-canned" ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}{" "}
                  Add canned reply
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        {/* Macros */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PlayCircle className="h-5 w-5 text-brass-text" weight="light" />
              <h3 className="font-display text-[1.35rem] font-normal tracking-[-0.01em]">Macros</h3>
              <span className="text-sm text-muted-foreground">
                ({macros.length})
              </span>
            </div>
            {macroMode !== "new" && (
              <Button size="sm" onClick={() => setMacroMode("new")}>
                <Plus className="h-4 w-4" /> New macro
              </Button>
            )}
          </div>

          {macroMode === "new" && (
            <Card className="border-primary/30">
              <CardHeader>
                <CardTitle className="text-base">New macro</CardTitle>
              </CardHeader>
              <CardContent>
                <MacroForm
                  onSaved={() => {
                    setMacroMode("none");
                    router.refresh();
                  }}
                  onCancel={() => setMacroMode("none")}
                />
              </CardContent>
            </Card>
          )}

          {macros.map((m) => (
            <Card key={m.id}>
              <CardContent className="p-4">
                {macroMode === m.id ? (
                  <MacroForm
                    initial={m}
                    onSaved={() => {
                      setMacroMode("none");
                      router.refresh();
                    }}
                    onCancel={() => setMacroMode("none")}
                  />
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 font-medium">
                          {m.name}
                          <span className="text-[11px] font-normal text-muted-foreground">
                            used {m.useCount}×
                          </span>
                        </p>
                        {m.description && (
                          <p className="text-xs text-muted-foreground">
                            {m.description}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button
                          onClick={() => setMacroMode(m.id)}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          title="Edit"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => removeMacro(m.id)}
                          disabled={busy === m.id}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          title="Delete"
                        >
                          <Trash className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {m.actions.map((a, i) => (
                        <span
                          key={i}
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[11px] font-medium",
                            a.type === "reply"
                              ? "bg-primary/10 text-primary"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {MACRO_ACTION_LABELS[a.type] ?? a.type}
                          {a.type === "assign_me"
                            ? ""
                            : `: ${a.type === "set_status" ? statusLabelOf(statusOptions, a.value ?? "") : a.type === "set_priority" ? (PRIORITY_LABELS[a.value ?? ""] ?? a.value) : a.type === "set_type" ? (TICKET_TYPE_LABELS[a.value ?? ""] ?? a.value) : a.type === "reply" ? `“${(a.value ?? "").slice(0, 40)}${(a.value ?? "").length > 40 ? "…" : ""}”` : a.value}`}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          ))}
          {macros.length === 0 && macroMode !== "new" && (
            <Card>
              <CardContent className="p-6 text-center text-sm text-muted-foreground">
                No macros yet. Macros set fields and send a reply in one click
                from the ticket view.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
