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
import { TicketList } from "@/components/ticket-list";
import { SavedViews } from "@/components/saved-views";
import { SharedQueues } from "@/components/shared-queues";
import { PageHeader } from "@/components/page-header";
import { cn, QUEUE_LABELS, PRIORITY_LABELS, CHANNEL_LABELS, TICKET_TYPE_LABELS } from "@/lib/utils";
import { Plus, Inbox, Search, X } from "lucide-react";

export const dynamic = "force-dynamic";

const QUEUES = ["all", "mine", "unassigned", "open", "pending", "resolved", "closed", "overdue", "at_risk"] as const;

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
            <Button asChild className="gradient-brand self-start sm:self-auto">
              <Link href="/dashboard/tickets/new"><Plus className="h-4 w-4" /> New ticket</Link>
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-5 lg:grid-cols-[14rem_minmax(0,1fr)]">
        {/* Queues + saved views */}
        <aside className="space-y-5">
          <div>
            <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Queues</p>
            <div className="space-y-0.5">
              {QUEUES.map((q) => {
                const active = queue === q;
                return (
                  <Link
                    key={q}
                    href={q === "all" ? "/dashboard/tickets" : `/dashboard/tickets?queue=${q}`}
                    className={cn(
                      "flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-all",
                      active ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    )}
                  >
                    <span className="flex items-center gap-2">
                      {q === "overdue" && <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />}
                      {q === "at_risk" && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
                      {q === "unassigned" && <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />}
                      {QUEUE_LABELS[q]}
                    </span>
                    {queueCount(q) !== undefined && (
                      <span className={cn("rounded-full px-1.5 py-0.5 text-[11px]", active ? "bg-white/20" : "bg-secondary text-slate-500")}>
                        {queueCount(q)}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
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
        <div className="min-w-0 space-y-4">
          <Card className="shadow-sm">
            <form method="GET" action="/dashboard/tickets" className="flex flex-wrap items-end gap-2 p-4">
              <input type="hidden" name="queue" value={queue} />
              {queueId && <input type="hidden" name="queueId" value={queueId} />}
              <div className="relative min-w-[14rem] flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  name="search"
                  defaultValue={filters.search}
                  placeholder="Search subject, #number or customer…"
                  className="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                />
              </div>
              <select name="priority" defaultValue={filters.priority} className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1">
                <option value="all">Any priority</option>
                {Object.entries(PRIORITY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <select name="channel" defaultValue={filters.channel} className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1">
                <option value="all">Any channel</option>
                {Object.entries(CHANNEL_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <select name="type" defaultValue={filters.type} className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1">
                <option value="all">Any type</option>
                {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <select name="assigneeId" defaultValue={filters.assigneeId} className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1">
                <option value="all">Any assignee</option>
                <option value="unassigned">Unassigned</option>
                {agentRows.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <select name="tag" defaultValue={filters.tag} className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1">
                <option value="all">Any tag</option>
                {tagRows.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
              </select>
              <select name="sort" defaultValue={filters.sort} className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1">
                <option value="updated">Recently updated</option>
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="priority">Priority</option>
                <option value="due">Due date</option>
              </select>
              <Button type="submit" size="sm" variant="outline" className="h-9">Apply</Button>
              {hasActiveFilters && (
                <Link href="/dashboard/tickets" className="inline-flex h-9 items-center gap-1 px-2 text-xs text-muted-foreground hover:text-foreground transition-colors">
                  <X className="h-3.5 w-3.5" /> Reset
                </Link>
              )}
            </form>
          </Card>

          <Card className="overflow-hidden shadow-sm">
            {rows.length === 0 && !hasActiveFilters ? (
              <div className="flex flex-col items-center justify-center gap-3 p-12 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-secondary text-muted-foreground">
                  <Inbox className="h-7 w-7" />
                </div>
                <p className="font-medium">No tickets yet</p>
                <p className="max-w-sm text-sm text-muted-foreground">Create a ticket or submit one from the customer portal.</p>
                <Button asChild className="mt-4 gradient-brand">
                  <Link href="/dashboard/tickets/new">Create ticket</Link>
                </Button>
              </div>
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
