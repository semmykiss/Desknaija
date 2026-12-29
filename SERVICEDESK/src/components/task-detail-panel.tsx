"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn, formatRelative, ticketNumber } from "@/lib/utils";
import {
  ArrowClockwise,
  Buildings,
  ChatCircleText,
  CheckCircle,
  Circle,
  CircleNotch,
  Link as LinkIcon,
  PaperPlaneTilt,
  Pencil,
  Plus,
  Trash,
  User,
  Users,
  X,
} from "@phosphor-icons/react/ssr";
import {
  formatTaskDate,
  TASK_CASE_TYPE_LABELS,
  TASK_PRIORITY_BADGE,
  TASK_PRIORITY_LABELS,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_BADGE,
  TASK_STATUS_LABELS,
  TASK_STATUS_OPTIONS,
  toDateInputValue,
  taskInitials,
  type TaskCommentView,
  type TaskOptions,
  type TaskView,
} from "@/components/task-types";

export type ChecklistPayloadItem = {
  id?: string;
  text: string;
  done: boolean;
};

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label
        htmlFor={htmlFor}
        className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
      >
        {label}
      </label>
      {children}
    </div>
  );
}

export function TaskDetailPanel({
  task,
  comments,
  loading,
  options,
  canManage,
  canComment,
  busy,
  error,
  onEdit,
  onDelete,
  onQuickChange,
  onChecklistChange,
  onAddComment,
}: {
  task: TaskView;
  comments: TaskCommentView[];
  loading: boolean;
  options: TaskOptions;
  canManage: boolean;
  canComment: boolean;
  busy: string;
  error?: string;
  onEdit: () => void;
  onDelete: () => void;
  onQuickChange: (
    patch: Record<string, unknown>,
    busyKey: string,
  ) => Promise<boolean>;
  onChecklistChange: (
    checklist: ChecklistPayloadItem[],
    busyKey: string,
  ) => Promise<boolean>;
  onAddComment: (body: string) => Promise<boolean>;
}) {
  const [newItem, setNewItem] = useState("");
  const [comment, setComment] = useState("");
  const [dueValue, setDueValue] = useState(toDateInputValue(task.dueAt));

  // Reset composers and due input when switching tasks or after a refresh.
  useEffect(() => {
    setNewItem("");
    setComment("");
  }, [task.id]);
  useEffect(() => {
    setDueValue(toDateInputValue(task.dueAt));
  }, [task.id, task.dueAt]);

  const checklist = task.checklist ?? [];
  const doneCount = checklist.filter((i) => i.done).length;
  const progress = checklist.length
    ? Math.round((doneCount / checklist.length) * 100)
    : 0;
  const isClosed = task.status === "done" || task.status === "cancelled";
  const controlsDisabled = !canManage || !!busy;

  const sortedComments = useMemo(
    () =>
      [...comments].sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      ),
    [comments],
  );

  const visibleGroups = useMemo(() => {
    const filtered = options.groups.filter(
      (g) => !task.departmentId || g.departmentId === task.departmentId,
    );
    if (
      task.groupId &&
      !filtered.some((g) => g.id === task.groupId) &&
      !options.groups.some((g) => g.id === task.groupId)
    ) {
      filtered.push({
        id: task.groupId,
        name: task.groupName ?? "Current group",
        departmentId: task.departmentId,
      });
    } else if (
      task.groupId &&
      !filtered.some((g) => g.id === task.groupId)
    ) {
      const current = options.groups.find((g) => g.id === task.groupId);
      if (current) filtered.push(current);
    }
    return filtered;
  }, [options.groups, task.departmentId, task.groupId, task.groupName]);

  async function submitNewItem(e: React.FormEvent) {
    e.preventDefault();
    const text = newItem.trim();
    if (!text || busy) return;
    const ok = await onChecklistChange(
      [
        ...checklist.map((i) => ({ id: i.id, text: i.text, done: i.done })),
        { text, done: false },
      ],
      "checklist-add",
    );
    if (ok) setNewItem("");
  }

  async function toggleItem(id: string) {
    if (busy) return;
    await onChecklistChange(
      checklist.map((i) =>
        i.id === id ? { id: i.id, text: i.text, done: !i.done } : i,
      ),
      `checklist-${id}`,
    );
  }

  async function removeItem(id: string) {
    if (busy) return;
    await onChecklistChange(
      checklist
        .filter((i) => i.id !== id)
        .map((i) => ({ id: i.id, text: i.text, done: i.done })),
      `checklist-${id}`,
    );
  }

  async function submitComment(e: React.FormEvent) {
    e.preventDefault();
    const body = comment.trim();
    if (!body || busy === "comment") return;
    const ok = await onAddComment(body);
    if (ok) setComment("");
  }

  async function commitDue(value: string) {
    setDueValue(value);
    const ok = await onQuickChange(
      {
        dueAt: value ? new Date(`${value}T23:59:00`).toISOString() : null,
      },
      "due",
    );
    if (!ok) setDueValue(toDateInputValue(task.dueAt));
  }

  function handleDepartmentChange(value: string) {
    const currentGroup = task.groupId
      ? options.groups.find((g) => g.id === task.groupId)
      : null;
    const patch: Record<string, unknown> = { departmentId: value || null };
    if (
      currentGroup &&
      (!value ||
        (currentGroup.departmentId && currentGroup.departmentId !== value))
    ) {
      patch.groupId = null;
    }
    void onQuickChange(patch, "department");
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="pr-8">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            className={cn(
              "border-0",
              TASK_STATUS_BADGE[task.status] ?? "bg-muted",
            )}
          >
            {TASK_STATUS_LABELS[task.status] ?? task.status}
          </Badge>
          <Badge
            className={cn(
              "border-0",
              TASK_PRIORITY_BADGE[task.priority] ?? "bg-muted",
            )}
          >
            {TASK_PRIORITY_LABELS[task.priority] ?? task.priority} priority
          </Badge>
          <Badge variant="outline">
            {TASK_CASE_TYPE_LABELS[task.caseType] ?? task.caseType}
          </Badge>
          {task.overdue && (
            <Badge className="border-0 bg-status-breached-soft text-status-breached">
              Overdue
            </Badge>
          )}
        </div>
        <h2 className="mt-2 break-words font-display text-[1.45rem] font-normal leading-snug tracking-[-0.01em] text-foreground">
          {task.title}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Created by {task.createdByName ?? "Former member"}
          <span suppressHydrationWarning>
            {" "}
            · {formatRelative(task.createdAt)}
          </span>
          {task.completedAt && (
            <>
              {" "}
              · Completed by {task.completedByName ?? "Former member"}
              <span suppressHydrationWarning>
                {" "}
                · {formatRelative(task.completedAt)}
              </span>
            </>
          )}
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          {!isClosed ? (
            <Button
              size="sm"
              variant="brand"
              disabled={!!busy}
              onClick={() => void onQuickChange({ status: "done" }, "status")}
            >
              {busy === "status" ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle className="h-3.5 w-3.5" />
              )}
              Mark complete
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={!!busy}
              onClick={() => void onQuickChange({ status: "open" }, "status")}
            >
              {busy === "status" ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowClockwise className="h-3.5 w-3.5" />
              )}
              Reopen task
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={!!busy}
            onClick={onEdit}
          >
            <Pencil className="h-3.5 w-3.5" /> Edit details
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={!!busy}
            onClick={onDelete}
          >
            {busy === "delete" ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash className="h-3.5 w-3.5" />
            )}
            Delete
          </Button>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        {/* Main column */}
        <div className="order-2 min-w-0 space-y-5 lg:order-1">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Description
            </p>
            {task.description ? (
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                {task.description}
              </p>
            ) : (
              <p className="mt-1.5 text-xs italic text-muted-foreground">
                No description yet. Use Edit details to add context.
              </p>
            )}
          </div>

          {/* Checklist */}
          <div className="rounded-xl border border-border/70 bg-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Checklist
              </p>
              {checklist.length > 0 && (
                <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                  {doneCount}/{checklist.length} done
                </span>
              )}
            </div>
            {checklist.length > 0 && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    task.status === "done"
                      ? "bg-status-resolved"
                      : "bg-primary",
                  )}
                  style={{ width: `${progress}%` }}
                />
              </div>
            )}
            <ul className="mt-3 space-y-1.5">
              {checklist.map((item) => (
                <li
                  key={item.id}
                  className={cn(
                    "flex items-start gap-2 rounded-lg border border-border/60 px-2.5 py-2",
                    item.done ? "bg-muted/30" : "bg-card",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void toggleItem(item.id)}
                    disabled={controlsDisabled}
                    aria-label={
                      item.done
                        ? `Mark "${item.text}" as not done`
                        : `Mark "${item.text}" as done`
                    }
                    aria-pressed={item.done}
                    className="mt-0.5 shrink-0 rounded-full text-muted-foreground transition-colors hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {busy === `checklist-${item.id}` ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : item.done ? (
                      <CheckCircle className="h-3.5 w-3.5 text-status-resolved" />
                    ) : (
                      <Circle className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <span
                    className={cn(
                      "min-w-0 flex-1 break-words text-xs leading-relaxed",
                      item.done
                        ? "text-muted-foreground line-through"
                        : "text-foreground",
                    )}
                  >
                    {item.text}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => void removeItem(item.id)}
                      disabled={!!busy}
                      aria-label={`Remove checklist item "${item.text}"`}
                      className="shrink-0 rounded p-0.5 text-muted-foreground/70 transition-colors hover:text-destructive disabled:opacity-50"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </li>
              ))}
              {checklist.length === 0 && (
                <li className="text-xs text-muted-foreground">
                  No checklist items yet.
                </li>
              )}
            </ul>
            {canManage && (
              <form onSubmit={submitNewItem} className="mt-2.5 flex gap-2">
                <Input
                  value={newItem}
                  onChange={(e) => setNewItem(e.target.value)}
                  placeholder="Add a checklist item"
                  maxLength={300}
                  className="h-8 text-xs"
                  aria-label="New checklist item"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={!newItem.trim() || !!busy}
                >
                  {busy === "checklist-add" ? (
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  Add
                </Button>
              </form>
            )}
          </div>

          {/* Activity & comments */}
          <div>
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <ChatCircleText className="h-3.5 w-3.5" /> Activity &amp;
                comments
              </p>
              {loading && (
                <CircleNotch className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              )}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Comments are visible to everyone who has access to this task:
              the assignee, creator, department and team.
            </p>

            <div className="mt-2.5 space-y-2">
              {sortedComments.length === 0 && !loading && (
                <p className="text-xs text-muted-foreground">
                  No activity yet. Comments and changes will appear here.
                </p>
              )}
              {sortedComments.map((c) =>
                c.isSystem ? (
                  <div
                    key={c.id}
                    className="flex items-start gap-2 px-1 text-[11px] leading-relaxed text-muted-foreground"
                  >
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-border" />
                    <span className="min-w-0">
                      <span className="font-medium text-foreground/80">
                        {c.authorName ?? "System"}
                      </span>{" "}
                      {c.body}
                      <span
                        suppressHydrationWarning
                        className="ml-1.5 text-muted-foreground/70"
                      >
                        · {formatRelative(c.createdAt)}
                      </span>
                    </span>
                  </div>
                ) : (
                  <div
                    key={c.id}
                    className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-card px-3 py-2.5"
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[9px] font-bold text-primary">
                      {taskInitials(c.authorName)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-xs font-semibold text-foreground">
                          {c.authorName ?? "Team member"}
                        </span>
                        <span
                          suppressHydrationWarning
                          className="text-[10px] text-muted-foreground"
                        >
                          {formatRelative(c.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90">
                        {c.body}
                      </p>
                    </div>
                  </div>
                ),
              )}
            </div>

            {canComment ? (
              <form onSubmit={submitComment} className="mt-3 space-y-2">
                <Textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void submitComment(e);
                    }
                  }}
                  placeholder="Add a comment or progress update for everyone on this task…"
                  rows={2}
                  maxLength={4000}
                  aria-label="Task comment"
                  className="min-h-[70px] text-sm"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-muted-foreground">
                    Ctrl/⌘ + Enter to post
                  </span>
                  <Button
                    type="submit"
                    size="sm"
                    variant="brand"
                    disabled={!comment.trim() || busy === "comment"}
                  >
                    {busy === "comment" ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <PaperPlaneTilt className="h-3.5 w-3.5" />
                    )}
                    Comment
                  </Button>
                </div>
              </form>
            ) : (
              <p className="mt-3 rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                You can view this task. Commenting and editing need task
                permissions.
              </p>
            )}
          </div>
        </div>

        {/* Sidebar fields */}
        <aside className="order-1 space-y-4 lg:order-2">
          <div className="space-y-3 rounded-xl border border-border/70 bg-background/60 p-3.5">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Task details
            </p>
            <Field label="Status" htmlFor="detail-status">
              <Select
                id="detail-status"
                value={task.status}
                disabled={controlsDisabled}
                onChange={(e) =>
                  void onQuickChange({ status: e.target.value }, "status")
                }
                className="h-9 text-xs"
              >
                {TASK_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Priority" htmlFor="detail-priority">
              <Select
                id="detail-priority"
                value={task.priority}
                disabled={controlsDisabled}
                onChange={(e) =>
                  void onQuickChange({ priority: e.target.value }, "priority")
                }
                className="h-9 text-xs"
              >
                {TASK_PRIORITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Assignee" htmlFor="detail-assignee">
              <Select
                id="detail-assignee"
                value={task.assigneeId ?? ""}
                disabled={controlsDisabled}
                onChange={(e) =>
                  void onQuickChange(
                    { assigneeId: e.target.value || null },
                    "assignee",
                  )
                }
                className="h-9 text-xs"
              >
                <option value="">Unassigned</option>
                {options.assignees.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
                {task.assigneeId &&
                  !options.assignees.some((a) => a.id === task.assigneeId) && (
                    <option value={task.assigneeId}>
                      {task.assigneeName ?? "Assigned agent"}
                    </option>
                  )}
              </Select>
            </Field>
            <Field label="Due date" htmlFor="detail-due">
              <Input
                id="detail-due"
                type="date"
                value={dueValue}
                disabled={controlsDisabled}
                onChange={(e) => void commitDue(e.target.value)}
                className={cn(
                  "h-9 text-xs",
                  task.overdue && "border-destructive/60 text-destructive",
                )}
              />
              {task.dueAt && (
                <p className="text-[10.5px] text-muted-foreground">
                  {formatTaskDate(task.dueAt)}
                  {task.overdue ? " · overdue" : ""}
                </p>
              )}
            </Field>
            <Field label="Department" htmlFor="detail-department">
              <Select
                id="detail-department"
                value={task.departmentId ?? ""}
                disabled={controlsDisabled}
                onChange={(e) => handleDepartmentChange(e.target.value)}
                className="h-9 text-xs"
              >
                <option value="">No department</option>
                {options.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
                {task.departmentId &&
                  !options.departments.some((d) => d.id === task.departmentId) && (
                    <option value={task.departmentId}>
                      {task.departmentName ?? "Current department"}
                    </option>
                  )}
              </Select>
            </Field>
            <Field label="Team / group" htmlFor="detail-group">
              <Select
                id="detail-group"
                value={task.groupId ?? ""}
                disabled={controlsDisabled}
                onChange={(e) =>
                  void onQuickChange(
                    { groupId: e.target.value || null },
                    "group",
                  )
                }
                className="h-9 text-xs"
              >
                <option value="">No group</option>
                {visibleGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {(task.ticketId || task.customerId || task.companyId) && (
            <div className="rounded-xl border border-border/70 bg-background/60 p-3.5">
              <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                <LinkIcon className="h-3 w-3" /> Linked case
              </p>
              <div className="mt-2 space-y-1.5">
                {task.ticketId && (
                  <Link
                    href={`/dashboard/tickets/${task.ticketId}`}
                    className="flex max-w-full items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 py-1.5 text-xs font-medium text-primary transition-colors hover:border-primary/40"
                  >
                    <span className="shrink-0 font-mono tabular-nums">
                      {task.ticketNumber !== null
                        ? ticketNumber(task.ticketNumber)
                        : "Ticket"}
                    </span>
                    {task.ticketSubject && (
                      <span className="truncate text-muted-foreground">
                        {task.ticketSubject}
                      </span>
                    )}
                  </Link>
                )}
                {task.customerId && (
                  <p className="flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 py-1.5 text-xs text-foreground">
                    <User className="h-3 w-3 shrink-0 text-muted-foreground" />
                    <span className="truncate">
                      {task.customerName ?? "Customer"}
                    </span>
                  </p>
                )}
                {task.companyId && (
                  <p className="flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 py-1.5 text-xs text-foreground">
                    <Buildings className="h-3 w-3 shrink-0 text-muted-foreground" />
                    <span className="truncate">
                      {task.companyName ?? "Company"}
                    </span>
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-border/70 bg-background/60 p-3.5 text-xs text-muted-foreground">
            <p className="flex items-center gap-1.5">
              <Users className="h-3 w-3 shrink-0" />
              {task.assigneeName
                ? `Assigned to ${task.assigneeName}`
                : "Not assigned to an agent"}
            </p>
            {task.departmentName && (
              <p className="mt-1.5 flex items-center gap-1.5">
                <Buildings className="h-3 w-3 shrink-0" />{" "}
                {task.departmentName}
              </p>
            )}
            {task.groupName && (
              <p className="mt-1.5 flex items-center gap-1.5">
                <Users className="h-3 w-3 shrink-0" /> {task.groupName}
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
