import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { tickets, teams, tags, savedViews, departments } from "@/lib/db/schema";
import { and, eq, desc, isNull, sql } from "drizzle-orm";
import { listTickets, listAgents, resolveQueueFilters } from "@/lib/services/tickets";
import { listResources } from "@/lib/services/resources";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { TicketList } from "@/components/ticket-list";
import { SavedViews } from "@/components/saved-views";
import { SharedQueues } from "@/components/shared-queues";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { cn, QUEUE_LABELS, PRIORITY_LABELS, CHANNEL_LABELS, TICKET_TYPE_LABELS } from "@/lib/utils";
import { Plus, Inbox, Search, X } from "lucide-react";

export const dynamic = "force-dynamic";

const QUEUE_GROUPS: { label: string; items: readonly string[] }[] = [
  { label: "Queues", items: ["all", "mine", "unassigned"] },
  { label: "Status", items: ["open", "pending", "resolved", "closed"] },
  { label: "SLA", items: ["overdue", "at_risk"] },
];

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const actor = await requirePermission("ticket.view");
  const sp = await searchParams;
  const tenantId = actor.tenantId;

  const queue = sp.queue ?? (sp.status && sp.status !== "all" ? sp.status : "all");

  // Phase 1e: a shared queue provides base filters; explicit params override.
  const queueId = sp.queueId ?? null;
  const queueFilters = queueId ? await resolveQueueFilters(actor, queueId) : null;
  const merged: Record<string, string> = { ...(queueFilters ?? {}) };
  for (const [k, v] of Object.entries({
    priority: sp.priority, channel: sp.channel, type: sp.type,
    assigneeId: sp.assigneeId, tag: sp.tag, sort: sp.sort,
  })) {
    if (v && v !== "all") merged[k] = v;
  }

  const filters = {
    queue,
    priority: merged.priority ?? "all",
    channel: merged.channel ?? "all",
    type: merged.type ?? "all",
    assigneeId: merged.assigneeId ?? "all",
    tag: merged.tag ?? "all",
    departmentId: merged.departmentId ?? "all",
    search: sp.search ?? "",
    sort: merged.sort ?? "updated",
  };

  const [rows, agentRows, teamRows, tagRows, viewRows, sharedQueueRows, queueCounts] = await Promise.all([
    listTickets(tenantId, { ...filters, userId: actor.userId }, actor),
    listAgents(tenantId),
    db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.tenantId, tenantId)),
    listResources("tags", actor).then((rows) => rows.map((t: any) => ({ id: t.id as string, name: t.name as string, color: t.color as string }))),
    db.select().from(savedViews).where(and(eq(savedViews.tenantId, tenantId), eq(savedViews.userId, actor.userId))).orderBy(desc(savedViews.createdAt)),
    listResources("queues", actor).then((rows) => rows as any[]),
    db
      .select({
        all: sql<number>`count(*)::int`,
        mine: sql<number>`count(*) filter (where ${tickets.assigneeId} = ${actor.userId})::int`,
        unassigned: sql<number>`count(*) filter (where ${tickets.assigneeId} is null and ${tickets.status} in ('open','pending'))::int`,
        open: sql<number>`count(*) filter (where ${tickets.status} = 'open')::int`,
        pending: sql<number>`count(*) filter (where ${tickets.status} = 'pending')::int`,
        resolved: sql<number>`count(*) filter (where ${tickets.status} = 'resolved')::int`,
        closed: sql<number>`count(*) filter (where ${tickets.status} = 'closed')::int`,
        overdue: sql<number>`count(*) filter (where ${tickets.status} in ('open','pending') and (${tickets.dueAt} < now() or (${tickets.firstResponseAt} is null and ${tickets.firstResponseDueAt} < now())))::int`,
        at_risk: sql<number>`count(*) filter (where ${tickets.status} = 'open' and ${tickets.dueAt} >= now() and (${tickets.dueAt} - now()) <= (${tickets.dueAt} - ${tickets.createdAt}) / 4)::int`,
      })
      .from(tickets)
      .where(and(eq(tickets.tenantId, tenantId), visibleTicketSql(actor)))
      .then((r) => r[0]),
  ]);

  const currentFilters: Record<string, string> = {};
  for (const [k, v] of Object.entries(filters)) {
    if (v && v !== "all" && !(k === "sort" && v === "updated")) currentFilters[k] = v;
  }
  const hasActiveFilters = Object.keys(currentFilters).some((k) => k !== "queue") || (queue !== "all");

  const deptRows = await db
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .where(and(eq(departments.tenantId, tenantId), eq(departments.isActive, true)));

  const queueCount = (q: string): number | undefined => {
    if (!queueCounts) return undefined;
    const map: Record<string, number> = {
      all: queueCounts.all, mine: queueCounts.mine, unassigned: queueCounts.unassigned, open: queueCounts.open,
      pending: queueCounts.pending, resolved: queueCounts.resolved, closed: queueCounts.closed,
      overdue: queueCounts.overdue, at_risk: queueCounts.at_risk,
    };
    return map[q];
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tickets"
        subtitle={`${rows.length} ticket${rows.length === 1 ? "" : "s"} in this view`}
        action={
          hasPermission(actor, "ticket.create") ? (
            <Button asChild variant="brand" className="self-start sm:self-auto">
              <Link href="/dashboard/tickets/new"><Plus className="h-4 w-4" /> New ticket</Link>
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-5 lg:grid-cols-[14rem_minmax(0,1fr)]">
        {/* Queues + saved views */}
        <aside className="order-2 min-w-0 space-y-5 lg:order-1 lg:sticky lg:top-20 lg:self-start">
          <div className="hidden space-y-5 lg:block">
            {QUEUE_GROUPS.map((group) => (
              <div key={group.label}>
                <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group.label}</p>
                <div className="space-y-0.5">
                  {group.items.map((q) => {
                    const active = queue === q;
                    return (
                      <Link
                        key={q}
                        href={q === "all" ? "/dashboard/tickets" : `/dashboard/tickets?queue=${q}`}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-all",
                          active
                            ? "bg-primary/10 text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.15)]"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        )}
                      >
                        <span className="flex items-center gap-2.5">
                          {q === "overdue" && <span className="h-1.5 w-1.5 rounded-full bg-destructive" />}
                          {q === "at_risk" && <span className="h-1.5 w-1.5 rounded-full bg-warning" />}
                          {q === "unassigned" && <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/50" />}
                          {q === "open" && <span className="h-1.5 w-1.5 rounded-full bg-info" />}
                          {q === "pending" && <span className="h-1.5 w-1.5 rounded-full bg-warning" />}
                          {q === "resolved" && <span className="h-1.5 w-1.5 rounded-full bg-success" />}
                          {QUEUE_LABELS[q]}
                        </span>
                        {queueCount(q) !== undefined && (
                          <span className={cn("rounded-full px-1.5 py-0.5 text-[11px] tabular-nums", active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>
                            {queueCount(q)}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <SharedQueues
            queues={sharedQueueRows.map((q: any) => ({
              id: q.id, name: q.name, description: q.description ?? null,
              departmentId: q.departmentId ?? null, filters: q.filters ?? {}, isActive: q.isActive,
            }))}
            departments={deptRows}
            currentFilters={currentFilters}
            activeQueueId={queueId}
          />
          <SavedViews views={viewRows.map((v) => ({ id: v.id, name: v.name, filters: v.filters }))} currentFilters={currentFilters} />
        </aside>

        {/* Filters + list */}
        <div className="order-1 min-w-0 space-y-4 lg:order-2">
          {/* Mobile: compact horizontal queue switcher */}
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:hidden">
            {QUEUE_GROUPS.flatMap((g) => g.items).map((q) => {
              const active = queue === q;
              const count = queueCount(q);
              return (
                <Link
                  key={q}
                  href={q === "all" ? "/dashboard/tickets" : `/dashboard/tickets?queue=${q}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border/70 bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                >
                  {QUEUE_LABELS[q]}
                  {count !== undefined && (
                    <span className={cn("rounded-full px-1.5 text-[10px] tabular-nums", active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>
                      {count}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
          <Card className="shadow-sm">
            <form method="GET" action="/dashboard/tickets" className="flex flex-wrap items-center gap-2 p-3.5">
              <input type="hidden" name="queue" value={queue} />
              {queueId && <input type="hidden" name="queueId" value={queueId} />}
              <div className="relative min-w-[13rem] flex-1 basis-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  name="search"
                  defaultValue={filters.search}
                  placeholder="Search subject, #number or customer…"
                  aria-label="Search tickets"
                  className="h-9 bg-muted/30 pl-9"
                />
              </div>
              <Select name="priority" defaultValue={filters.priority} aria-label="Filter by priority" className="h-9 w-auto min-w-[8.5rem] flex-1 basis-36 bg-muted/30 text-[13px] lg:flex-none">
                <option value="all">Any priority</option>
                {Object.entries(PRIORITY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
              <Select name="channel" defaultValue={filters.channel} aria-label="Filter by channel" className="h-9 w-auto min-w-[8.5rem] flex-1 basis-36 bg-muted/30 text-[13px] lg:flex-none">
                <option value="all">Any channel</option>
                {Object.entries(CHANNEL_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
              <Select name="type" defaultValue={filters.type} aria-label="Filter by type" className="h-9 w-auto min-w-[8.5rem] flex-1 basis-36 bg-muted/30 text-[13px] lg:flex-none">
                <option value="all">Any type</option>
                {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
              <Select name="assigneeId" defaultValue={filters.assigneeId} aria-label="Filter by assignee" className="h-9 w-auto min-w-[8.5rem] flex-1 basis-36 bg-muted/30 text-[13px] lg:flex-none">
                <option value="all">Any assignee</option>
                <option value="unassigned">Unassigned</option>
                {agentRows.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
              <Select name="tag" defaultValue={filters.tag} aria-label="Filter by tag" className="h-9 w-auto min-w-[8.5rem] flex-1 basis-36 bg-muted/30 text-[13px] lg:flex-none">
                <option value="all">Any tag</option>
                {tagRows.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
              </Select>
              <Select name="sort" defaultValue={filters.sort} aria-label="Sort tickets" className="h-9 w-auto min-w-[8.5rem] flex-1 basis-36 bg-muted/30 text-[13px] lg:flex-none">
                <option value="updated">Recently updated</option>
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="priority">Priority</option>
                <option value="due">Due date</option>
              </Select>
              <Button type="submit" size="sm" className="h-9 px-4">Apply</Button>
              {hasActiveFilters && (
                <Link href="/dashboard/tickets" className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                  <X className="h-3.5 w-3.5" /> Reset
                </Link>
              )}
            </form>
          </Card>

          <Card className="overflow-hidden shadow-sm">
            {rows.length === 0 && !hasActiveFilters ? (
              <EmptyState
                title="No tickets yet"
                description="Create a ticket or submit one from the customer portal."
                icon={<Inbox className="h-6 w-6" />}
                action={
                  <Button asChild variant="brand">
                    <Link href="/dashboard/tickets/new">Create ticket</Link>
                  </Button>
                }
              />
            ) : (
              <TicketList
                rows={rows.map((r) => ({
                  ticket: r.ticket,
                  customerName: r.customerName,
                  customerEmail: r.customerEmail,
                  assigneeName: r.assigneeName,
                  teamName: r.teamName,
                  liveSla: r.liveSla,
                }))}
                agents={agentRows.map((a) => ({ id: a.id, name: a.name }))}
                teams={teamRows}
                tagNames={tagRows.map((t) => t.name)}
              />
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
