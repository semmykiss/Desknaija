"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  CheckCircle,
  Circle,
  CircleNotch,
  Plus,
  Trash,
  CalendarDots,
  User,
} from "@phosphor-icons/react/ssr";

export type TaskItem = {
  id: string;
  title: string;
  notes: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  dueAt: string | Date | null;
  done: boolean;
  doneAt?: string | Date | null;
  doneByName?: string | null;
  createdByName?: string | null;
};

function dateLabel(d: string | Date | null): string | null {
  if (!d) return null;
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function isOverdue(task: TaskItem): boolean {
  if (!task.dueAt || task.done) return false;
  const t = new Date(task.dueAt).getTime();
  return Number.isFinite(t) && t < Date.now();
}

export function TicketTasks({
  ticketId,
  initialTasks,
  agents,
  canManage,
  currentUserId,
}: {
  ticketId: string;
  initialTasks: TaskItem[];
  agents: { id: string; name: string }[];
  canManage: boolean;
  currentUserId: string;
}) {
  const [tasks, setTasks] = useState<TaskItem[]>(initialTasks);
  const [title, setTitle] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const doneCount = useMemo(() => tasks.filter((t) => t.done).length, [tasks]);
  const progress = tasks.length
    ? Math.round((doneCount / tasks.length) * 100)
    : 0;

  async function addTask(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy("new");
    setError("");
    try {
      const res = await api<{ task: TaskItem }>(
        `/api/tickets/${ticketId}/tasks`,
        {
          method: "POST",
          body: {
            title: title.trim(),
            assigneeId: assigneeId || null,
            dueAt: dueAt ? new Date(`${dueAt}T17:00:00`).toISOString() : null,
          },
        },
      );
      setTasks((prev) => [...prev, res.task]);
      setTitle("");
      setAssigneeId("");
      setDueAt("");
    } catch (e: any) {
      setError(e?.message ?? "Could not add task");
    } finally {
      setBusy("");
    }
  }

  async function toggle(task: TaskItem) {
    if (!canManage || busy) return;
    setBusy(task.id);
    setError("");
    try {
      const res = await api<{ task: TaskItem }>(
        `/api/tickets/${ticketId}/tasks/${task.id}`,
        {
          method: "PATCH",
          body: { done: !task.done },
        },
      );
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, ...res.task } : t)),
      );
    } catch (e: any) {
      setError(e?.message ?? "Could not update task");
    } finally {
      setBusy("");
    }
  }

  async function remove(task: TaskItem) {
    if (!canManage || busy) return;
    setBusy(`del:${task.id}`);
    setError("");
    try {
      await api(`/api/tickets/${ticketId}/tasks/${task.id}`, {
        method: "DELETE",
      });
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
    } catch (e: any) {
      setError(e?.message ?? "Could not delete task");
    } finally {
      setBusy("");
    }
  }

  return (
    <section
      className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs sm:p-5"
      aria-label="Ticket tasks"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Support workflow
          </p>
          <h2 className="mt-1 font-display text-lg font-normal leading-snug text-foreground">
            Tasks &amp; checklist
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Break this ticket into steps.{" "}
            {tasks.length
              ? `${doneCount} of ${tasks.length} complete.`
              : "No steps yet."}
          </p>
        </div>
        {tasks.length > 0 && (
          <Badge
            variant={doneCount === tasks.length ? "success" : "secondary"}
            className="tabular-nums"
          >
            {progress}%
          </Badge>
        )}
      </div>

      {tasks.length > 0 && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full transition-all", "bg-primary")}
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      {error && (
        <p
          className="mt-3 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}

      <ul className="mt-4 space-y-2">
        {tasks.map((task) => {
          const overdue = isOverdue(task);
          const due = dateLabel(task.dueAt);
          const mine = task.assigneeId === currentUserId;
          return (
            <li
              key={task.id}
              className={cn(
                "flex items-start gap-3 rounded-xl border border-border/60 px-3 py-2.5 transition-colors",
                task.done ? "bg-muted/30" : "bg-card hover:border-border",
              )}
            >
              <button
                type="button"
                onClick={() => void toggle(task)}
                disabled={!canManage || busy === task.id}
                aria-label={
                  task.done
                    ? `Mark"${task.title}" as not done`
                    : `Mark"${task.title}" as done`
                }
                aria-pressed={task.done}
                className="mt-0.5 shrink-0 rounded-full text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy === task.id ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : task.done ? (
                  <CheckCircle className="h-4 w-4 text-success" />
                ) : (
                  <Circle className="h-4 w-4" />
                )}
              </button>
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    "break-words text-[13px] font-medium leading-snug",
                    task.done && "text-muted-foreground line-through",
                  )}
                >
                  {task.title}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  {task.assigneeName && (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1",
                        mine && "text-primary",
                      )}
                    >
                      <User className="h-3 w-3" /> {task.assigneeName}
                      {mine ? " (you)" : ""}
                    </span>
                  )}
                  {due && (
                    <span
                      suppressHydrationWarning
                      className={cn(
                        "inline-flex items-center gap-1",
                        overdue && "font-medium text-destructive",
                      )}
                    >
                      <CalendarDots className="h-3 w-3" />{" "}
                      {overdue ? `Overdue - ${due}` : due}
                    </span>
                  )}
                  {task.done && task.doneByName && (
                    <span>Completed by {task.doneByName}</span>
                  )}
                </div>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => void remove(task)}
                  disabled={busy === `del:${task.id}`}
                  aria-label={`Delete task"${task.title}"`}
                  className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50"
                >
                  {busy === `del:${task.id}` ? (
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {tasks.length === 0 && (
        <p className="mt-3 rounded-lg bg-muted/30 px-3 py-2.5 text-center text-xs text-muted-foreground">
          {canManage
            ? "Add the first task to build a checklist for this ticket."
            : "No tasks have been added to this ticket."}
        </p>
      )}

      {canManage && (
        <form
          onSubmit={addTask}
          className="mt-4 space-y-2 border-t border-border/60 pt-4"
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Add a task, e.g. Confirm billing details"
              aria-label="New task title"
              maxLength={300}
              className="flex-1"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={!title.trim() || busy === "new"}
              className="shrink-0"
            >
              {busy === "new" ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Add task
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              aria-label="Task assignee"
            >
              <option value="">Unassigned</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.id === currentUserId ? " (you)" : ""}
                </option>
              ))}
            </Select>
            <Input
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              aria-label="Task due date"
            />
          </div>
        </form>
      )}
    </section>
  );
}
