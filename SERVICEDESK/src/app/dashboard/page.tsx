import Link from "next/link";
import { requireActor } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { getStats, listTickets } from "@/lib/services/tickets";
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
  MessageSquare,
  Users,
  ChevronRight,
  BookOpen,
  Timer,
  Star,
  ShieldCheck,
  ArrowUpRight,
  Workflow,
  BarChart3,
} from "lucide-react";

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
};

const QUICK_ACTIONS: QuickAction[] = [
  {
    href: "/dashboard/tickets/new",
    label: "New ticket",
    hint: "Log a request manually",
    priority: "high",
  },
  {
    href: "/dashboard/chat",
    label: "Live chat inbox",
    hint: "Answer visitors in real time",
    priority: "high",
  },
  {
    href: "/dashboard/customers",
    label: "Customers",
    hint: "Contacts and visitor insights",
    priority: "medium",
  },
  {
    href: "/dashboard/knowledge",
    label: "Knowledge base",
    hint: "Publish help articles",
    priority: "medium",
  },
  {
    href: "/dashboard/workflows",
    label: "Workflows",
    hint: "Multi-step ticket automation",
    priority: "low",
  },
  {
    href: "/dashboard/analytics",
    label: "Analytics",
    hint: "SLA, CSAT and agent performance",
    priority: "low",
  },
];

export default async function DashboardPage() {
  const actor = await requireActor();
  const canViewTickets = hasPermission(actor, "ticket.view");
  const canCreateTicket = hasPermission(actor, "ticket.create");
  const [stats, recent] = await Promise.all([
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
  ]);

  const slaCompliance = stats.total
    ? Math.round(((stats.total - stats.breached) / stats.total) * 100)
    : 100;
  const resolutionRate =
    stats.total > 0 ? Math.round((stats.resolved / stats.total) * 100) : 0;
  const firstName = actor.name.split("")[0];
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
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-divider sm:grid-cols-2 xl:grid-cols-4">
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
          <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-divider px-5 py-4">
            <div>
              <h3 className="text-[15px] font-semibold tracking-tight">
                Recent tickets
              </h3>
              <p className="text-xs text-muted-foreground">
                Latest activity across every channel
              </p>
            </div>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-8 gap-1 text-xs text-primary"
            >
              <Link href="/dashboard/tickets">
                View all <ChevronRight className="h-3.5 w-3.5" />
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
            <CardHeader className="flex flex-row items-center gap-2 space-y-0 px-5 py-4">
              <Timer className="h-4 w-4 text-primary" />
              <h3 className="text-[15px] font-semibold tracking-tight">
                Support metrics
              </h3>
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

          {/* Quick actions */}
          <Card>
            <CardHeader className="px-5 py-4">
              <h3 className="text-[15px] font-semibold tracking-tight">
                Quick actions
              </h3>
            </CardHeader>
            <CardContent className="grid gap-1.5 px-3 pb-3 pt-0">
              {QUICK_ACTIONS.map((a) => (
                <Link
                  key={a.href}
                  href={a.href}
                  className={cn(
                    "group flex items-center gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                    `priority-${a.priority}`,
                  )}
                >
                  <span className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-md",
                    a.priority === "high" ? "bg-primary-soft text-primary" : "bg-muted/60 text-muted-foreground",
                  )}>
                    <Plus className="h-4 w-4 shrink-0" />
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
                  <span className="absolute -bottom-0.5 -right-0.5 h-1 w-1 rounded-full bg-primary/20" />
                </Link>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
