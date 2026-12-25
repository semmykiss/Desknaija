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
import { api } from "@/lib/api-client";
import {
  STATUS_STAGE_LABELS,
  type TicketStatusStage,
} from "@/lib/ticket-statuses";
import { Check, Loader2, Plus, Star, Trash2 } from "lucide-react";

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
      setFlash({ ok: true, message: `Status"${res.status.label}" created.` });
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
      setEdits((prev) => {
        const next = { ...prev };
        delete next[s.id];
        return next;
      });
      setFlash({ ok: true, message: `Status"${res.status.label}" saved.` });
      router.refresh();
    } catch (err: any) {
      setFlash({ ok: false, message: err?.message ?? "Could not save status" });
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
    if (!window.confirm(`Delete status"${s.label}"?`)) return;
    setBusy(s.id);
    setFlash(null);
    try {
      await api(`/api/manage/ticket-statuses/${s.id}`, { method: "DELETE" });
      setRows((prev) => prev.filter((r) => r.id !== s.id));
      setFlash({ ok: true, message: `Status"${s.label}" deleted.` });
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

  return (
    <Card id="statuses">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Editable ticket statuses
        </CardTitle>
        <CardDescription>
          Rename, recolour, reorder and add statuses. Each status maps to one of
          the four workflow stages that drive queues, SLA clocks, reopen rules
          and automation.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {flash && (
          <div
            role="status"
            className={
              flash.ok
                ? "rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success"
                : "rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            }
          >
            {flash.message}
          </div>
        )}
        <div className="space-y-2">
          {rows.map((s) => {
            const draft = editOf(s);
            const dirty =
              draft.label !== s.label ||
              draft.stage !== s.stage ||
              draft.color !== s.color;
            return (
              <div
                key={s.id}
                className="flex flex-wrap items-end gap-2 rounded-xl border border-border/70 bg-card p-3"
              >
                <div className="min-w-[9rem] flex-1">
                  <Label
                    htmlFor={`st-label-${s.id}`}
                    className="text-[11px] text-muted-foreground"
                  >
                    Label
                  </Label>
                  <Input
                    id={`st-label-${s.id}`}
                    value={draft.label}
                    disabled={!canManage}
                    onChange={(e) =>
                      setEdit(s.id, { label: e.target.value }, s)
                    }
                    className="mt-1 h-9"
                    maxLength={80}
                  />
                </div>
                <div className="min-w-[10rem] flex-1">
                  <Label
                    htmlFor={`st-stage-${s.id}`}
                    className="text-[11px] text-muted-foreground"
                  >
                    Stage
                  </Label>
                  <Select
                    id={`st-stage-${s.id}`}
                    value={draft.stage}
                    disabled={!canManage}
                    onChange={(e) =>
                      setEdit(s.id, { stage: e.target.value }, s)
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
                  <Label
                    htmlFor={`st-color-${s.id}`}
                    className="text-[11px] text-muted-foreground"
                  >
                    Colour
                  </Label>
                  <div className="mt-1 flex items-center gap-1.5">
                    <input
                      id={`st-color-${s.id}`}
                      type="color"
                      value={draft.color}
                      disabled={!canManage}
                      onChange={(e) =>
                        setEdit(s.id, { color: e.target.value }, s)
                      }
                      className="h-9 w-10 cursor-pointer rounded-lg border border-input bg-card p-1"
                    />
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {s.key}
                    </span>
                  </div>
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  {s.isDefault ? (
                    <Badge variant="info" className="gap-1">
                      <Star className="h-3 w-3" /> Default
                    </Badge>
                  ) : canManage ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      disabled={busy === s.id}
                      onClick={() =>
                        void patchQuick(
                          s,
                          { isDefault: true },
                          `Default status set to"${s.label}".`,
                        )
                      }
                    >
                      <Star className="h-3 w-3" /> Make default
                    </Button>
                  ) : null}
                  {s.isActive ? (
                    <Badge variant="success">Active</Badge>
                  ) : (
                    <Badge variant="secondary">Inactive</Badge>
                  )}
                  {canManage && (
                    <>
                      {dirty && (
                        <Button
                          type="button"
                          size="sm"
                          className="h-8 text-xs"
                          disabled={busy === s.id}
                          onClick={() => void save(s)}
                        >
                          {busy === s.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Check className="h-3 w-3" />
                          )}{" "}
                          Save
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 text-xs"
                        disabled={busy === s.id}
                        onClick={() =>
                          void patchQuick(
                            s,
                            { isActive: !s.isActive },
                            `Status"${s.label}" ${s.isActive ? "deactivated" : "activated"}.`,
                          )
                        }
                      >
                        {s.isActive ? "Deactivate" : "Activate"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        disabled={busy === s.id}
                        onClick={() => void remove(s)}
                        aria-label={`Delete ${s.label}`}
                        title="Delete status"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {canManage && (
          <form
            onSubmit={create}
            className="flex flex-wrap items-end gap-2 rounded-xl border border-dashed border-border/80 bg-muted/20 p-3"
          >
            <div className="min-w-[9rem] flex-1">
              <Label
                htmlFor="new-status-label"
                className="text-[11px] text-muted-foreground"
              >
                New status label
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
            <div className="w-32">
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
                className="mt-1 h-9"
              />
            </div>
            <div className="w-52">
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
              <Label
                htmlFor="new-status-color"
                className="text-[11px] text-muted-foreground"
              >
                Colour
              </Label>
              <input
                id="new-status-color"
                type="color"
                value={newStatus.color}
                onChange={(e) =>
                  setNewStatus({ ...newStatus, color: e.target.value })
                }
                className="mt-1 block h-9 w-10 cursor-pointer rounded-lg border border-input bg-card p-1"
              />
            </div>
            <Button
              type="submit"
              variant="brand"
              size="sm"
              className="h-9 text-xs"
              disabled={busy === "new" || !newStatus.label.trim()}
            >
              {busy === "new" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}{" "}
              Add status
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
