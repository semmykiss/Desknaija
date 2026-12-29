import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMonitorAccess, isUuid } from "@/lib/authz/actor";
import { getMonitorTicket } from "@/lib/services/tickets";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { SilentMonitorNotice } from "@/components/monitor-notice";
import {
  ArrowLeft,
  ArrowClockwise,
  ChatCircleText,
  Clock,
  Eye,
  Lock,
  NotePencil,
  Paperclip,
  Ticket as TicketIcon,
  User,
} from "@phosphor-icons/react/ssr";
import {
  CHANNEL_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TICKET_TYPE_LABELS,
  formatDateTime,
  formatRelative,
  ticketNumber,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

const SLA_LABELS: Record<string, string> = {
  on_track: "On track",
  at_risk: "At risk",
  breached: "Breached",
  met: "SLA met",
  paused: "Paused",
};

function slaClass(status: string | null | undefined): string {
  return status === "breached"
    ? "bg-status-breached-soft text-status-breached border-status-breached/25"
    : status === "at_risk"
      ? "bg-status-pending-soft text-status-pending border-status-pending/25"
      : status === "on_track" || status === "met"
        ? "bg-status-resolved-soft text-status-resolved border-status-resolved/25"
        : "bg-muted text-muted-foreground border-border";
}

export default async function MonitorTicketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requireMonitorAccess();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const data = await getMonitorTicket(actor.tenantId, id, actor);
  if (!data) notFound();

  const {
    ticket,
    customer,
    assigneeName,
    teamName,
    departmentName,
    messages,
    events,
    followers,
    liveSla,
  } = data;

  const timeline = [
    ...messages.map((message) => ({
      kind: "message" as const,
      at: new Date(message.createdAt),
      message,
    })),
    ...events.map((event) => ({
      kind: "event" as const,
      at: new Date(event.createdAt),
      event,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const sla = liveSla ?? ticket.slaStatus;

  return (
    <div className="space-y-5">
      <PageHeader
        title={ticket.subject}
        subtitle={`${ticketNumber(ticket.number)} · observed read-only for QA and training`}
        icon={<TicketIcon className="h-5 w-5" />}
        breadcrumb={[
          { label: "Supervisor Monitor", href: "/dashboard/monitor" },
          { label: "Tickets", href: "/dashboard/monitor/tickets" },
          { label: ticketNumber(ticket.number) },
        ]}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SilentMonitorNotice compact />
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/monitor/tickets">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to tickets
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/monitor/tickets/${ticket.id}`}>
                <ArrowClockwise className="h-3.5 w-3.5" /> Refresh
              </Link>
            </Button>
          </div>
        }
      />

      <SilentMonitorNotice />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          <Card className="p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge
                variant={
                  ticket.status === "resolved"
                    ? "resolved"
                    : ticket.status === "pending"
                      ? "pending"
                      : ticket.status === "closed"
                        ? "secondary"
                        : "open"
                }
              >
                {STATUS_LABELS[ticket.status] ?? ticket.status}
              </Badge>
              <Badge variant="outline">
                {PRIORITY_LABELS[ticket.priority] ?? ticket.priority}
              </Badge>
              <Badge variant="outline">
                {CHANNEL_LABELS[ticket.channel] ?? ticket.channel}
              </Badge>
              <span
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${slaClass(sla)}`}
              >
                <Clock className="h-3 w-3" aria-hidden="true" />
                {SLA_LABELS[sla] ?? sla}
              </span>
              <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Read-only
                observation
              </span>
            </div>

            <dl className="grid gap-x-5 gap-y-2.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Customer</dt>
                <dd className="mt-0.5 break-words font-medium text-foreground">
                  {customer?.name ?? "No customer"}
                  {customer?.email ? (
                    <span className="block font-normal text-muted-foreground">
                      {customer.email}
                    </span>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Assigned agent</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {assigneeName ?? "Unassigned"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Group / Department</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {teamName ?? "No group"} · {departmentName ?? "No department"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Ticket type</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {TICKET_TYPE_LABELS[ticket.type] ?? ticket.type}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Created</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {formatDateTime(ticket.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Last updated</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {formatDateTime(ticket.updatedAt)}
                </dd>
              </div>
            </dl>

            {(ticket.tags?.length ?? 0) > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-3">
                <span className="text-[11px] text-muted-foreground">Tags</span>
                {ticket.tags.map((tag) => (
                  <Badge key={tag} variant="secondary" size="sm">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
              <div>
                <h2 className="font-display text-lg font-normal text-foreground">
                  Conversation & activity
                </h2>
                <p className="text-xs text-muted-foreground">
                  {messages.length} message{messages.length === 1 ? "" : "s"} ·{" "}
                  {events.length} event{events.length === 1 ? "" : "s"}
                </p>
              </div>
              <ChatCircleText
                className="h-5 w-5 text-muted-foreground/70"
                aria-hidden="true"
              />
            </div>

            {timeline.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                No messages or activity recorded yet.
              </p>
            ) : (
              <ol className="divide-y divide-border/60">
                {timeline.map((item) =>
                  item.kind === "message" ? (
                    <li
                      key={`m-${item.message.id}`}
                      className="flex gap-3 px-4 py-3.5"
                    >
                      <span
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                          item.message.isInternal
                            ? "bg-status-pending-soft text-status-pending"
                            : item.message.authorType === "agent"
                              ? "bg-primary/10 text-primary"
                              : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {item.message.isInternal ? (
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          (item.message.authorName || "?")
                            .charAt(0)
                            .toUpperCase()
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-xs font-semibold text-foreground">
                            {item.message.authorName}
                          </span>
                          <Badge
                            variant={
                              item.message.isInternal
                                ? "warning"
                                : item.message.authorType === "agent"
                                  ? "outline"
                                  : "secondary"
                            }
                            size="sm"
                          >
                            {item.message.isInternal
                              ? "Internal note"
                              : item.message.authorType === "agent"
                                ? "Agent"
                                : item.message.authorType === "customer"
                                  ? "Customer"
                                  : "System"}
                          </Badge>
                          <span
                            className="text-[11px] text-muted-foreground"
                            title={formatDateTime(item.message.createdAt)}
                          >
                            {formatRelative(item.message.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                          {item.message.body}
                        </p>
                        {item.message.attachments &&
                          item.message.attachments.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {item.message.attachments.map((att, i) => (
                                <span
                                  key={`${att.name}-${i}`}
                                  className="inline-flex items-center gap-1 rounded border border-border bg-muted/30 px-2 py-0.5 text-[11px] text-muted-foreground"
                                >
                                  <Paperclip
                                    className="h-3 w-3"
                                    aria-hidden="true"
                                  />
                                  {att.name}
                                </span>
                              ))}
                            </div>
                          )}
                      </div>
                    </li>
                  ) : (
                    <li
                      key={`e-${item.event.id}`}
                      className="flex items-start gap-2 px-4 py-2.5 text-xs text-muted-foreground"
                    >
                      <NotePencil
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/60"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        {item.event.actorName ? (
                          <span className="font-medium text-foreground">
                            {item.event.actorName}{" "}
                          </span>
                        ) : null}
                        {item.event.message}
                      </span>
                      <span
                        className="shrink-0 text-[11px]"
                        title={formatDateTime(item.event.createdAt)}
                      >
                        {formatRelative(item.event.createdAt)}
                      </span>
                    </li>
                  ),
                )}
              </ol>
            )}
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className="p-4">
            <h2 className="font-display text-base font-normal text-foreground">
              Observation details
            </h2>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Ticket</dt>
                <dd className="text-right font-mono text-[11px] text-foreground">
                  {ticketNumber(ticket.number)}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Reopens</dt>
                <dd className="text-right font-medium text-foreground">
                  {ticket.reopenedCount ?? 0}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">First response</dt>
                <dd className="text-right font-medium text-foreground">
                  {ticket.firstResponseAt
                    ? formatRelative(ticket.firstResponseAt)
                    : "Not yet"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Resolution due</dt>
                <dd className="text-right font-medium text-foreground">
                  {ticket.dueAt ? formatDateTime(ticket.dueAt) : "None"}
                </dd>
              </div>
              {ticket.requesterEmail && (
                <div>
                  <dt className="text-muted-foreground">Requester email</dt>
                  <dd className="mt-0.5 break-words font-medium text-foreground">
                    {ticket.requesterEmail}
                  </dd>
                </div>
              )}
            </dl>
          </Card>

          <Card className="p-4">
            <h2 className="flex items-center gap-2 font-display text-base font-normal text-foreground">
              <User className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Followers
            </h2>
            {followers.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                No followers on this ticket.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5 text-xs text-foreground">
                {followers.map((follower) => (
                  <li key={follower.id}>{follower.name}</li>
                ))}
              </ul>
            )}
          </Card>

          <div className="rounded-xl border border-dashed border-border px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
            This view never marks the ticket read, notifies the agent or
            customer, or changes any ticket data. Use it only for quality
            assurance and training development.
          </div>
        </aside>
      </div>
    </div>
  );
}
