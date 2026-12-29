import Link from "next/link";
import { requireMonitorAccess } from "@/lib/authz/actor";
import { listMonitorTickets, listAgentOptions } from "@/lib/services/tickets";
import { listTicketStatuses } from "@/lib/services/ticket-statuses";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PageHeader } from "@/components/page-header";
import { SilentMonitorNotice } from "@/components/monitor-notice";
import {
  ArrowLeft,
  CaretRight,
  Eye,
  MagnifyingGlass,
  Ticket as TicketIcon,
  X,
} from "@phosphor-icons/react/ssr";
import {
  cn,
  formatRelative,
  PRIORITY_LABELS,
  CHANNEL_LABELS,
  ticketNumber,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

const SLA_LABELS: Record<string, string> = {
  on_track: "SLA on track",
  at_risk: "SLA at risk",
  breached: "SLA breached",
  met: "SLA met",
  paused: "SLA paused",
};

export default async function MonitorTicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const actor = await requireMonitorAccess();
  const sp = await searchParams;

  const filters = {
    queue: "all",
    search: sp.search ?? "",
    status: sp.status && sp.status !== "all" ? sp.status : "all",
    priority: sp.priority && sp.priority !== "all" ? sp.priority : "all",
    assigneeId:
      sp.assigneeId && sp.assigneeId !== "all" ? sp.assigneeId : "all",
    sort: sp.sort ?? "updated",
    limit: 300,
  };

  const [rows, statusRows, agentRows] = await Promise.all([
    listMonitorTickets(actor.tenantId, filters, actor),
    listTicketStatuses(actor.tenantId),
    listAgentOptions(actor.tenantId),
  ]);

  const statusByKey = new Map(statusRows.map((s) => [s.key, s]));
  const statusLabel = (key: string) =>
    statusByKey.get(key)?.label ??
    key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  const hasFilters =
    Boolean(filters.search) ||
    filters.status !== "all" ||
    filters.priority !== "all" ||
    filters.assigneeId !== "all" ||
    filters.sort !== "updated";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Monitor tickets"
        subtitle="Silent, read-only observation of tickets in your monitor scope for QA and training."
        icon={<TicketIcon className="h-5 w-5" />}
        breadcrumb={[
          { label: "Supervisor Monitor", href: "/dashboard/monitor" },
          { label: "Tickets" },
        ]}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SilentMonitorNotice compact />
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/monitor">
                <ArrowLeft className="h-3.5 w-3.5" /> Monitor home
              </Link>
            </Button>
          </div>
        }
      />

      <SilentMonitorNotice />

      <Card>
        <form
          method="GET"
          action="/dashboard/monitor/tickets"
          className="space-y-3 p-3.5"
        >
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                name="search"
                defaultValue={filters.search}
                placeholder="Search subject, number, customer or message text."
                aria-label="Search monitored tickets"
                className="bg-muted/30 pl-9"
              />
            </div>
            <Button type="submit" className="h-10 shrink-0 px-5">
              Apply
            </Button>
            {hasFilters && (
              <Link
                href="/dashboard/monitor/tickets"
                className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" /> Reset
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div>
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                Status
              </p>
              <Select
                name="status"
                defaultValue={filters.status}
                aria-label="Filter monitored tickets by status"
                className="h-9 w-full bg-muted/30 text-[13px]"
              >
                <option value="all">Any status</option>
                {statusRows.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                Priority
              </p>
              <Select
                name="priority"
                defaultValue={filters.priority}
                aria-label="Filter monitored tickets by priority"
                className="h-9 w-full bg-muted/30 text-[13px]"
              >
                <option value="all">Any priority</option>
                {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                Assignee
              </p>
              <Select
                name="assigneeId"
                defaultValue={filters.assigneeId}
                aria-label="Filter monitored tickets by assignee"
                className="h-9 w-full bg-muted/30 text-[13px]"
              >
                <option value="all">Anyone</option>
                <option value="unassigned">Unassigned</option>
                {agentRows.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                Sort
              </p>
              <Select
                name="sort"
                defaultValue={filters.sort}
                aria-label="Sort monitored tickets"
                className="h-9 w-full bg-muted/30 text-[13px]"
              >
                <option value="updated">Recently updated</option>
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="priority">Priority</option>
                <option value="due">Due date</option>
              </Select>
            </div>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
          <p className="text-xs font-medium text-muted-foreground">
            {rows.length} ticket{rows.length === 1 ? "" : "s"} in your monitor
            scope
          </p>
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Read-only
          </span>
        </div>
        {rows.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm font-medium text-foreground">
              No tickets found
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {hasFilters
                ? "Try clearing filters or check that tickets exist within your monitor scope."
                : "No tickets are currently visible in your monitor scope."}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {rows.map((row) => {
              const status = statusByKey.get(row.ticket.status);
              const sla: string = row.liveSla ?? row.ticket.slaStatus ?? "";
              return (
                <li key={row.ticket.id}>
                  <Link
                    href={`/dashboard/monitor/tickets/${row.ticket.id}`}
                    className="group flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-xs font-semibold text-primary ring-1 ring-inset ring-primary/10">
                      {(row.customerName ?? row.ticket.subject)
                        .charAt(0)
                        .toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 truncate text-sm font-medium text-foreground group-hover:text-primary">
                          {row.ticket.subject}
                        </p>
                        {sla && (
                          <span
                            className={cn(
                              "rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                              sla === "breached" &&
                                "border-status-breached/25 bg-status-breached-soft text-status-breached",
                              sla === "at_risk" &&
                                "border-status-pending/25 bg-status-pending-soft text-status-pending",
                              sla === "on_track" &&
                                "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
                              sla === "met" &&
                                "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
                              sla === "paused" &&
                                "border-border bg-muted text-muted-foreground",
                            )}
                          >
                            {SLA_LABELS[sla] ?? sla}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                        <span className="font-mono text-[11px]">
                          {ticketNumber(row.ticket.number)}
                        </span>
                        <span aria-hidden>·</span>
                        <span>
                          {row.customerName ??
                            row.customerEmail ??
                            "No customer"}
                        </span>
                        <span aria-hidden>·</span>
                        <span>
                          {CHANNEL_LABELS[row.ticket.channel] ??
                            row.ticket.channel}
                        </span>
                        <span aria-hidden>·</span>
                        <span>
                          {row.assigneeName ?? "Unassigned"}
                          {row.teamName ? ` · ${row.teamName}` : ""}
                          {row.departmentName ? ` · ${row.departmentName}` : ""}
                        </span>
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <Badge
                        variant={
                          status?.stage === "resolved"
                            ? "resolved"
                            : status?.stage === "pending"
                              ? "pending"
                              : status?.stage === "closed"
                                ? "secondary"
                                : "open"
                        }
                      >
                        {statusLabel(row.ticket.status)}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {PRIORITY_LABELS[row.ticket.priority] ??
                          row.ticket.priority}{" "}
                        · {formatRelative(row.ticket.updatedAt)}
                      </span>
                    </div>
                    <CaretRight
                      className="mt-1 h-4 w-4 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-primary"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
