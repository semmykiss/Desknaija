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
import { api } from "@/lib/api-client";
import { cn, PRIORITY_LABELS } from "@/lib/utils";
import { WEEKDAY_LABELS } from "@/lib/settings";
import {
  Plus,
  Trash,
  CircleNotch,
  FloppyDisk,
  Timer,
  CalendarDots,
  Clock,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";

type Policy = {
  id: string;
  name: string;
  description: string | null;
  firstResponseMinutes: number;
  resolutionMinutes: number;
  targets: Record<string, { fr: number; res: number }>;
  businessHoursOnly: boolean;
  pauseOnPending: boolean;
  isDefault: boolean;
};
type Holiday = { date: string; name: string };
type BusinessHours = { days: number[]; start: string; end: string };

const PRIORITIES = ["urgent", "high", "medium", "low"] as const;

function emptyPolicy(): Omit<Policy, "id"> {
  return {
    name: "",
    description: "",
    firstResponseMinutes: 60,
    resolutionMinutes: 1440,
    targets: {},
    businessHoursOnly: true,
    pauseOnPending: true,
    isDefault: false,
  };
}

function PolicyForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial: Partial<Policy> & { id?: string };
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [p, setP] = useState<Omit<Policy, "id">>(() => ({
    name: initial.name ?? "",
    description: initial.description ?? "",
    firstResponseMinutes: initial.firstResponseMinutes ?? 60,
    resolutionMinutes: initial.resolutionMinutes ?? 1440,
    targets: initial.targets ?? {},
    businessHoursOnly: initial.businessHoursOnly ?? true,
    pauseOnPending: initial.pauseOnPending ?? true,
    isDefault: initial.isDefault ?? false,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function setTarget(priority: string, key: "fr" | "res", value: string) {
    const n = Number(value);
    setP((prev) => {
      const targets = { ...prev.targets };
      const existing = targets[priority] ?? {
        fr: prev.firstResponseMinutes,
        res: prev.resolutionMinutes,
      };
      targets[priority] = {
        ...existing,
        [key]: Number.isFinite(n) && n > 0 ? n : existing[key],
      };
      return { ...prev, targets };
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (initial.id)
        await api(`/api/manage/sla-policies/${initial.id}`, {
          method: "PATCH",
          body: p,
        });
      else await api("/api/manage/sla-policies", { method: "POST", body: p });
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
          <Label>Policy name</Label>
          <Input
            value={p.name}
            onChange={(e) => setP({ ...p, name: e.target.value })}
            placeholder="e.g. Priority support"
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label>Description</Label>
          <Input
            value={p.description ?? ""}
            onChange={(e) => setP({ ...p, description: e.target.value })}
            placeholder="Applied to VIP customers"
          />
        </div>
      </div>

      <div className="rounded-lg border">
        <div className="grid grid-cols-[1fr_7rem_7rem] items-center gap-2 border-b bg-muted/40 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          <span>Priority</span>
          <span>First response</span>
          <span>Resolution</span>
        </div>
        {PRIORITIES.map((pr) => {
          const t = p.targets[pr] ?? {
            fr: p.firstResponseMinutes,
            res: p.resolutionMinutes,
          };
          return (
            <div
              key={pr}
              className="grid grid-cols-[1fr_7rem_7rem] items-center gap-2 border-b px-3 py-2 last:border-b-0"
            >
              <span className="text-sm font-medium">{PRIORITY_LABELS[pr]}</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  value={t.fr}
                  onChange={(e) => setTarget(pr, "fr", e.target.value)}
                  className="h-8 w-16 rounded-md border border-input px-2 text-sm"
                />
                <span className="text-[11px] text-muted-foreground">min</span>
              </div>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  value={t.res}
                  onChange={(e) => setTarget(pr, "res", e.target.value)}
                  className="h-8 w-16 rounded-md border border-input px-2 text-sm"
                />
                <span className="text-[11px] text-muted-foreground">min</span>
              </div>
            </div>
          );
        })}
      </div>
      <p className="-mt-2 text-[11px] text-muted-foreground">
        Tip: 60 min = 1 hour · 480 min = 8 business hours · 1440 min = 24 h ·
        2880 min = 48 h. Business-hours policies count only open hours.
      </p>

      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={p.businessHoursOnly}
            onChange={(e) =>
              setP({ ...p, businessHoursOnly: e.target.checked })
            }
            className="h-4 w-4 accent-primary"
          />{" "}
          Business hours only
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={p.pauseOnPending}
            onChange={(e) => setP({ ...p, pauseOnPending: e.target.checked })}
            className="h-4 w-4 accent-primary"
          />{" "}
          Pause SLA when Pending
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={p.isDefault}
            onChange={(e) => setP({ ...p, isDefault: e.target.checked })}
            className="h-4 w-4 accent-primary"
          />{" "}
          Default policy for new tickets
        </label>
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
          Save policy
        </Button>
      </div>
    </form>
  );
}

export function SlaManager({
  policies,
  businessHours,
  holidays,
}: {
  policies: Policy[];
  businessHours: BusinessHours;
  holidays: Holiday[];
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [hours, setHours] = useState(businessHours);
  const [hol, setHol] = useState(holidays);
  const [newHol, setNewHol] = useState({ date: "", name: "" });
  const [busy, setBusy] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");

  function toggleDay(d: number) {
    setHours((h) => ({
      ...h,
      days: h.days.includes(d)
        ? h.days.filter((x) => x !== d)
        : [...h.days, d].sort(),
    }));
  }

  async function saveHours() {
    setBusy("hours");
    setError("");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: { businessHours: hours },
      });
      setSaved("hours");
      setTimeout(() => setSaved(""), 2000);
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Could not save");
    } finally {
      setBusy("");
    }
  }

  async function saveHolidays(next: Holiday[]) {
    setBusy("holidays");
    setError("");
    try {
      await api("/api/settings", { method: "PATCH", body: { holidays: next } });
      setHol(next);
      router.refresh();
    } catch (e: any) {
      setError(e.message ?? "Could not save");
    } finally {
      setBusy("");
    }
  }

  function addHoliday() {
    if (!newHol.date || !newHol.name.trim()) return;
    const next = [
      ...hol.filter((h) => h.date !== newHol.date),
      { date: newHol.date, name: newHol.name.trim() },
    ].sort((a, b) => a.date.localeCompare(b.date));
    setNewHol({ date: "", name: "" });
    saveHolidays(next);
  }

  async function removePolicy(id: string) {
    if (
      !confirm(
        "Delete this SLA policy? Tickets already created keep their deadlines.",
      )
    )
      return;
    setBusy(id);
    try {
      await api(`/api/manage/sla-policies/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function setDefault(id: string) {
    setBusy(id);
    try {
      await api(`/api/manage/sla-policies/${id}`, {
        method: "PATCH",
        body: { isDefault: true },
      });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="SLA & Business Hours"
        subtitle="Response and resolution targets, plus the hours the SLA clock runs."
        icon={<Timer className="h-5 w-5" />}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        {/* Business hours */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-4 w-4" /> Business hours{" "}
              <span className="ml-auto text-xs font-normal text-muted-foreground">
                WAT (UTC+1)
              </span>
            </CardTitle>
            <CardDescription>
              Used for business-hours SLAs and response-time reports.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAY_LABELS.map((label, d) => (
                <button
                  key={d}
                  onClick={() => toggleDay(d)}
                  className={cn(
                    "h-9 w-11 rounded-md border text-xs font-medium transition",
                    hours.days.includes(d)
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:border-input",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="bh-start">Opens</Label>
                <Input
                  id="bh-start"
                  type="time"
                  value={hours.start}
                  onChange={(e) =>
                    setHours({ ...hours, start: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bh-end">Closes</Label>
                <Input
                  id="bh-end"
                  type="time"
                  value={hours.end}
                  onChange={(e) => setHours({ ...hours, end: e.target.value })}
                />
              </div>
            </div>
            <Button
              onClick={saveHours}
              disabled={busy === "hours"}
              variant="brand"
              className="w-full"
            >
              {busy === "hours" ? (
                <CircleNotch className="h-4 w-4 animate-spin" />
              ) : (
                <FloppyDisk className="h-4 w-4" />
              )}{" "}
              {saved === "hours" ? "Saved" : "Save business hours"}
            </Button>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </CardContent>
        </Card>

        {/* Holidays */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarDots className="h-4 w-4" /> Holidays
            </CardTitle>
            <CardDescription>
              Days the SLA clock is paused (Nigerian public holidays by
              default).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {hol.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No holidays configured.
                </p>
              )}
              {hol.map((h) => (
                <div
                  key={h.date}
                  className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                >
                  <span className="w-24 shrink-0 font-mono text-xs text-muted-foreground">
                    {h.date}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{h.name}</span>
                  <button
                    onClick={() =>
                      saveHolidays(hol.filter((x) => x.date !== h.date))
                    }
                    disabled={busy === "holidays"}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-[8.5rem_1fr_auto] gap-2">
              <Input
                type="date"
                value={newHol.date}
                onChange={(e) => setNewHol({ ...newHol, date: e.target.value })}
                className="h-9 text-xs"
              />
              <Input
                value={newHol.name}
                onChange={(e) => setNewHol({ ...newHol, name: e.target.value })}
                placeholder="Holiday name"
                className="h-9 text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                className="h-9"
                onClick={addHoliday}
                disabled={
                  busy === "holidays" || !newHol.date || !newHol.name.trim()
                }
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* How SLA works */}
        <Card className="bg-muted/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Timer className="h-4 w-4" /> How the SLA clock works
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>
              • The <strong>default policy</strong> is applied to every new
              ticket. Priority-specific targets override the base values.
            </p>
            <p>
              • With <strong>business hours only</strong>, the clock runs only
              during your open hours and skips weekends & holidays.
            </p>
            <p>
              • Moving a ticket to <strong>Pending</strong> pauses the clock;
              reopening shifts the deadlines by the paused time.
            </p>
            <p>
              • A ticket is <strong>At risk</strong> when 75% of its window has
              elapsed, and <strong>Breached</strong> once a deadline passes.
            </p>
            <p>
              • Breaches notify the assignee and followers and are logged on the
              ticket timeline.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Policies */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-lg font-semibold">SLA policies</h3>
          {!creating && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New policy
            </Button>
          )}
        </div>
        <div className="space-y-4">
          {creating && (
            <Card className="border-primary/30">
              <CardHeader>
                <CardTitle className="text-base">New SLA policy</CardTitle>
              </CardHeader>
              <CardContent>
                <PolicyForm
                  initial={emptyPolicy()}
                  onSaved={() => {
                    setCreating(false);
                    router.refresh();
                  }}
                  onCancel={() => setCreating(false)}
                />
              </CardContent>
            </Card>
          )}
          {policies.map((policy) => (
            <Card key={policy.id}>
              <CardContent className="p-5">
                {editingId === policy.id ? (
                  <PolicyForm
                    initial={policy}
                    onSaved={() => {
                      setEditingId(null);
                      router.refresh();
                    }}
                    onCancel={() => setEditingId(null)}
                  />
                ) : (
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold">{policy.name}</p>
                        {policy.isDefault && (
                          <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                            Default
                          </span>
                        )}
                        {policy.businessHoursOnly && (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                            Business hours
                          </span>
                        )}
                        {policy.pauseOnPending && (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                            Pauses on Pending
                          </span>
                        )}
                      </div>
                      {policy.description && (
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          {policy.description}
                        </p>
                      )}
                      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
                        {PRIORITIES.map((pr) => {
                          const t = policy.targets?.[pr] ?? {
                            fr: policy.firstResponseMinutes,
                            res: policy.resolutionMinutes,
                          };
                          return (
                            <div
                              key={pr}
                              className="rounded-md bg-muted/40 px-2 py-1.5"
                            >
                              <p className="font-medium text-foreground/80">
                                {PRIORITY_LABELS[pr]}
                              </p>
                              <p className="text-muted-foreground">
                                FR {t.fr}m · Res {t.res}m
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {!policy.isDefault && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDefault(policy.id)}
                          disabled={busy === policy.id}
                        >
                          Make default
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditingId(policy.id)}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => removePolicy(policy.id)}
                        disabled={busy === policy.id}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
          {policies.length === 0 && !creating && (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No SLA policies yet. Create one to start tracking response
                targets.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
