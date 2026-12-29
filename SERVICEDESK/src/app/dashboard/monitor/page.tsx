import Link from "next/link";
import { requireMonitorAccess } from "@/lib/authz/actor";
import { monitorChatScope } from "@/lib/authz/monitor";
import { listMonitorTickets } from "@/lib/services/tickets";
import { listConversations } from "@/lib/services/chat";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { SilentMonitorNotice } from "@/components/monitor-notice";
import { MonitorLiveRefresh } from "@/components/monitor-live-refresh";
import {
  ArrowRight,
  ChatCircleDots,
  Eye,
  Ticket,
  Users,
} from "@phosphor-icons/react/ssr";
import {
  formatRelative,
  PRIORITY_LABELS,
  ticketNumber,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

const STATUS_VARIANT: Record<
  string,
  "open" | "pending" | "resolved" | "secondary"
> = {
  open: "open",
  pending: "pending",
  resolved: "resolved",
  closed: "secondary",
};

export default async function SupervisorMonitorPage() {
  const actor = await requireMonitorAccess();

  const [ticketRows, scope] = await Promise.all([
    listMonitorTickets(
      actor.tenantId,
      { queue: "all", sort: "updated", limit: 300 },
      actor,
    ),
    monitorChatScope(actor),
  ]);

  // Landing view: ongoing (open + pending) live chats across every agent in
  // the supervisor's monitor scope. Closed history stays in Monitor live chats.
  const chatRows = scope.all
    ? await listConversations({
        tenantId: actor.tenantId,
        activeOnly: true,
        limit: 100,
      })
    : scope.assigneeIds.length > 0
      ? await listConversations({
          tenantId: actor.tenantId,
          activeOnly: true,
          limit: 100,
          allowedAssigneeIds: scope.assigneeIds,
        })
      : [];

  const scopeLabel = scope.all
    ? "Tenant-wide"
    : `${scope.assigneeIds.length} monitored agent${scope.assigneeIds.length === 1 ? "" : "s"}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Supervisor Monitor"
        subtitle="Monitor ongoing live chats across agents in real time. Public replies are disabled; leave staff-only internal notes for the handling agent."
        icon={<Eye className="h-5 w-5" />}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SilentMonitorNotice compact />
            <MonitorLiveRefresh
              streamUrl="/api/monitor/chats/stream"
              events={["monitor.refresh"]}
            />
          </div>
        }
      />

      <SilentMonitorNotice />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-normal text-foreground">
              <ChatCircleDots
                className="h-4 w-4 text-primary"
                aria-hidden="true"
              />
              Ongoing live chats
            </h2>
            <p className="text-xs text-muted-foreground">
              Open and pending conversations across all agents in your monitor
              scope.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
              {chatRows.length} ongoing
            </span>
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/monitor/chats">
                All live chats <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>

        {chatRows.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm font-medium text-foreground">
              No ongoing conversations right now
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              New live chats handled by agents in your monitor scope appear here
              automatically.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {chatRows.map((row) => (
              <li key={row.conversation.id}>
                <Link
                  href={`/dashboard/monitor/chats/${row.conversation.id}`}
                  className="group flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-xs font-semibold text-primary ring-1 ring-inset ring-primary/10">
                    {(row.visitorName ?? row.visitorEmail ?? "V")
                      .charAt(0)
                      .toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 truncate text-sm font-medium text-foreground group-hover:text-primary">
                        {row.visitorName ??
                          row.visitorEmail ??
                          "Visitor conversation"}
                      </p>
                      {row.ticketNumber ? (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          Ticket #{row.ticketNumber}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      <span>{row.conversation.subject ?? "No subject"}</span>
                      <span aria-hidden>·</span>
                      <span>{row.assigneeName ?? "Unassigned"}</span>
                      <span aria-hidden>·</span>
                      <span>
                        {formatRelative(
                          row.conversation.lastMessageAt ??
                            row.conversation.createdAt,
                        )}
                      </span>
                    </p>
                  </div>
                  <Badge
                    variant={
                      STATUS_VARIANT[row.conversation.status] ?? "secondary"
                    }
                    className="shrink-0"
                  >
                    {row.conversation.status}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Ongoing live chats
              </p>
              <p className="mt-1 font-display text-3xl font-normal tracking-tight text-foreground">
                {chatRows.length}
              </p>
            </div>
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-muted/30 text-primary">
              <ChatCircleDots className="h-5 w-5" aria-hidden="true" />
            </span>
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Visible tickets
              </p>
              <p className="mt-1 font-display text-3xl font-normal tracking-tight text-foreground">
                {ticketRows.length}
              </p>
            </div>
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-muted/30 text-primary">
              <Ticket className="h-5 w-5" aria-hidden="true" />
            </span>
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Monitor scope
              </p>
              <p className="mt-1 text-sm font-medium text-foreground">
                {scopeLabel}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Tickets use assignment scope; chats follow agents in those
                groups / departments.
              </p>
            </div>
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-muted/30 text-primary">
              <Users className="h-5 w-5" aria-hidden="true" />
            </span>
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-normal text-foreground">
              Ticket observation
            </h2>
            <p className="text-xs text-muted-foreground">
              Read-only timeline, customer context and ticket metadata.
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard/monitor/tickets">
              Open tickets <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
        {ticketRows.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
            No tickets are currently visible in your monitor scope.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-border/70">
            {ticketRows.slice(0, 5).map((row) => (
              <li key={row.ticket.id}>
                <Link
                  href={`/dashboard/monitor/tickets/${row.ticket.id}`}
                  className="flex items-center justify-between gap-3 py-2.5 text-sm transition-colors hover:text-primary"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {row.ticket.subject}
                    </span>
                    <span className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="tabular-nums">
                        {ticketNumber(row.ticket.number)}
                      </span>
                      <span aria-hidden>·</span>
                      <span className="truncate">
                        {row.assigneeName ?? "Unassigned"}
                      </span>
                      <span aria-hidden>·</span>
                      <span>{formatRelative(row.ticket.updatedAt)}</span>
                    </span>
                  </span>
                  <Badge variant="outline">
                    {PRIORITY_LABELS[row.ticket.priority] ??
                      row.ticket.priority}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
