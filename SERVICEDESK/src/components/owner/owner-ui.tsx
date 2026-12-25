import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  PauseCircle,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { PlanKey } from "@/lib/platform-engine";

export const PLAN_ACCENTS: Record<
  PlanKey,
  { chip: string; bar: string; ring: string }
> = {
  free: {
    chip: "border-border bg-muted text-muted-foreground",
    bar: "bg-muted-foreground",
    ring: "ring-muted-foreground/40",
  },
  starter: {
    chip: "border-primary/20 bg-primary-soft text-primary",
    bar: "bg-primary",
    ring: "ring-primary/40",
  },
  pro: {
    chip: "border-chart-2/30 bg-primary-soft text-primary",
    bar: "bg-chart-2",
    ring: "ring-chart-2/50",
  },
  enterprise: {
    chip: "border-brass/40 bg-status-pending-soft text-brass-text",
    bar: "bg-brass",
    ring: "ring-brass/50",
  },
};

const STATUS_STYLES: Record<
  string,
  {
    pill: string;
    dot: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  active: {
    pill: "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
    dot: "bg-status-resolved",
    icon: CheckCircle2,
  },
  trialing: {
    pill: "border-primary/20 bg-primary-soft text-primary",
    dot: "bg-primary",
    icon: Clock3,
  },
  past_due: {
    pill: "border-status-pending/25 bg-status-pending-soft text-status-pending",
    dot: "bg-status-pending",
    icon: AlertTriangle,
  },
  suspended: {
    pill: "border-status-pending/25 bg-status-pending-soft text-status-pending",
    dot: "bg-status-pending",
    icon: PauseCircle,
  },
  cancelled: {
    pill: "border-status-breached/25 bg-status-breached-soft text-status-breached",
    dot: "bg-status-breached",
    icon: XCircle,
  },
  expired: {
    pill: "border-status-breached/25 bg-status-breached-soft text-status-breached",
    dot: "bg-status-breached",
    icon: AlertTriangle,
  },
};

export function StatusPill({
  status,
  label,
  className,
}: {
  status: string;
  label: string;
  className?: string;
}) {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.active;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold",
        style.pill,
        className,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} />
      {label}
    </span>
  );
}

export function PlanBadge({
  plan,
  name,
  className,
}: {
  plan: PlanKey;
  name?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold",
        PLAN_ACCENTS[plan].chip,
        className,
      )}
    >
      {name ?? plan}
    </span>
  );
}

export function OwnerPageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: React.ReactNode;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
          {eyebrow}
        </p>
        <h1 className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-foreground sm:text-[28px]">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          {actions}
        </div>
      )}
    </header>
  );
}

export function OwnerCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-xl border border-border bg-card", className)}>
      {children}
    </div>
  );
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return "-";
  const diff = Date.now() - d;
  const future = diff < 0;
  const abs = Math.abs(diff);
  const mins = Math.floor(abs / 60000);
  if (mins < 1) return future ? "in moments" : "just now";
  if (mins < 60) return future ? `in ${mins}m` : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return future ? `in ${hours}h` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return future ? `in ${days}d` : `${days}d ago`;
  return formatDate(iso);
}

export const FEATURE_LABELS: Record<string, string> = {
  rbacV2: "RBAC v2",
  slaMonitor: "SLA monitor",
  customFields: "Custom fields",
  attachments: "Attachments",
  ticketLinks: "Ticket links",
  emailGraph: "MS Graph email",
  emailInbound: "Inbound email",
  whatsapp: "WhatsApp",
  teams: "Microsoft Teams",
  socialChannels: "Social channels",
  webhooks: "Webhooks",
  restApi: "REST API",
  liveChat: "Live chat",
  callCenter: "Call center",
  importExport: "Import / export",
  scim: "SCIM",
  workflowBuilder: "Workflow builder",
  chatRouting: "Chat routing",
  platformConsole: "Platform console",
  billing: "Billing & subscriptions",
  aiCopilot: "Reply suggestions",
};

/** Format an ISO timestamp for a `datetime-local` input. */
export function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function actionLabel(action: string): string {
  return action
    .replace(/^platform\./, "")
    .replace(/^tenant\./, "workspace")
    .split(".")
    .join(" ·")
    .replace(/_/g, "");
}
