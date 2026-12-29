import type {
  TaskCommentView,
  TaskOptions,
  TaskStats,
  TaskView,
} from "@/lib/services/tasks";

export type { TaskCommentView, TaskOptions, TaskStats, TaskView };

export type TaskChecklistItem = { id: string; text: string; done: boolean };

export const TASK_STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "done", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "blocked", label: "Blocked" },
] as const;

export const TASK_STATUS_LABELS: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Completed",
  cancelled: "Cancelled",
};

export const TASK_STATUS_BADGE: Record<string, string> = {
  open: "border-status-open/25 bg-status-open-soft text-status-open",
  in_progress:
    "border-status-pending/25 bg-status-pending-soft text-status-pending",
  blocked:
    "border-status-breached/25 bg-status-breached-soft text-status-breached",
  done: "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
  cancelled: "border-border bg-muted text-muted-foreground",
};

export const TASK_PRIORITY_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
] as const;

export const TASK_PRIORITY_LABELS: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

export const TASK_PRIORITY_BADGE: Record<string, string> = {
  low: "border-border bg-muted text-muted-foreground",
  medium: "border-border bg-card text-foreground",
  high: "border-status-pending/30 bg-status-pending-soft text-status-pending",
  urgent:
    "border-status-breached/30 bg-status-breached-soft text-status-breached",
};

export const TASK_CASE_TYPE_OPTIONS = [
  { value: "general", label: "General" },
  { value: "ticket", label: "Ticket" },
  { value: "customer", label: "Customer" },
  { value: "company", label: "Company" },
  { value: "follow_up", label: "Follow-up" },
  { value: "onboarding", label: "Onboarding" },
  { value: "renewal", label: "Renewal" },
  { value: "project", label: "Project" },
  { value: "other", label: "Other" },
] as const;

export const TASK_CASE_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  TASK_CASE_TYPE_OPTIONS.map((o) => [o.value, o.label]),
);

export const TASK_VIEW_FILTERS = [
  { value: "active", label: "Active" },
  { value: "all", label: "All tasks" },
  { value: "mine", label: "My tasks" },
  { value: "overdue", label: "Overdue" },
  { value: "today", label: "Due today" },
  { value: "completed", label: "Completed" },
] as const;

export type TaskViewFilter = (typeof TASK_VIEW_FILTERS)[number]["value"];

export function formatTaskDate(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function toDateInputValue(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function taskInitials(name: string | null | undefined): string {
  if (!name) return "?";
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}
