import Link from "next/link";
import { requireActor } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { getStats, listTickets } from "@/lib/services/tickets";
import { getTaskStats } from "@/lib/services/tasks";
import { StatCard } from "@/components/stat-card";
import { TicketRow } from "@/components/ticket-row";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  Plus,
  Ticket as TicketIcon,
  Chat,
  Users,
  CaretRight,
  BookOpen,
  Timer,
  Star,
  ShieldCheck,
  ArrowUpRight,
  FlowArrow,
  ChartBar,
  ListChecks,
} from "@phosphor-icons/react/ssr";
import type { Icon } from "@phosphor-icons/react";

export const dynamic = "force-dynamic";

function formatMinutes(mins: number): string {
  if (!Number.isFinite(mins) || mins <= 0) return " -";
  if (mins < 60) return `${Math.round(mins)}m`;
  const hrs = Math.floor(mins / 60);
  const rem = Math.round(mins % 60);
  if (hrs < 24) return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs ? `${days}d ${remHrs}h` : `${days}d`;
}

type QuickAction = {
  href: string;
  label: string;
  hint?: string;
  priority: "high" | "medium" | "low";
  icon: Icon;
};

const QUICK_ACTIONS: QuickAction[] = [
  {
    href: "/dashboard/tickets/new",
    label: "New ticket",
    hint: "Log a request manually",
    priority: "high",
    icon: Plus,
  },
  {
    href: "/dashboard/chat",
    label: "Live chat inbox",
    hint: "Answer visitors in real time",
    priority: "high",
    icon: Chat,
  },
  {
    href: "/dashboard/tasks?new=1",
    label: "New task",
    hint: "Create, assign and track work",
    priority: "medium",
    icon: ListChecks,
  },
  {
    href: "/dashboard/customers",
    label: "Customers",
    hint: "Contacts and visitor insights",
    priority: "medium",
    icon: Users,
  },
  {
    href: "/dashboard/knowledge",
    label: "Knowledge base",
    hint: "Publish help articles",
    priority: "medium",
    icon: BookOpen,
  },
  {
    href: "/dashboard/workflows",
    label: "Workflows",
    hint: "Multi-step ticket automation",
    priority: "low",
    icon: FlowArrow,
  },
  {
    href: "/dashboard/analytics",
    label: "Analytics",
    hint: "SLA, CSAT and agent performance",
    priority: "low",
    icon: ChartBar,
  },
  {
    href: "/dashboard/reports",
    label: "Reports",
    hint: "Ticket, agent, chat and call reports",
    priority: "medium",
    icon: ChartBar,
  },
];

