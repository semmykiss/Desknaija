import Link from "next/link";
import { requireMonitorAccess } from "@/lib/authz/actor";
import { monitorChatScope } from "@/lib/authz/monitor";
import { listConversations } from "@/lib/services/chat";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PageHeader } from "@/components/page-header";
import { SilentMonitorNotice } from "@/components/monitor-notice";
import { MonitorLiveRefresh } from "@/components/monitor-live-refresh";
import {
  ArrowLeft,
  CaretRight,
  ChatCircleDots,
  Eye,
  MagnifyingGlass,
  X,
} from "@phosphor-icons/react/ssr";
import { formatRelative } from "@/lib/utils";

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

export default async function MonitorChatsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const actor = await requireMonitorAccess();
  const sp = await searchParams;
  const scope = await monitorChatScope(actor);

  const search = (sp.search ?? sp.q ?? "").trim();
  const status =
    sp.status && ["open", "pending", "resolved", "closed"].includes(sp.status)
      ? sp.status
      : "all";
  const filter =
    sp.filter === "missed" || sp.filter === "all" || sp.filter === "active"
      ? sp.filter
      : status === "resolved" || status === "closed"
        ? "all"
        : "active";

  const conversations = scope.all
    ? await listConversations({
        tenantId: actor.tenantId,
        status,
        search: search || undefined,
        missedOnly: filter === "missed",
        activeOnly: filter === "active",
        limit: 100,
      })
    : scope.assigneeIds.length > 0
      ? await listConversations({
          tenantId: actor.tenantId,
          status,
          search: search || undefined,
          missedOnly: filter === "missed",
          activeOnly: filter === "active",
          limit: 100,
          allowedAssigneeIds: scope.assigneeIds,
        })
      : [];

  const hasFilters =
    Boolean(search) || status !== "all" || filter !== "active";
  const scopeLabel = scope.all
    ? "Tenant-wide"
    : `${scope.assigneeIds.length} monitored agent${scope.assigneeIds.length === 1 ? "" : "s"}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Monitor live chats"
        subtitle="Observe ongoing conversations across agents in real time. Public replies are disabled; only staff-only internal notes are allowed. No typing, presence or read signals are sent."
        icon={<ChatCircleDots className="h-5 w-5" />}
        breadcrumb={[
          { label: "Supervisor Monitor", href: "/dashboard/monitor" },
          { label: "Live chats" },
        ]}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SilentMonitorNotice compact />
            <MonitorLiveRefresh
              streamUrl="/api/monitor/chats/stream"
              events={["monitor.refresh"]}
            />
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
          action="/dashboard/monitor/chats"
          className="space-y-3 p-3.5"
        >
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                name="search"
                defaultValue={search}
                placeholder="Search visitor name, email or session."
                aria-label="Search monitored conversations"
                className="bg-muted/30 pl-9"
              />
            </div>
            <Button type="submit" className="h-10 shrink-0 px-5">
              Apply
            </Button>
            {hasFilters && (
              <Link
                href="/dashboard/monitor/chats"
                className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" /> Reset
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:max-w-md">
            <div>
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                Status
              </p>
              <Select
                name="status"
                defaultValue={status}
                aria-label="Filter monitored conversations by status"
                className="h-9 w-full bg-muted/30 text-[13px]"
              >
                <option value="all">Any status</option>
                <option value="open">Open</option>
                <option value="pending">Pending</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </Select>
            </div>
            <div>
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                View
              </p>
              <Select
                name="filter"
                defaultValue={filter}
                aria-label="Filter monitored conversations by view"
                className="h-9 w-full bg-muted/30 text-[13px]"
              >
                <option value="active">Ongoing (open + pending)</option>
                <option value="all">All conversations</option>
                <option value="missed">With missed call</option>
              </Select>
            </div>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
          <p className="text-xs font-medium text-muted-foreground">
            {conversations.length} conversation
            {conversations.length === 1 ? "" : "s"} · {scopeLabel}
          </p>
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Eye className="h-3.5 w-3.5" aria-hidden="true" /> No public replies
          </span>
        </div>
        {conversations.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm font-medium text-foreground">
              No live chats found
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {scope.all || scope.assigneeIds.length > 0
                ? hasFilters
                  ? "Try clearing filters or check that conversations exist within your monitor scope."
                  : "No live chats are currently visible in your monitor scope."
                : "No active agents were found in your monitored groups or departments."}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {conversations.map((row) => (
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
                      {row.conversation.offline && (
                        <Badge variant="secondary" size="sm">
                          Offline message
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      <span>{row.conversation.subject ?? "No subject"}</span>
                      <span aria-hidden>·</span>
                      <span>{row.assigneeName ?? "Unassigned"}</span>
                      {row.ticketNumber ? (
                        <>
                          <span aria-hidden>·</span>
                          <span className="font-mono text-[11px]">
                            Ticket #{row.ticketNumber}
                          </span>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <Badge
                      variant={
                        STATUS_VARIANT[row.conversation.status] ?? "secondary"
                      }
                    >
                      {row.conversation.status}
                    </Badge>
                    <span className="text-[11px] text-muted-foreground">
                      {formatRelative(
                        row.conversation.lastMessageAt ??
                          row.conversation.createdAt,
                      )}
                    </span>
                  </div>
                  <CaretRight
                    className="mt-1 h-4 w-4 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-primary"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
