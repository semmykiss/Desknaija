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
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api-client";
import {
  STATUS_STAGE_LABELS,
  type TicketStatusStage,
} from "@/lib/ticket-statuses";
import {
  Check,
  CircleNotch,
  Plus,
  Stack,
  Star,
  Trash,
  X,
} from "@phosphor-icons/react/ssr";

type StatusRow = {
  id: string;
  key: string;
  label: string;
  description: string | null;
  stage: string;
  color: string;
  position: number;
  isActive: boolean;
  isDefault: boolean;
};

const STAGES: TicketStatusStage[] = ["open", "pending", "resolved", "closed"];

const STAGE_META: Record<
  TicketStatusStage,
  { dot: string; badge: "open" | "pending" | "resolved" | "secondary"; blurb: string }
> = {
  open: {
    dot: "bg-status-open",
    badge: "open",
    blurb: "Active work — these tickets count towards open load and SLA clocks.",
  },
  pending: {
    dot: "bg-status-pending",
    badge: "pending",
    blurb: "Waiting on someone — SLA response clocks are paused here.",
  },
  resolved: {
    dot: "bg-status-resolved",
    badge: "resolved",
    blurb: "Fixed — customers are asked to confirm; tickets may reopen.",
  },
  closed: {
    dot: "bg-muted-foreground/60",
    badge: "secondary",
    blurb: "Done and dusted — closed tickets drop out of active queues.",
  },
};

const COLOR_PRESETS = [
  "#4C1D95",
  "#1D4ED8",
  "#0E7490",
  "#1D6B43",
  "#8A5A0A",
  "#B42318",
  "#C11574",
  "#635B76",
];

/** Readable foreground (black/white) for a hex background. */
function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#ffffff";
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#111827" : "#ffffff";
}

