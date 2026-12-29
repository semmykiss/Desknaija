"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { cn, formatDateTime, formatDuration } from "@/lib/utils";
import {
  Clock,
  CircleNotch,
  Play,
  Square,
  Trash,
  Plus,
  Timer,
} from "@phosphor-icons/react/ssr";

export type TimeEntryItem = {
  id: string;
  userId: string | null;
  userName: string | null;
  startedAt: string | Date;
  endedAt: string | Date | null;
  minutes: number;
  billable: boolean;
  note: string | null;
};

export type TimeSummary = {
  totalMinutes: number;
  billableMinutes: number;
  running: boolean;
  entryCount: number;
};

export type TicketTimeData = { entries: TimeEntryItem[]; summary: TimeSummary };

function elapsedSince(startedAt: string | Date): string {
  const s = new Date(startedAt).getTime();
  if (!Number.isFinite(s)) return "0m";
  return formatDuration(Math.max(0, Math.round((Date.now() - s) / 60000)));
}

export function TicketTimeTracker({
  ticketId,
  initial,
  canManage,
  currentUserId,
}: {
  ticketId: string;
  initial: TicketTimeData;
  canManage: boolean;
  currentUserId: string;
}) {
  const [data, setData] = useState<TicketTimeData>(initial);
  const [minutes, setMinutes] = useState("");
  const [note, setNote] = useState("");
  const [billable, setBillable] = useState("true");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const running = useMemo(
    () => data.entries.find((e) => !e.endedAt) ?? null,
    [data.entries],
  );
  const runningMine = running?.userId === currentUserId;

  function fail(e: unknown, fallback: string) {
    setError((e as { message?: string })?.message ?? fallback);
  }

  async function startTimer() {
    if (busy) return;
    setBusy("start");
    setError("");
    try {
      const next = await api<TicketTimeData>(`/api/tickets/${ticketId}/time`, {
        method: "POST",
        body: { action: "start", billable: billable === "true" },
      });
      setData(next);
    } catch (e) {
      fail(e, "Could not start timer");
    } finally {
      setBusy("");
    }
  }

  async function stopTimer(entryId: string) {
    if (busy) return;
    setBusy(`stop:${entryId}`);
    setError("");
    try {
      const next = await api<TicketTimeData>(
        `/api/tickets/${ticketId}/time/${entryId}`,
        {
          method: "PATCH",
          body: { action: "stop" },
        },
      );
      setData(next);
    } catch (e) {
      fail(e, "Could not stop timer");
    } finally {
      setBusy("");
    }
  }

  async function logManual(e: React.FormEvent) {
    e.preventDefault();
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins < 1 || busy) {
      setError("Enter the number of minutes (at least 1).");
      return;
    }
    setBusy("manual");
    setError("");
    try {
      const next = await api<TicketTimeData>(`/api/tickets/${ticketId}/time`, {
        method: "POST",
        body: {
          action: "manual",
          minutes: mins,
          note: note.trim() || null,
          billable: billable === "true",
        },
      });
      setData(next);
      setMinutes("");
      setNote("");
    } catch (e) {
      fail(e, "Could not log time");
    } finally {
      setBusy("");
    }
  }

  async function remove(entryId: string) {
    if (busy) return;
    setBusy(`del:${entryId}`);
    setError("");
    try {
      const next = await api<TicketTimeData>(
        `/api/tickets/${ticketId}/time/${entryId}`,
        { method: "DELETE" },
      );
      setData(next);
    } catch (e) {
      fail(e, "Could not delete time entry");
    } finally {
      setBusy("");
    }
  }

  const sorted = useMemo(() => {
    return [...data.entries].sort(
      (a, b) =>
        new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
    );
  }, [data.entries]);

  return (
    <section
      className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs sm:p-5"
      aria-label="Time tracking"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Support workflow
          </p>
          <h2 className="mt-1 flex items-center gap-2 font-display text-lg font-normal leading-snug text-foreground">
            <Timer className="h-4 w-4 text-primary" /> Time tracking
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Track billable and non-billable effort spent on this ticket.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="tabular-nums">
            Total {formatDuration(data.summary.totalMinutes)}
          </Badge>
          <Badge variant="info" className="tabular-nums">
            Billable {formatDuration(data.summary.billableMinutes)}
          </Badge>
        </div>
      </div>

      {error && (
        <p
          className="mt-3 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}

      {running && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-warning opacity-70" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-warning" />
            </span>
            <span suppressHydrationWarning className="font-medium">
              {running.userName ?? "Agent"}
              {runningMine ? " (you)" : ""} - timer running since{" "}
              {formatDateTime(running.startedAt)}
            </span>
            <span
              suppressHydrationWarning
              className="tabular-nums text-muted-foreground"
            >
              ({elapsedSince(running.startedAt)})
            </span>
          </div>
          {canManage && runningMine && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void stopTimer(running.id)}
              disabled={busy === `stop:${running.id}`}
            >
              {busy === `stop:${running.id}` ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Square className="h-3.5 w-3.5" />
              )}
              Stop timer
            </Button>
          )}
        </div>
      )}

      {canManage && !running && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="brand"
            onClick={() => void startTimer()}
            disabled={busy === "start"}
          >
            {busy === "start" ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            Start timer
          </Button>
          <span className="text-[11px] text-muted-foreground">
            or log time manually below
          </span>
        </div>
      )}

      {canManage && (
        <form
          onSubmit={logManual}
          className="mt-4 grid gap-2 rounded-xl border border-border/60 bg-muted/20 p-3 sm:grid-cols-[110px_1fr_120px_auto]"
        >
          <Input
            type="number"
            min={1}
            max={1440}
            step={1}
            inputMode="numeric"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            placeholder="Minutes"
            aria-label="Minutes spent"
          />
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What did you work on?"
            aria-label="Time entry note"
            maxLength={500}
          />
          <Select
            value={billable}
            onChange={(e) => setBillable(e.target.value)}
            aria-label="Billable status"
          >
            <option value="true">Billable</option>
            <option value="false">Non-billable</option>
          </Select>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={!minutes || busy === "manual"}
          >
            {busy === "manual" ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Log time
          </Button>
        </form>
      )}

      <ul className="mt-4 divide-y divide-border/60">
        {sorted.map((entry) => {
          const isRunning = !entry.endedAt;
          const mine = entry.userId === currentUserId;
          return (
            <li
              key={entry.id}
              className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0"
            >
              <span
                className={cn(
                  "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
                  isRunning
                    ? "bg-warning/15 text-warning"
                    : "bg-muted text-muted-foreground",
                )}
              >
                <Clock className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium">
                  <span className="tabular-nums">
                    {isRunning ? "Running" : formatDuration(entry.minutes)}
                  </span>
                  <span
                    suppressHydrationWarning
                    className="text-[11px] font-normal text-muted-foreground"
                  >
                    {entry.userName ?? "Agent"}
                    {mine ? " (you)" : ""} - {formatDateTime(entry.startedAt)}
                  </span>
                  {!isRunning && (
                    <Badge
                      variant={entry.billable ? "info" : "secondary"}
                      size="sm"
                    >
                      {entry.billable ? "Billable" : "Non-billable"}
                    </Badge>
                  )}
                </p>
                {entry.note && (
                  <p className="mt-0.5 break-words text-xs text-muted-foreground">
                    {entry.note}
                  </p>
                )}
              </div>
              {canManage && (
                <div className="flex shrink-0 items-center gap-1">
                  {isRunning && mine && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2"
                      onClick={() => void stopTimer(entry.id)}
                      disabled={busy === `stop:${entry.id}`}
                    >
                      {busy === `stop:${entry.id}` ? (
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Square className="h-3 w-3" />
                      )}
                      Stop
                    </Button>
                  )}
                  {!isRunning && (
                    <button
                      type="button"
                      onClick={() => void remove(entry.id)}
                      disabled={busy === `del:${entry.id}`}
                      aria-label="Delete time entry"
                      className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50"
                    >
                      {busy === `del:${entry.id}` ? (
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {sorted.length === 0 && (
        <p className="mt-3 rounded-lg bg-muted/30 px-3 py-2.5 text-center text-xs text-muted-foreground">
          {canManage
            ? "No time logged yet. Start a timer or add a manual entry above."
            : "No time has been logged on this ticket."}
        </p>
      )}
    </section>
  );
}
