"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/empty-state";
import { StatCard } from "@/components/stat-card";
import {
  TaskDetailPanel,
  type ChecklistPayloadItem,
} from "@/components/task-detail-panel";
import {
  TaskFormDialog,
  type TaskFormPayload,
} from "@/components/task-form-dialog";
import {
  TASK_CASE_TYPE_LABELS,
  TASK_CASE_TYPE_OPTIONS,
  TASK_PRIORITY_BADGE,
  TASK_PRIORITY_LABELS,
  TASK_PRIORITY_OPTIONS,
  TASK_VIEW_FILTERS,
  formatTaskDate,
  taskInitials,
  type TaskCommentView,
  type TaskOptions,
  type TaskStats,
  type TaskView,
  type TaskViewFilter,
} from "@/components/task-types";
import { api } from "@/lib/api-client";
import { cn, ticketNumber } from "@/lib/utils";
import {
  Buildings,
  CalendarDots,
  ChatCircleText,
  CheckCircle,
  Circle,
  CircleNotch,
  DotsSixVertical,
  Kanban,
  List,
  ListChecks,
  MagnifyingGlass,
  Plus,
  User,
  X,
} from "@phosphor-icons/react/ssr";

export type TaskManagerFilters = {
  status: string;
  priority: string;
  caseType: string;
  assigneeId: string;
  departmentId: string;
  groupId: string;
  due: string;
  ticketId: string;
  customerId: string;
  companyId: string;
  search: string;
};

const DEFAULT_FILTERS: TaskManagerFilters = {
  status: "active",
  priority: "all",
  caseType: "all",
  assigneeId: "all",
  departmentId: "all",
  groupId: "all",
  due: "all",
  ticketId: "",
  customerId: "",
  companyId: "",
  search: "",
};

function filtersToQuery(f: TaskManagerFilters): string {
  const qs = new URLSearchParams();
  const add = (key: string, value: string) => {
    if (value && value !== "all") qs.set(key, value);
  };
  add("status", f.status);
  add("priority", f.priority);
  add("caseType", f.caseType);
  add("assigneeId", f.assigneeId);
  add("departmentId", f.departmentId);
  add("groupId", f.groupId);
  add("due", f.due);
  if (f.ticketId) qs.set("ticketId", f.ticketId);
  if (f.customerId) qs.set("customerId", f.customerId);
  if (f.companyId) qs.set("companyId", f.companyId);
  if (f.search.trim()) qs.set("search", f.search.trim());
  return qs.toString();
}

function isFilterActive(
  filters: TaskManagerFilters,
  defaults = DEFAULT_FILTERS,
): boolean {
  return (Object.keys(defaults) as (keyof TaskManagerFilters)[]).some(
    (key) => filters[key] !== defaults[key],
  );
}