export function StatusManager({
  initialStatuses,
  canManage,
}: {
  initialStatuses: StatusRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<StatusRow[]>(initialStatuses);
  const [edits, setEdits] = useState<
    Record<string, { label: string; stage: string; color: string }>
  >({});
  const [busy, setBusy] = useState<string>("");
  const [flash, setFlash] = useState<{ ok: boolean; message: string } | null>(
    null,
  );
  const [newStatus, setNewStatus] = useState({
    label: "",
    key: "",
    stage: "open",
    color: "#4C1D95",
  });

  function editOf(s: StatusRow) {
    return edits[s.id] ?? { label: s.label, stage: s.stage, color: s.color };
  }
  function setEdit(
    id: string,
    patch: Partial<{ label: string; stage: string; color: string }>,
    base: StatusRow,
  ) {
    setEdits((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] ?? {
          label: base.label,
          stage: base.stage,
          color: base.color,
        }),
        ...patch,
      },
    }));
  }
  function discardEdit(id: string) {
    setEdits((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || busy) return;
    setBusy("new");
    setFlash(null);
    try {
      const res = await api<{ status: StatusRow }>(
        "/api/manage/ticket-statuses",
        {
          method: "POST",
          body: {
            label: newStatus.label.trim(),
            key: newStatus.key.trim() || undefined,
            stage: newStatus.stage,
            color: newStatus.color,
          },
        },
      );
      setRows((prev) => [...prev, res.status]);
      setNewStatus({ label: "", key: "", stage: "open", color: "#4C1D95" });
      setFlash({ ok: true, message: `Status “${res.status.label}” created.` });
      router.refresh();
    } catch (err: any) {
      setFlash({
        ok: false,
        message: err?.message ?? "Could not create status",
      });
    } finally {
      setBusy("");
    }
  }

  async function save(s: StatusRow) {
    if (!canManage || busy) return;
    const draft = editOf(s);
    setBusy(s.id);
    setFlash(null);
    try {
      const res = await api<{ status: StatusRow }>(
        `/api/manage/ticket-statuses/${s.id}`,
        {
          method: "PATCH",
          body: {
            label: draft.label.trim(),
            stage: draft.stage,
            color: draft.color,
          },
        },
      );
      setRows((prev) => prev.map((r) => (r.id === s.id ? res.status : r)));
      discardEdit(s.id);
      setFlash({ ok: true, message: `Status “${res.status.label}” saved.` });
      router.refresh();
    } catch (err: any) {
      setFlash({
        ok: false,
        message: err?.message ?? "Could not save status",
      });
    } finally {
      setBusy("");
    }
  }

  async function patchQuick(
    s: StatusRow,
    body: Record<string, unknown>,
    message: string,
  ) {
    if (!canManage || busy) return;
    setBusy(s.id);
    setFlash(null);
    try {
      const res = await api<{ status: StatusRow }>(
        `/api/manage/ticket-statuses/${s.id}`,
        { method: "PATCH", body },
      );
      setRows((prev) =>
        prev.map((r) =>
          r.id === s.id
            ? res.status
            : body.isDefault === true && r.id !== s.id
              ? { ...r, isDefault: false }
              : r,
        ),
      );
      setFlash({ ok: true, message });
      router.refresh();
    } catch (err: any) {
      setFlash({ ok: false, message: err?.message ?? "Update failed" });
    } finally {
      setBusy("");
    }
  }

  async function remove(s: StatusRow) {
    if (!canManage || busy) return;
    if (!window.confirm(`Delete status “${s.label}”? Tickets using it keep the key, but it disappears from pickers.`))
      return;
    setBusy(s.id);
    setFlash(null);
    try {
      await api(`/api/manage/ticket-statuses/${s.id}`, { method: "DELETE" });
      setRows((prev) => prev.filter((r) => r.id !== s.id));
      setFlash({ ok: true, message: `Status “${s.label}” deleted.` });
      router.refresh();
    } catch (err: any) {
      setFlash({
        ok: false,
        message: err?.message ?? "Could not delete status",
      });
    } finally {
      setBusy("");
    }
  }

  const knownStages = new Set<string>(STAGES);
  const groups = STAGES.map((stage) => ({
    stage,
    items: rows
      .filter((r) => r.stage === stage)
      .sort((a, b) => a.position - b.position),
  }));
  const others = rows.filter((r) => !knownStages.has(r.stage));

  return (
    <Card id="statuses">
      <CardHeader className="space-y-1">
        <CardTitle className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Stack className="h-4 w-4" />
          </span>
          Editable ticket statuses
        </CardTitle>
        <CardDescription>
          Rename, recolour and add statuses. Each one maps to a workflow stage
          that drives queues, SLA clocks, reopen rules and automation.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {flash && (
          <div
            role="status"
            className={cn(
              "rounded-lg border px-3 py-2 text-xs",
              flash.ok
                ? "border-success/30 bg-success/10 text-success"
                : "border-destructive/30 bg-destructive/10 text-destructive",
            )}
          >
            {flash.message}
          </div>
        )}

        {groups.map(
          ({ stage, items }) =>
            items.length > 0 && (
              <section key={stage} className="space-y-2">
                <div className="flex items-center gap-2">
                  <span
                    className={cn("h-2 w-2 rounded-full", STAGE_META[stage].dot)}
                  />
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {STATUS_STAGE_LABELS[stage].split(" (")[0]}
                    <span className="ml-1.5 font-normal normal-case tracking-normal text-muted-foreground/70">
                      · {items.length}
                    </span>
                  </h4>
                  <span className="hidden text-[11px] text-muted-foreground/60 md:inline">
                    {STAGE_META[stage].blurb}
                  </span>
                  <div className="h-px flex-1 bg-border/60" />
                </div>

                {items.map((s) => {
                  const draft = editOf(s);
                  const dirty =
                    draft.label !== s.label ||
                    draft.stage !== s.stage ||
                    draft.color !== s.color;
                  return (
                    <div
                      key={s.id}
                      className={cn(
                        "flex flex-wrap items-center gap-2.5 rounded-xl border bg-card p-2.5 transition-colors",
                        dirty
                          ? "border-primary/40 bg-primary/[0.03]"
                          : "border-border/60 hover:border-border",
                        !s.isActive && "opacity-60",
                      )}
                    >
                      {/* Colour swatch — click to change */}
                      <label
                        className="relative h-8 w-8 shrink-0 cursor-pointer rounded-lg ring-1 ring-inset ring-black/10 transition hover:scale-105"
                        style={{ backgroundColor: draft.color }}
                        title="Change colour"
                      >
                        <input
                          type="color"
                          value={draft.color}
                          disabled={!canManage}
                          onChange={(e) =>
                            setEdit(s.id, { color: e.target.value }, s)
                          }
                          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                          aria-label={`Colour for ${s.label}`}
                        />
                      </label>

                      {/* Live preview chip */}
                      <span
                        className="hidden shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold shadow-xs sm:inline-block"
                        style={{
                          backgroundColor: draft.color,
                          color: readableOn(draft.color),
                        }}
                      >
                        {draft.label.trim() || "Untitled"}
                      </span>

                      {/* Label */}
                      <Input
                        value={draft.label}
                        disabled={!canManage}
                        onChange={(e) =>
                          setEdit(s.id, { label: e.target.value }, s)
                        }
                        className="h-8 min-w-[8rem] flex-1 sm:max-w-[15rem]"
                        maxLength={80}
                        aria-label={`Label for ${s.key}`}
                      />

                      {/* Key */}
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                        {s.key}
                      </span>

                      {/* Stage */}
                      <Select
                        value={draft.stage}
                        disabled={!canManage}
                        onChange={(e) =>
                          setEdit(s.id, { stage: e.target.value }, s)
                        }
                        className="h-8 w-[10.5rem]"
                        aria-label={`Stage for ${s.label}`}
                      >
                        {STAGES.map((st) => (
                          <option key={st} value={st}>
                            {STATUS_STAGE_LABELS[st]}
                          </option>
                        ))}
                      </Select>

                      <div className="ml-auto flex flex-wrap items-center gap-1.5">
                        {s.isDefault ? (
                          <Badge variant="info" className="gap-1">
                            <Star className="h-3 w-3" weight="fill" /> Default
                          </Badge>
                        ) : canManage ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            disabled={busy === s.id}
                            onClick={() =>
                              void patchQuick(
                                s,
                                { isDefault: true },
                                `Default status set to “${s.label}”.`,
                              )
                            }
                          >
                            <Star className="h-3 w-3" /> Make default
                          </Button>
                        ) : null}

                        <button
                          type="button"
                          disabled={!canManage || busy === s.id}
                          onClick={() =>
                            void patchQuick(
                              s,
                              { isActive: !s.isActive },
                              `Status “${s.label}” ${s.isActive ? "deactivated" : "activated"}.`,
                            )
                          }
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide transition",
                            s.isActive
                              ? "border-success/25 bg-success/10 text-success hover:bg-success/20"
                              : "border-border bg-muted text-muted-foreground hover:bg-accent",
                            (!canManage || busy === s.id) &&
                              "pointer-events-none opacity-60",
                          )}
                          title={
                            s.isActive ? "Click to deactivate" : "Click to activate"
                          }
                        >
                          {s.isActive ? "Active" : "Inactive"}
                        </button>

                        {canManage && dirty && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              disabled={busy === s.id}
                              onClick={() => void save(s)}
                            >
                              {busy === s.id ? (
                                <CircleNotch className="h-3 w-3 animate-spin" />
                              ) : (
                                <Check className="h-3 w-3" />
                              )}{" "}
                              Save
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              disabled={busy === s.id}
                              onClick={() => discardEdit(s.id)}
                              aria-label="Discard changes"
                              title="Discard changes"
                            >
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            className="rounded-md p-1.5 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                            disabled={busy === s.id}
                            onClick={() => void remove(s)}
                            aria-label={`Delete ${s.label}`}
                            title="Delete status"
                          >
                            <Trash className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </section>
            ),
        )}

        {others.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center gap-2">
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Other
              </h4>
              <div className="h-px flex-1 bg-border/60" />
            </div>
            {others.map((s) => (
              <div
                key={s.id}
                className="flex items-center gap-2 rounded-xl border border-border/60 bg-card p-2.5 text-sm"
              >
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                {s.label}
                <span className="font-mono text-[10.5px] text-muted-foreground">
                  {s.key}
                </span>
              </div>
            ))}
          </section>
        )}

        {rows.length === 0 && (
          <p className="rounded-lg border border-dashed border-border/70 bg-muted/20 px-3 py-6 text-center text-sm text-muted-foreground">
            No statuses yet. Add the first one below.
          </p>
        )}

        {canManage && (
          <form
            onSubmit={create}
            className="space-y-3 rounded-xl border border-dashed border-border/80 bg-muted/20 p-4"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Add a status
            </p>
            <div className="flex flex-wrap items-end gap-2.5">
              <div className="min-w-[10rem] flex-1">
                <Label
                  htmlFor="new-status-label"
                  className="text-[11px] text-muted-foreground"
                >
                  Label
                </Label>
                <Input
                  id="new-status-label"
                  value={newStatus.label}
                  onChange={(e) =>
                    setNewStatus({ ...newStatus, label: e.target.value })
                  }
                  placeholder="e.g. Awaiting parts"
                  maxLength={80}
                  className="mt-1 h-9"
                  required
                />
              </div>
              <div className="w-36">
                <Label
                  htmlFor="new-status-key"
                  className="text-[11px] text-muted-foreground"
                >
                  Key (optional)
                </Label>
                <Input
                  id="new-status-key"
                  value={newStatus.key}
                  onChange={(e) =>
                    setNewStatus({ ...newStatus, key: e.target.value })
                  }
                  placeholder="awaiting_parts"
                  maxLength={60}
                  className="mt-1 h-9 font-mono text-xs"
                />
              </div>
              <div className="w-56">
                <Label
                  htmlFor="new-status-stage"
                  className="text-[11px] text-muted-foreground"
                >
                  Stage
                </Label>
                <Select
                  id="new-status-stage"
                  value={newStatus.stage}
                  onChange={(e) =>
                    setNewStatus({ ...newStatus, stage: e.target.value })
                  }
                  className="mt-1 h-9"
                >
                  {STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {STATUS_STAGE_LABELS[stage]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label className="text-[11px] text-muted-foreground">
                  Colour
                </Label>
                <div className="mt-1 flex items-center gap-1.5">
                  {COLOR_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewStatus({ ...newStatus, color: c })}
                      className={cn(
                        "h-6 w-6 rounded-md ring-1 ring-inset ring-black/10 transition hover:scale-110",
                        newStatus.color.toLowerCase() === c.toLowerCase() &&
                          "ring-2 ring-primary ring-offset-1",
                      )}
                      style={{ backgroundColor: c }}
                      aria-label={`Use colour ${c}`}
                      title={c}
                    />
                  ))}
                  <input
                    id="new-status-color"
                    type="color"
                    value={newStatus.color}
                    onChange={(e) =>
                      setNewStatus({ ...newStatus, color: e.target.value })
                    }
                    className="h-8 w-9 cursor-pointer rounded-md border border-input bg-card p-0.5"
                    title="Custom colour"
                  />
                </div>
              </div>
              <Button
                type="submit"
                variant="brand"
                size="sm"
                className="h-9 text-xs"
                disabled={busy === "new" || !newStatus.label.trim()}
              >
                {busy === "new" ? (
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}{" "}
                Add status
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}