export default async function DashboardPage() {
  const actor = await requireActor();
  const canViewTickets = hasPermission(actor, "ticket.view");
  const canCreateTicket = hasPermission(actor, "ticket.create");
  const canViewTasks = hasPermission(actor, "task.view");
  const [stats, recent, taskStats] = await Promise.all([
    canViewTickets
      ? getStats(actor.tenantId, actor)
      : Promise.resolve({
          total: 0,
          open: 0,
          pending: 0,
          resolved: 0,
          closed: 0,
          unassigned: 0,
          breached: 0,
          atRisk: 0,
          avgFirstResponseMin: 0,
          avgResolutionMin: 0,
          csatAvg: 0,
          csatCount: 0,
          reopened: 0,
        }),
    canViewTickets
      ? listTickets(actor.tenantId, { limit: 6 }, actor)
      : Promise.resolve([]),
    canViewTasks ? getTaskStats(actor) : Promise.resolve(null),
  ]);

  const slaCompliance = stats.total
    ? Math.round(((stats.total - stats.breached) / stats.total) * 100)
    : 100;
  const resolutionRate =
    stats.total > 0 ? Math.round((stats.resolved / stats.total) * 100) : 0;
  const firstName = actor.name.trim().split(/\s+/)[0] || "there";
  const today = new Date().toLocaleDateString("en-NG", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome back, ${firstName}`}
        subtitle={`${today} · Here's what's happening across your support workspace.`}
        icon={<ShieldCheck className="h-5 w-5" />}
        action={
          canCreateTicket ? (
            <Button asChild variant="brand">
              <Link href="/dashboard/tickets/new" aria-label="Create new ticket">
                <Plus className="h-4 w-4" /> New ticket
              </Link>
            </Button>
          ) : undefined
        }
      />
      
      {/* Joined stats strip */}
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-divider shadow-xs sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title="Total tickets"
          value={stats.total}
          subtitle="all time"
          aria-label={`Total tickets: ${stats.total}`}
        />
        <StatCard
          title="Open"
          value={stats.open}
          subtitle={
            stats.unassigned
              ? `${stats.unassigned} unassigned`
              : "awaiting first reply"
          }
          aria-label={`Open tickets: ${stats.open}`}
        />
        <StatCard
          title="Pending"
          value={stats.pending}
          subtitle="waiting on customer"
          aria-label={`Pending tickets: ${stats.pending}`}
        />
        <StatCard
          title="Resolved"
          value={stats.resolved}
          subtitle={`${resolutionRate}% of all tickets`}
          aria-label={`Resolved tickets: ${stats.resolved}`}
        />
      </div>

      {/* Main grid: recent tickets + side stack */}
      <div className="grid items-start gap-6 lg:grid-cols-3">
        {/* Recent tickets */}
        <Card className="lg:col-span-2 overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-divider px-5 py-4 sm:px-6">
            <div>
              <p className="eyebrow text-[10px]">Conversations</p>
              <h3 className="mt-1 font-display text-[1.35rem] font-normal leading-tight tracking-[-0.01em]">
                Recent tickets
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Latest activity across every channel
              </p>
            </div>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-8 gap-1 rounded-full border border-border/80 bg-background px-3 text-xs text-foreground hover:border-brass/45 hover:bg-background hover:text-brass-text"
            >
              <Link href="/dashboard/tickets">
                View all <CaretRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            {recent.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No tickets yet"
                  description="Create your first ticket or submit one from the customer portal."
                  icon={<TicketIcon className="h-7 w-7" />}
                  action={
                    <Button asChild variant="brand">
                      <Link href="/dashboard/tickets/new">Create ticket</Link>
                    </Button>
                  }
                />
              </div>
            ) : (
              <div>
                {recent
                  .slice(0, 6)
                  .map(({ ticket, customerName, assigneeName }) => (
                    <TicketRow
                      key={ticket.id}
                      ticket={ticket}
                      customerName={customerName}
                      assigneeName={assigneeName}
                    />
                  ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Side stack */}
        <div className="space-y-6">
          {/* Performance */}
          <Card>
            <CardHeader className="flex flex-row items-center gap-2.5 space-y-0 px-5 py-4 sm:px-6">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-brass/35 bg-background text-brass-text">
                <Timer className="h-3.5 w-3.5" />
              </span>
              <div>
                <p className="eyebrow text-[10px]">Performance</p>
                <h3 className="mt-0.5 font-display text-[1.2rem] font-normal leading-tight tracking-[-0.01em]">
                  Support metrics
                </h3>
              </div>
            </CardHeader>
            <CardContent className="px-5 pb-5 pt-0">
              <dl className="grid grid-cols-3 divide-x divide-divider rounded-xl border border-border bg-card">
                <div className="min-w-0 px-2.5 py-3 sm:px-3">
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    First reply
                  </dt>
                  <dd className="mt-1 whitespace-nowrap text-[17px] font-semibold leading-tight tracking-tight tabular-nums">
                    {formatMinutes(stats.avgFirstResponseMin)}
                  </dd>
                </div>
                <div className="min-w-0 px-2.5 py-3 sm:px-3">
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Resolve
                  </dt>
                  <dd className="mt-1 whitespace-nowrap text-[17px] font-semibold leading-tight tracking-tight tabular-nums">
                    {formatMinutes(stats.avgResolutionMin)}
                  </dd>
                </div>
                <div className="min-w-0 px-2.5 py-3 sm:px-3">
                  <dt className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    <Star className="h-2.5 w-2.5 text-brass-text" /> CSAT
                  </dt>
                  <dd className="mt-1 whitespace-nowrap text-[17px] font-semibold leading-tight tracking-tight tabular-nums">
                    {stats.csatCount > 0 ? `${stats.csatAvg.toFixed(1)}` : " -"}
                  </dd>
                </div>
              </dl>

              <div className="mt-5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground">
                    SLA health
                  </p>
                  <p className="text-xs font-semibold tabular-nums">
                    {slaCompliance}%{" "}
                    <span className="font-normal text-muted-foreground">
                      compliant
                    </span>
                  </p>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-all duration-700 ${
                      slaCompliance >= 50 ? "bg-primary" : "bg-status-breached"
                    }`}
                    style={{
                      width: `${Math.min(Math.max(slaCompliance, 0), 100)}%`,
                    }}
                  />
                </div>
                <div className="mt-2.5 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${stats.breached > 0 ? "bg-status-breached" : "bg-status-resolved"}`}
                    />
                    {stats.breached} breached
                  </span>
                  <span>{stats.atRisk} at risk</span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Tasks summary */}
          {taskStats && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 px-5 py-4 sm:px-6">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-brass/35 bg-background text-brass-text">
                    <ListChecks className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="eyebrow text-[10px]">Work management</p>
                    <h3 className="mt-0.5 font-display text-[1.2rem] font-normal leading-tight tracking-[-0.01em]">
                      Tasks
                    </h3>
                  </div>
                </div>
                <Button
                  asChild
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1 rounded-full border border-border/80 bg-background px-3 text-xs text-foreground hover:border-brass/45 hover:bg-background hover:text-brass-text"
                >
                  <Link href="/dashboard/tasks">
                    View all <CaretRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent className="px-5 pb-5 pt-0 sm:px-6">
                <dl className="grid grid-cols-3 divide-x divide-divider rounded-xl border border-border bg-card">
                  <div className="min-w-0 px-3 py-3">
                    <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Active
                    </dt>
                    <dd className="mt-1 font-display text-[1.45rem] font-normal leading-none tabular-nums">
                      {taskStats.open +
                        taskStats.inProgress +
                        taskStats.blocked}
                    </dd>
                  </div>
                  <div className="min-w-0 px-3 py-3">
                    <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Mine
                    </dt>
                    <dd className="mt-1 font-display text-[1.45rem] font-normal leading-none tabular-nums">
                      {taskStats.mine}
                    </dd>
                  </div>
                  <div className="min-w-0 px-3 py-3">
                    <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Overdue
                    </dt>
                    <dd
                      className={cn(
                        "mt-1 font-display text-[1.45rem] font-normal leading-none tabular-nums",
                        taskStats.overdue > 0 && "text-destructive",
                      )}
                    >
                      {taskStats.overdue}
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-xs text-muted-foreground">
                  {taskStats.completed} completed · {taskStats.unassigned}{" "}
                  unassigned · {taskStats.dueToday} due today
                </p>
              </CardContent>
            </Card>
          )}

          {/* Quick actions */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 px-5 pb-3 pt-4 sm:px-6">
              <div>
                <p className="eyebrow text-[10px]">Shortcuts</p>
                <h3 className="mt-0.5 font-display text-[1.2rem] font-normal leading-tight tracking-[-0.01em]">
                  Quick actions
                </h3>
              </div>
            </CardHeader>
            <CardContent className="divide-y divide-divider p-0">
              {QUICK_ACTIONS.filter((a) =>
                a.href.startsWith("/dashboard/tasks") ? canViewTasks : true,
              ).map((a) => {
                const Icon = a.icon;
                return (
                  <Link
                    key={a.href}
                    href={a.href}
                    className={cn(
                      "group flex items-center gap-3 px-5 py-3 transition-colors hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 sm:px-6",
                      `priority-${a.priority}`,
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors",
                        a.priority === "high"
                          ? "border-brass/40 bg-background text-brass-text group-hover:bg-brass/10"
                          : "border-border bg-background text-muted-foreground group-hover:border-brass/35 group-hover:text-brass-text",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {a.label}
                      </span>
                      {a.hint && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {a.hint}
                        </span>
                      )}
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brass-text" />
                  </Link>
                );
              })}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