function TaskCard({
  task,
  selected,
  canManage,
  busy,
  onSelect,
  onToggleDone,
}: {
  task: TaskView;
  selected: boolean;
  canManage: boolean;
  busy: string;
  onSelect: () => void;
  onToggleDone: () => void;
}) {
  const closed = task.status === "done" || task.status === "cancelled";
  const toggling = busy === `toggle-${task.id}`;
  const checklistTotal = task.checklistTotal;
  return (
    <Card
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "cursor-pointer p-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        selected
          ? "border-primary/55 bg-primary/[0.035] ring-1 ring-primary/20"
          : "hover:border-foreground/20 hover:bg-accent/20",
        closed && !selected && "opacity-80",
      )}
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleDone();
          }}
          disabled={!canManage || !!busy}
          aria-label={
            closed
              ? `Reopen task "${task.title}"`
              : `Mark task "${task.title}" as complete`
          }
          aria-pressed={task.status === "done"}
          title={closed ? "Reopen task" : "Mark complete"}
          className="mt-0.5 shrink-0 rounded-full text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {toggling ? (
            <CircleNotch className="h-[18px] w-[18px] animate-spin" />
          ) : task.status === "done" ? (
            <CheckCircle className="h-[18px] w-[18px] text-status-resolved" />
          ) : (
            <Circle className="h-[18px] w-[18px]" />
          )}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <p
              className={cn(
                "min-w-0 flex-1 text-sm font-medium leading-snug text-foreground",
                task.status === "done" && "text-muted-foreground line-through",
              )}
            >
              {task.title}
            </p>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {task.overdue && (
                <Badge className="border-0 bg-status-breached-soft text-status-breached">
                  Overdue
                </Badge>
              )}
              <Badge
                className={cn(
                  "border-0",
                  task.priority === "urgent"
                    ? "bg-status-breached-soft text-status-breached"
                    : task.priority === "high"
                      ? "bg-status-pending-soft text-status-pending"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {task.priority}
              </Badge>
              <Badge
                className={cn(
                  "border-0",
                  task.status === "done"
                    ? "bg-status-resolved-soft text-status-resolved"
                    : task.status === "blocked"
                      ? "bg-status-breached-soft text-status-breached"
                      : task.status === "in_progress"
                        ? "bg-status-pending-soft text-status-pending"
                        : task.status === "cancelled"
                          ? "bg-muted text-muted-foreground"
                          : "bg-status-open-soft text-status-open",
                )}
              >
                {task.status === "in_progress"
                  ? "In progress"
                  : task.status === "done"
                    ? "Completed"
                    : task.status === "blocked"
                      ? "Blocked"
                      : task.status === "cancelled"
                        ? "Cancelled"
                        : "Open"}
              </Badge>
            </div>
          </div>

          {task.description && (
            <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
              {task.description}
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-2 py-0.5 text-[10px] font-medium text-foreground/80">
              {TASK_CASE_TYPE_LABELS[task.caseType] ?? task.caseType}
            </span>
            {task.ticketId && task.ticketNumber !== null && (
              <span className="rounded-full border border-primary/20 bg-primary/5 px-2 py-0.5 text-[10px] font-medium text-primary">
                {ticketNumber(task.ticketNumber)}
              </span>
            )}
            {task.customerName && (
              <span className="truncate">{task.customerName}</span>
            )}
            {task.companyName && (
              <span className="truncate">{task.companyName}</span>
            )}

            <span className="inline-flex max-w-full items-center gap-1">
              {task.assigneeName ? (
                <>
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[8px] font-bold text-primary">
                    {taskInitials(task.assigneeName)}
                  </span>
                  <span className="truncate">{task.assigneeName}</span>
                </>
              ) : (
                <>
                  <User className="h-3 w-3 shrink-0" />
                  Unassigned
                </>
              )}
            </span>

            {task.departmentName && (
              <span className="inline-flex items-center gap-1">
                <Buildings className="h-3 w-3 shrink-0" />
                {task.departmentName}
              </span>
            )}

            {task.dueAt && (
              <span
                className={cn(
                  "inline-flex items-center gap-1",
                  task.overdue && "font-medium text-destructive",
                )}
              >
                <CalendarDots className="h-3 w-3 shrink-0" />
                {task.overdue ? "Overdue · " : "Due "}
                {formatTaskDate(task.dueAt)}
              </span>
            )}

            {checklistTotal > 0 && (
              <span className="inline-flex items-center gap-1">
                <ListChecks className="h-3 w-3 shrink-0" />
                {task.checklistDone}/{checklistTotal}
              </span>
            )}
            {task.commentCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <ChatCircleText className="h-3 w-3 shrink-0" />
                {task.commentCount}
              </span>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

const BOARD_COLUMNS = [
  {
    status: "open",
    label: "Open",
    dot: "bg-status-open",
    headerTint: "text-status-open",
  },
  {
    status: "in_progress",
    label: "In progress",
    dot: "bg-status-pending",
    headerTint: "text-status-pending",
  },
  {
    status: "done",
    label: "Completed",
    dot: "bg-status-resolved",
    headerTint: "text-status-resolved",
  },
  {
    status: "cancelled",
    label: "Cancelled",
    dot: "bg-muted-foreground",
    headerTint: "text-muted-foreground",
  },
  {
    status: "blocked",
    label: "Blocked",
    dot: "bg-status-breached",
    headerTint: "text-status-breached",
  },
] as const;

type BoardStatus = (typeof BOARD_COLUMNS)[number]["status"];

function PlannerCard({
  task,
  canManage,
  busy,
  dragging,
  onOpen,
  onToggleDone,
  onDragStart,
  onDragEnd,
}: {
  task: TaskView;
  canManage: boolean;
  busy: string;
  dragging: boolean;
  onOpen: () => void;
  onToggleDone: () => void;
  onDragStart: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
}) {
  const closed = task.status === "done" || task.status === "cancelled";
  const toggling = busy === `toggle-${task.id}`;
  const hasChecklist = task.checklistTotal > 0;
  const progress = hasChecklist
    ? Math.round((task.checklistDone / task.checklistTotal) * 100)
    : 0;
  return (
    <div
      role="button"
      tabIndex={0}
      draggable={canManage && !busy}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        "group cursor-pointer rounded-lg border border-border/80 bg-card p-3 text-left shadow-xs transition-all hover:border-primary/35 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        closed && "bg-muted/20",
        dragging && "opacity-45",
        canManage && "active:cursor-grabbing",
      )}
    >
      <div className="flex items-start gap-2">
        {canManage ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleDone();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            disabled={!!busy}
            aria-label={
              closed
                ? `Reopen task "${task.title}"`
                : `Mark task "${task.title}" as complete`
            }
            aria-pressed={task.status === "done"}
            title={closed ? "Reopen task" : "Mark complete"}
            className="mt-0.5 shrink-0 rounded-full text-muted-foreground transition-colors hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
          >
            {toggling ? (
              <CircleNotch className="h-4 w-4 animate-spin" />
            ) : task.status === "done" ? (
              <CheckCircle className="h-4 w-4 text-status-resolved" />
            ) : (
              <Circle className="h-4 w-4" />
            )}
          </button>
        ) : (
          <span
            className={cn(
              "mt-1.5 h-2 w-2 shrink-0 rounded-full",
              BOARD_COLUMNS.find((c) => c.status === task.status)?.dot ??
                "bg-muted-foreground",
            )}
          />
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p
              className={cn(
                "break-words text-[13px] font-medium leading-snug text-foreground",
                task.status === "done" && "text-muted-foreground line-through",
              )}
            >
              {task.title}
            </p>
            {canManage && (
              <DotsSixVertical
                className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/45 opacity-0 transition-opacity group-hover:opacity-100"
                aria-hidden
              />
            )}
          </div>

          {task.description && (
            <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
              {task.description}
            </p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-border/70 bg-background px-2 py-0.5 text-[10px] font-medium text-foreground/80">
              {TASK_CASE_TYPE_LABELS[task.caseType] ?? task.caseType}
            </span>
            <Badge
              className={cn(
                "px-1.5 py-0 text-[10px]",
                TASK_PRIORITY_BADGE[task.priority] ?? "bg-muted",
              )}
            >
              {TASK_PRIORITY_LABELS[task.priority] ?? task.priority}
            </Badge>
            {task.overdue && (
              <Badge className="border-0 px-1.5 py-0 text-[10px] bg-status-breached-soft text-status-breached">
                Overdue
              </Badge>
            )}
            {task.ticketId && task.ticketNumber !== null && (
              <span className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/5 px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-primary">
                {ticketNumber(task.ticketNumber)}
              </span>
            )}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[10.5px] text-muted-foreground">
              {task.dueAt && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1",
                    task.overdue && "font-medium text-destructive",
                  )}
                >
                  <CalendarDots className="h-3 w-3 shrink-0" />
                  {formatTaskDate(task.dueAt)}
                </span>
              )}
              {hasChecklist && (
                <span className="inline-flex items-center gap-1">
                  <ListChecks className="h-3 w-3 shrink-0" />
                  {task.checklistDone}/{task.checklistTotal}
                </span>
              )}
              {task.commentCount > 0 && (
                <span className="inline-flex items-center gap-1">
                  <ChatCircleText className="h-3 w-3 shrink-0" />
                  {task.commentCount}
                </span>
              )}
              {!task.dueAt && !hasChecklist && task.commentCount === 0 && (
                <span className="text-muted-foreground/70">
                  {task.assigneeName ? "Assigned" : "Unassigned"}
                </span>
              )}
            </div>
            <span
              title={task.assigneeName ?? "Unassigned"}
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-bold",
                task.assigneeName
                  ? "bg-primary text-primary-foreground"
                  : "border border-dashed border-border text-muted-foreground",
              )}
            >
              {task.assigneeName ? (
                taskInitials(task.assigneeName)
              ) : (
                <User className="h-3 w-3" />
              )}
            </span>
          </div>

          {hasChecklist && (
            <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-muted">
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
        </div>
      </div>
    </div>
  );
}

function PlannerBoard({
  tasks,
  canManage,
  canCreate,
  busy,
  dragOverStatus,
  setDragOverStatus,
  onOpenTask,
  onToggleDone,
  onMoveTask,
  onCreateInStatus,
}: {
  tasks: TaskView[];
  canManage: boolean;
  canCreate: boolean;
  busy: string;
  dragOverStatus: BoardStatus | null;
  setDragOverStatus: (status: BoardStatus | null) => void;
  onOpenTask: (task: TaskView) => void;
  onToggleDone: (task: TaskView) => void;
  onMoveTask: (taskId: string, status: BoardStatus) => void;
  onCreateInStatus: (status: BoardStatus) => void;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  return (
    <div className="-mx-1 flex gap-4 overflow-x-auto px-1 pb-2">
      {BOARD_COLUMNS.map((column) => {
        const columnTasks = tasks.filter((t) => t.status === column.status);
        const isOver = dragOverStatus === column.status;
        return (
          <section
            key={column.status}
            aria-label={`${column.label} tasks`}
            onDragOver={(e) => {
              if (!canManage || !draggingId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragOverStatus !== column.status)
                setDragOverStatus(column.status);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                if (dragOverStatus === column.status) setDragOverStatus(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              const id =
                e.dataTransfer.getData("text/task-id") ||
                e.dataTransfer.getData("text/plain") ||
                draggingId;
              setDragOverStatus(null);
              setDraggingId(null);
              if (id && canManage) onMoveTask(id, column.status);
            }}
            className={cn(
              "flex w-[min(300px,84vw)] shrink-0 flex-col rounded-xl border bg-muted/35 transition-colors",
              isOver
                ? "border-primary/60 bg-primary/[0.045] ring-2 ring-primary/15"
                : "border-border/70",
            )}
          >
            <header className="flex items-center justify-between gap-2 px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={cn("h-2.5 w-2.5 shrink-0 rounded-full", column.dot)}
                />
                <h3
                  className={cn(
                    "truncate text-xs font-semibold",
                    column.headerTint,
                  )}
                >
                  {column.label}
                </h3>
                <span className="rounded-full border border-border/70 bg-card px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                  {columnTasks.length}
                </span>
              </div>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => onCreateInStatus(column.status)}
                  aria-label={`New task in ${column.label}`}
                  title={`New task in ${column.label}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </header>
            <div className="flex flex-1 flex-col gap-2 px-2.5 pb-3">
              {columnTasks.map((task) => (
                <PlannerCard
                  key={task.id}
                  task={task}
                  canManage={canManage}
                  busy={busy}
                  dragging={draggingId === task.id}
                  onOpen={() => onOpenTask(task)}
                  onToggleDone={() => onToggleDone(task)}
                  onDragStart={(e) => {
                    setDraggingId(task.id);
                    e.dataTransfer.setData("text/task-id", task.id);
                    e.dataTransfer.setData("text/plain", task.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setDragOverStatus(null);
                  }}
                />
              ))}
              {columnTasks.length === 0 && (
                <div
                  className={cn(
                    "flex min-h-[96px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed px-3 py-4 text-center text-[11px] leading-relaxed transition-colors",
                    isOver
                      ? "border-primary/60 bg-primary/[0.04] text-primary"
                      : "border-border/80 text-muted-foreground/80",
                  )}
                >
                  {isOver
                    ? "Drop task here"
                    : canManage
                      ? "No tasks — drag a card here or add one."
                      : "No tasks"}
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function TasksManager({
  initialTasks,
  initialStats,
  options,
  canCreate,
  canManage,
  currentUser,
  initialFilters,
  initialSelectedTaskId = null,
  openNewOnLoad = false,
}: {
  initialTasks: TaskView[];
  initialStats: TaskStats;
  options: TaskOptions;
  canCreate: boolean;
  canManage: boolean;
  currentUser: { id: string; name: string };
  initialFilters: TaskManagerFilters;
  initialSelectedTaskId?: string | null;
  openNewOnLoad?: boolean;
}) {
  const [tasks, setTasks] = useState<TaskView[]>(initialTasks);
  const [stats, setStats] = useState<TaskStats>(initialStats);
  const [filters, setFilters] = useState<TaskManagerFilters>(initialFilters);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [view, setView] = useState<"board" | "list">("board");
  const [dragOverStatus, setDragOverStatus] = useState<BoardStatus | null>(
    null,
  );
  const [createStatus, setCreateStatus] = useState("open");

  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedTaskId,
  );
  const [detail, setDetail] = useState<{
    task: TaskView;
    comments: TaskCommentView[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create");
  const [editingTask, setEditingTask] = useState<TaskView | null>(null);
  const [saving, setSaving] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const booted = useRef(false);
  const skipFilterFetch = useRef(true);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  // Keep in sync with server renders (e.g. after router.refresh elsewhere).
  useEffect(() => {
    setTasks(initialTasks);
  }, [initialTasks]);
  useEffect(() => {
    setStats(initialStats);
  }, [initialStats]);

  const fetchTasksFor = useCallback(async (f: TaskManagerFilters) => {
    const qs = filtersToQuery(f);
    const res = await api<{ rows: TaskView[]; stats: TaskStats }>(
      `/api/tasks${qs ? `?${qs}` : ""}`,
    );
    setTasks(res.rows);
    setStats(res.stats);
  }, []);

  // Debounced refetch whenever a filter changes (skip the first render — the
  // server already supplied results for the initial filters).
  useEffect(() => {
    if (skipFilterFetch.current) {
      skipFilterFetch.current = false;
      return;
    }
    let cancelled = false;
    setListLoading(true);
    const timer = setTimeout(() => {
      fetchTasksFor(filters)
        .catch((e: any) => {
          if (!cancelled)
            setError(e?.message ?? "Could not load tasks");
        })
        .finally(() => {
          if (!cancelled) setListLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filters, fetchTasksFor]);

  const openTask = useCallback(
    async (id: string, opts?: { merge?: boolean }) => {
      setSelectedId(id);
      setDetailLoading(true);
      setError("");
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (url.searchParams.get("task") !== id) {
          url.searchParams.set("task", id);
          window.history.replaceState({}, "", url.toString());
        }
      }
      try {
        const res = await api<{ task: TaskView; comments: TaskCommentView[] }>(
          `/api/tasks/${id}`,
        );
        setDetail(res);
        if (opts?.merge) {
          setTasks((prev) =>
            prev.some((t) => t.id === id)
              ? prev.map((t) => (t.id === id ? res.task : t))
              : [res.task, ...prev],
          );
        }
      } catch (e: any) {
        setError(e?.message ?? "Could not load task");
        setSelectedId(null);
        setDetail(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [],
  );

  const closeTaskDetail = useCallback(() => {
    setSelectedId(null);
    setDetail(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("task")) {
        url.searchParams.delete("task");
        window.history.replaceState({}, "", url.toString());
      }
    }
  }, []);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    if (initialSelectedTaskId) void openTask(initialSelectedTaskId, { merge: true });
    if (openNewOnLoad && canCreate) {
      setCreateStatus("open");
      setDialogMode("create");
      setEditingTask(null);
      setDialogError(null);
      setDialogOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live task updates: when another teammate assigns, comments on, or moves a
  // task we're involved in, the push notification stream refreshes the list,
  // stats and the open detail panel (NotificationBell shows the toast/tone).
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/notifications/stream");
    source.addEventListener("notification", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          type?: string;
        };
        if (data?.type !== "task") return;
        void fetchTasksFor(filtersRef.current).catch(() => {});
        const id = selectedIdRef.current;
        if (id) void openTask(id, { merge: true });
      } catch {
        /* ignore malformed event */
      }
    });
    return () => source.close();
  }, [fetchTasksFor, openTask]);

  const selectedTask = useMemo(
    () => detail?.task ?? tasks.find((t) => t.id === selectedId) ?? null,
    [detail, tasks, selectedId],
  );

  const filtered = isFilterActive(filters, DEFAULT_FILTERS);

  const activeCount = stats.open + stats.inProgress + stats.blocked;

  function patchFilters(patch: Partial<TaskManagerFilters>) {
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  function applyQuickView(view: TaskViewFilter) {
    setFilters((prev) => {
      if (view === "mine") {
        return prev.assigneeId === "me"
          ? { ...prev, assigneeId: "all" }
          : { ...prev, status: "active", assigneeId: "me", due: "all" };
      }
      if (view === "overdue") {
        return prev.due === "overdue"
          ? { ...prev, due: "all" }
          : { ...prev, status: "active", assigneeId: "all", due: "overdue" };
      }
      if (view === "today") {
        return prev.due === "today"
          ? { ...prev, due: "all" }
          : { ...prev, status: "active", assigneeId: "all", due: "today" };
      }
      if (view === "completed") {
        return { ...prev, status: "done", assigneeId: "all", due: "all" };
      }
      if (view === "all") {
        return { ...prev, status: "all", assigneeId: "all", due: "all" };
      }
      return { ...prev, status: "active", assigneeId: "all", due: "all" };
    });
  }

  function quickViewActive(view: TaskViewFilter): boolean {
    if (view === "mine") return filters.assigneeId === "me";
    if (view === "overdue") return filters.due === "overdue";
    if (view === "today") return filters.due === "today";
    if (view === "completed") return filters.status === "done";
    if (view === "all")
      return (
        filters.status === "all" &&
        filters.assigneeId !== "me" &&
        filters.due === "all"
      );
    return (
      filters.status === "active" &&
      filters.assigneeId !== "me" &&
      filters.due === "all"
    );
  }

  function clearFilters() {
    setFilters({ ...DEFAULT_FILTERS });
  }

  function openCreateDialog(status: string = "open") {
    setCreateStatus(status);
    setDialogMode("create");
    setEditingTask(null);
    setDialogError(null);
    setDialogOpen(true);
  }

  function openEditDialog(task: TaskView) {
    setDialogMode("edit");
    setEditingTask(task);
    setDialogError(null);
    setDialogOpen(true);
  }

  async function handleDialogSubmit(payload: TaskFormPayload) {
    setSaving(true);
    setDialogError(null);
    setError("");
    setNotice("");
    try {
      if (dialogMode === "edit" && editingTask) {
        await api(`/api/tasks/${editingTask.id}`, {
          method: "PATCH",
          body: payload,
        });
        setDialogOpen(false);
        setNotice("Task updated.");
        await fetchTasksFor(filters);
        if (selectedId === editingTask.id)
          await openTask(editingTask.id, { merge: false });
      } else {
        const res = await api<{ task: TaskView }>("/api/tasks", {
          method: "POST",
          body: payload,
        });
        setDialogOpen(false);
        setNotice("Task created.");
        await fetchTasksFor(filters);
        await openTask(res.task.id, { merge: true });
      }
    } catch (e: any) {
      setDialogError(e?.message ?? "Could not save the task");
    } finally {
      setSaving(false);
    }
  }

  async function quickChange(
    patch: Record<string, unknown>,
    busyKey: string,
    taskId?: string,
  ): Promise<boolean> {
    const id = taskId ?? selectedId;
    if (!id || busy) return false;
    setBusy(busyKey);
    setError("");
    setNotice("");
    try {
      await api(`/api/tasks/${id}`, { method: "PATCH", body: patch });
      await fetchTasksFor(filters);
      if (selectedIdRef.current === id)
        await openTask(id, { merge: false });
      return true;
    } catch (e: any) {
      setError(e?.message ?? "Could not update the task");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function moveTask(taskId: string, status: BoardStatus) {
    const task = tasks.find((t) => t.id === taskId);
    if (!task || task.status === status || busy || !canManage) return;
    const previousTask = task;
    const previousDetail = detail;
    const previousStats = stats;
    const nowIso = new Date().toISOString();
    const wasOpen = task.status !== "done" && task.status !== "cancelled";
    const nextOpen = status !== "done" && status !== "cancelled";

    // Move the card immediately for an instant drag-and-drop feel; roll back
    // if the server rejects the change.
    const optimisticTask: TaskView = {
      ...task,
      status,
      completedAt: nextOpen ? null : task.completedAt ?? nowIso,
      completedByName: nextOpen
        ? null
        : task.completedByName ?? currentUser.name,
    };
    setBusy(`move-${taskId}`);
    setError("");
    setNotice("");
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? optimisticTask : t)),
    );
    setDetail((prev) =>
      prev && prev.task.id === taskId
        ? { ...prev, task: optimisticTask }
        : prev,
    );
    setStats((prev) => {
      const next = { ...prev };
      const dec = (key: keyof TaskStats) => {
        next[key] = Math.max(0, next[key] - 1);
      };
      const inc = (key: keyof TaskStats) => {
        next[key] += 1;
      };
      if (task.status === "open") dec("open");
      else if (task.status === "in_progress") dec("inProgress");
      else if (task.status === "blocked") dec("blocked");
      else if (task.status === "done") dec("completed");
      else if (task.status === "cancelled") dec("cancelled");
      if (status === "open") inc("open");
      else if (status === "in_progress") inc("inProgress");
      else if (status === "blocked") inc("blocked");
      else if (status === "done") inc("completed");
      else if (status === "cancelled") inc("cancelled");
      if (wasOpen !== nextOpen) {
        const delta = nextOpen ? 1 : -1;
        if (task.assigneeId === currentUser.id) {
          next.mine = Math.max(0, next.mine + delta);
        }
        if (!task.assigneeId) {
          next.unassigned = Math.max(0, next.unassigned + delta);
        }
        if (task.dueAt) {
          const due = new Date(task.dueAt);
          if (!Number.isNaN(due.getTime())) {
            if (due.getTime() < Date.now()) {
              next.overdue = Math.max(0, next.overdue + delta);
            }
            const dayStart = new Date();
            dayStart.setHours(0, 0, 0, 0);
            const dayEnd = dayStart.getTime() + 24 * 60 * 60 * 1000;
            if (
              due.getTime() >= dayStart.getTime() &&
              due.getTime() < dayEnd
            ) {
              next.dueToday = Math.max(0, next.dueToday + delta);
            }
          }
        }
      }
      return next;
    });

    try {
      const res = await api<{ task: TaskView }>(`/api/tasks/${taskId}`, {
        method: "PATCH",
        body: { status },
      });
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? res.task : t)),
      );
      setDetail((prev) =>
        prev && prev.task.id === taskId
          ? { ...prev, task: res.task }
          : prev,
      );
      // Refresh ordering/counters in the background without blocking the drag.
      void fetchTasksFor(filtersRef.current).catch(() => {});
    } catch (e: any) {
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? previousTask : t)),
      );
      setDetail(previousDetail);
      setStats(previousStats);
      setError(e?.message ?? "Could not update the task");
      void fetchTasksFor(filtersRef.current).catch(() => {});
    } finally {
      setBusy("");
    }
  }

  async function toggleTaskDone(task: TaskView) {
    if (!canManage || busy) return;
    const nextStatus =
      task.status === "done" || task.status === "cancelled" ? "open" : "done";
    await quickChange({ status: nextStatus }, `toggle-${task.id}`, task.id);
  }

  async function handleChecklistChange(
    checklist: ChecklistPayloadItem[],
    busyKey: string,
  ): Promise<boolean> {
    if (!selectedId || busy) return false;
    setBusy(busyKey);
    setError("");
    setNotice("");
    try {
      const res = await api<{ task: TaskView }>(
        `/api/tasks/${selectedId}`,
        { method: "PATCH", body: { checklist } },
      );
      setDetail((prev) =>
        prev ? { ...prev, task: res.task } : prev,
      );
      setTasks((prev) =>
        prev.map((t) => (t.id === res.task.id ? res.task : t)),
      );
      return true;
    } catch (e: any) {
      setError(e?.message ?? "Could not update the checklist");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function handleAddComment(body: string): Promise<boolean> {
    if (!selectedId || busy) return false;
    const id = selectedId;
    setBusy("comment");
    setError("");
    setNotice("");
    try {
      const res = await api<{ comment: TaskCommentView }>(
        `/api/tasks/${id}/comments`,
        { method: "POST", body: { body } },
      );
      setDetail((prev) =>
        prev && prev.task.id === id
          ? { ...prev, comments: [...prev.comments, res.comment] }
          : prev,
      );
      setTasks((prev) =>
        prev.map((t) =>
          t.id === id ? { ...t, commentCount: t.commentCount + 1 } : t,
        ),
      );
      return true;
    } catch (e: any) {
      setError(e?.message ?? "Could not add the comment");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function handleDelete() {
    const task = selectedTask;
    if (!task || !canManage || busy) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Delete task "${task.title}"? Its checklist and comments will also be removed.`,
      )
    )
      return;
    setBusy("delete");
    setError("");
    setNotice("");
    try {
      await api(`/api/tasks/${task.id}`, { method: "DELETE" });
      closeTaskDetail();
      setNotice("Task deleted.");
      await fetchTasksFor(filters);
    } catch (e: any) {
      setError(e?.message ?? "Could not delete the task");
    } finally {
      setBusy("");
    }
  }

  const linkedTicket = filters.ticketId
    ? options.tickets.find((t) => t.id === filters.ticketId)
    : null;
  const linkedCustomer = filters.customerId
    ? options.customers.find((c) => c.id === filters.customerId)
    : null;
  const linkedCompany = filters.companyId
    ? options.companies.find((c) => c.id === filters.companyId)
    : null;
  const hasLinkedFilter =
    Boolean(filters.ticketId) ||
    Boolean(filters.customerId) ||
    Boolean(filters.companyId);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tasks"
        subtitle="Create, assign and monitor work across tickets, customers, companies and internal follow-ups through to completion."
        icon={<ListChecks className="h-5 w-5" />}
        action={
          canCreate ? (
            <Button
              variant="brand"
              onClick={() => openCreateDialog()}
              aria-label="Create new task"
            >
              <Plus className="h-4 w-4" /> New task
            </Button>
          ) : undefined
        }
      />

      {error && (
        <p
          role="alert"
          className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-md bg-success/10 px-3 py-2 text-sm text-success">
          {notice}
        </p>
      )}

      <Card className="overflow-hidden">
        <div className="grid grid-cols-2 divide-x divide-y divide-divider sm:grid-cols-4 sm:divide-y-0">
          <StatCard
            title="Active tasks"
            value={activeCount}
            subtitle={`${stats.inProgress} in progress · ${stats.unassigned} unassigned`}
          />
          <StatCard
            title="My tasks"
            value={stats.mine}
            subtitle="assigned to you"
          />
          <StatCard
            title="Overdue"
            value={stats.overdue}
            subtitle={`${stats.dueToday} due today`}
          />
          <StatCard
            title="Completed"
            value={stats.completed}
            subtitle={`${stats.cancelled} cancelled`}
          />
        </div>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={filters.search}
                onChange={(e) => patchFilters({ search: e.target.value })}
                placeholder="Search tasks by title or description…"
                aria-label="Search tasks"
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="Task view"
                className="inline-flex rounded-md border border-border bg-background p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setView("board")}
                  aria-pressed={view === "board"}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                    view === "board"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <Kanban className="h-3.5 w-3.5" /> Board
                </button>
                <button
                  type="button"
                  onClick={() => setView("list")}
                  aria-pressed={view === "list"}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                    view === "list"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <List className="h-3.5 w-3.5" /> List
                </button>
              </div>
              {TASK_VIEW_FILTERS.map((v) => {
                const active = quickViewActive(v.value);
                return (
                  <button
                    key={v.value}
                    type="button"
                    onClick={() => applyQuickView(v.value)}
                    aria-pressed={active}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                    )}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
            <div>
              <label
                htmlFor="filter-status"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
              >
                Status
              </label>
              <Select
                id="filter-status"
                value={filters.status}
                onChange={(e) => patchFilters({ status: e.target.value })}
                className="h-9 text-xs"
              >
                <option value="active">Active</option>
                <option value="open">Open</option>
                <option value="in_progress">In progress</option>
                <option value="done">Completed</option>
                <option value="cancelled">Cancelled</option>
                <option value="blocked">Blocked</option>
                <option value="all">All statuses</option>
              </Select>
            </div>
            <div>
              <label
                htmlFor="filter-priority"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
              >
                Priority
              </label>
              <Select
                id="filter-priority"
                value={filters.priority}
                onChange={(e) => patchFilters({ priority: e.target.value })}
                className="h-9 text-xs"
              >
                <option value="all">All priorities</option>
                {TASK_PRIORITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="filter-assignee"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
              >
                Assignee
              </label>
              <Select
                id="filter-assignee"
                value={filters.assigneeId}
                onChange={(e) => patchFilters({ assigneeId: e.target.value })}
                className="h-9 text-xs"
              >
                <option value="all">All assignees</option>
                <option value="me">Assigned to me</option>
                <option value="unassigned">Unassigned</option>
                {options.assignees.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="filter-department"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
              >
                Department
              </label>
              <Select
                id="filter-department"
                value={filters.departmentId}
                onChange={(e) => patchFilters({ departmentId: e.target.value })}
                className="h-9 text-xs"
              >
                <option value="all">All departments</option>
                <option value="none">No department</option>
                {options.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="filter-case-type"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
              >
                Case type
              </label>
              <Select
                id="filter-case-type"
                value={filters.caseType}
                onChange={(e) => patchFilters({ caseType: e.target.value })}
                className="h-9 text-xs"
              >
                <option value="all">All case types</option>
                {TASK_CASE_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="filter-due"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
              >
                Due date
              </label>
              <Select
                id="filter-due"
                value={filters.due}
                onChange={(e) => patchFilters({ due: e.target.value })}
                className="h-9 text-xs"
              >
                <option value="all">Any due date</option>
                <option value="overdue">Overdue</option>
                <option value="today">Due today</option>
                <option value="week">Due this week</option>
                <option value="none">No due date</option>
              </Select>
            </div>
          </div>

          {(hasLinkedFilter || filtered) && (
            <div className="flex flex-wrap items-center gap-2 border-t border-divider pt-2.5">
              {filters.ticketId && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/5 px-2.5 py-1 text-xs font-medium text-primary">
                  Ticket{" "}
                  {linkedTicket
                    ? `${ticketNumber(linkedTicket.number)} — ${linkedTicket.subject}`
                    : "filter"}
                  <button
                    type="button"
                    onClick={() => patchFilters({ ticketId: "" })}
                    aria-label="Clear ticket filter"
                    className="rounded-full p-0.5 hover:bg-primary/10"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
              {filters.customerId && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium text-foreground">
                  Customer {linkedCustomer?.name ?? "filter"}
                  <button
                    type="button"
                    onClick={() => patchFilters({ customerId: "" })}
                    aria-label="Clear customer filter"
                    className="rounded-full p-0.5 hover:bg-accent"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
              {filters.companyId && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium text-foreground">
                  Company {linkedCompany?.name ?? "filter"}
                  <button
                    type="button"
                    onClick={() => patchFilters({ companyId: "" })}
                    aria-label="Clear company filter"
                    className="rounded-full p-0.5 hover:bg-accent"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
              {filtered && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={clearFilters}
                  className="h-7 px-2 text-xs"
                >
                  Clear filters
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <p className="text-xs font-medium text-muted-foreground">
            {listLoading ? (
              <span className="inline-flex items-center gap-1.5">
                <CircleNotch className="h-3 w-3 animate-spin" /> Updating…
              </span>
            ) : (
              <>
                {tasks.length} task{tasks.length === 1 ? "" : "s"}
                {view === "board"
                  ? " · drag cards between columns or click one to open details"
                  : " · click a task to open details"}
              </>
            )}
          </p>
          {canManage && (
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              Signed in as {currentUser.name}
            </span>
          )}
        </div>

        {tasks.length === 0 ? (
          <EmptyState
            title="No tasks found"
            description={
              filtered
                ? "No tasks match the current filters. Try clearing filters or widening the status."
                : "Create a task to assign work to an agent or department and track it through to completion."
            }
            icon={<ListChecks className="h-6 w-6" />}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {canCreate && (
                  <Button variant="brand" onClick={() => openCreateDialog()}>
                    <Plus className="h-4 w-4" /> New task
                  </Button>
                )}
                {filtered && (
                  <Button variant="outline" onClick={clearFilters}>
                    Clear filters
                  </Button>
                )}
              </div>
            }
          />
        ) : view === "board" ? (
          <PlannerBoard
            tasks={tasks}
            canManage={canManage}
            canCreate={canCreate}
            busy={busy}
            dragOverStatus={dragOverStatus}
            setDragOverStatus={setDragOverStatus}
            onOpenTask={(task) => void openTask(task.id, { merge: false })}
            onToggleDone={(task) => void toggleTaskDone(task)}
            onMoveTask={(taskId, status) => void moveTask(taskId, status)}
            onCreateInStatus={(status) => openCreateDialog(status)}
          />
        ) : (
          <div className="space-y-2.5">
            {tasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                selected={selectedId === task.id}
                canManage={canManage}
                busy={busy}
                onSelect={() => void openTask(task.id, { merge: false })}
                onToggleDone={() => void toggleTaskDone(task)}
              />
            ))}
          </div>
        )}
      </div>

      <Dialog
        open={!!selectedTask}
        onOpenChange={(open) => {
          if (!open) closeTaskDetail();
        }}
      >
        <DialogContent className="max-w-4xl p-0 sm:p-0">
          <DialogTitle className="sr-only">
            {selectedTask?.title ?? "Task details"}
          </DialogTitle>
          <DialogDescription className="sr-only">
            View and update the task status, assignment, checklist and
            comments.
          </DialogDescription>
          {selectedTask && (
            <div className="max-h-[90dvh] overflow-y-auto p-5 sm:p-6">
              <TaskDetailPanel
                task={selectedTask}
                comments={
                  detail?.task.id === selectedTask.id ? detail.comments : []
                }
                loading={detailLoading}
                options={options}
                canManage={canManage}
                canComment={canManage || canCreate}
                busy={busy}
                error={error}
                onEdit={() => openEditDialog(selectedTask)}
                onDelete={() => void handleDelete()}
                onQuickChange={(patch, busyKey) =>
                  quickChange(patch, busyKey)
                }
                onChecklistChange={handleChecklistChange}
                onAddComment={handleAddComment}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      <TaskFormDialog
        open={dialogOpen}
        mode={dialogMode}
        task={editingTask}
        options={options}
        defaultTicketId={filters.ticketId || null}
        defaultCustomerId={filters.customerId || null}
        defaultCompanyId={filters.companyId || null}
        defaultStatus={createStatus}
        saving={saving}
        serverError={dialogError}
        onOpenChange={(next) => {
          setDialogOpen(next);
          if (!next) setDialogError(null);
        }}
        onSubmit={handleDialogSubmit}
      />
    </div>
  );
}
