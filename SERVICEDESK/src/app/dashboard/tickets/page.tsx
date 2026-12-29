import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { tickets, teams, tags, savedViews, departments } from "@/lib/db/schema";
import { and, eq, desc, isNull, sql } from "drizzle-orm";
import {
  listTickets,
  listAgentOptions,
  resolveQueueFilters,
} from "@/lib/services/tickets";
import { listTicketStatuses } from "@/lib/services/ticket-statuses";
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
import {
  cn,
  QUEUE_LABELS,
  PRIORITY_LABELS,
  CHANNEL_LABELS,
  TICKET_TYPE_LABELS,
} from "@/lib/utils";
import {
  Plus,
  Tray,
  MagnifyingGlass,
  X,
} from "@phosphor-icons/react/ssr";

export const dynamic = "force-dynamic";

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const actor = await requirePermission("ticket.view");
  const sp = await searchParams;
  const tenantId = actor.tenantId;

  const statusRows = await listTicketStatuses(tenantId);
  const statusByKey = new Map(statusRows.map((s) => [s.key, s]));
  const keysForStages = (...stages: string[]) =>
    statusRows.filter((s) => stages.includes(s.stage)).map((s) => s.key);
  const openKeys = keysForStages("open");
  const activeKeys = keysForStages("open", "pending");
  const resolvedKeys = keysForStages("resolved");
  const closedKeys = keysForStages("closed");
  const defaultStatusKey = statusRows.find((s) => s.isDefault)?.key ?? "open";
  const queue =
    sp.queue ??
    (sp.status && sp.status !== "all" ? sp.status : defaultStatusKey);
  const QUEUE_GROUPS: { label: string; items: string[] }[] = [
    { label: "Queues", items: ["all", "mine", "unassigned"] },
    {
      label: "Status",
      items: statusRows.filter((s) => s.isActive).map((s) => s.key),
    },
    { label: "SLA", items: ["overdue", "at_risk"] },
  ];
  const queueLabel = (q: string) =>
    statusByKey.get(q)?.label ?? QUEUE_LABELS[q] ?? q;
  const nonEmpty = (keys: string[]) => (keys.length ? keys : ["__none__"]);

  // a shared queue provides base filters; explicit params override.
  const queueId = sp.queueId ?? null;
  const queueFilters = queueId
    ? await resolveQueueFilters(actor, queueId)
    : null;
  const merged: Record<string, string> = { ...(queueFilters ?? {}) };
  for (const [k, v] of Object.entries({
    priority: sp.priority,
    channel: sp.channel,
    type: sp.type,
    assigneeId: sp.assigneeId,
    tag: sp.tag,
    sort: sp.sort,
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

  const [
    rows,
    agentRows,
    teamRows,
    tagRows,
    viewRows,
    sharedQueueRows,
    queueCounts,
    statusCountRows,
    deptRows,
  ] = await Promise.all([
    listTickets(tenantId, { ...filters, userId: actor.userId }, actor),
    listAgentOptions(tenantId),
    db
      .select({ id: teams.id, name: teams.name })
      .from(teams)
      .where(eq(teams.tenantId, tenantId)),
    listResources("tags", actor).then((rows) =>
      rows.map((t: any) => ({
        id: t.id as string,
        name: t.name as string,
        color: t.color as string,
      })),
    ),
    db
      .select()
      .from(savedViews)
      .where(
        and(
          eq(savedViews.tenantId, tenantId),
          eq(savedViews.userId, actor.userId),
        ),
      )
      .orderBy(desc(savedViews.createdAt)),
    listResources("queues", actor).then((rows) => rows as any[]),
    db
      .select({
        all: sql<number>`count(*)::int`,
        mine: sql<number>`count(*) filter (where ${tickets.assigneeId} = ${actor.userId})::int`,
        unassigned: sql<number>`count(*) filter (where ${tickets.assigneeId} is null and ${tickets.status} in (${sql.join(
          nonEmpty(activeKeys).map((k) => sql`${k}`),
          sql`, `,
        )}))::int`,
        overdue: sql<number>`count(*) filter (where ${tickets.status} in (${sql.join(
          nonEmpty(activeKeys).map((k) => sql`${k}`),
          sql`, `,
        )}) and (${tickets.dueAt} < now() or (${tickets.firstResponseAt} is null and ${tickets.firstResponseDueAt} < now())))::int`,
        at_risk: sql<number>`count(*) filter (where ${tickets.status} in (${sql.join(
          nonEmpty(openKeys).map((k) => sql`${k}`),
          sql`, `,
        )}) and ${tickets.dueAt} >= now() and (${tickets.dueAt} - now()) <= (${tickets.dueAt} - ${tickets.createdAt}) / 4)::int`,
      })
      .from(tickets)
      .where(and(eq(tickets.tenantId, tenantId), visibleTicketSql(actor)))
      .then((r) => r[0]),
    db
      .select({ status: tickets.status, count: sql<number>`count(*)::int` })
      .from(tickets)
      .where(and(eq(tickets.tenantId, tenantId), visibleTicketSql(actor)))
      .groupBy(tickets.status),
    db
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .where(
        and(eq(departments.tenantId, tenantId), eq(departments.isActive, true)),
      ),
  ]);

  const currentFilters: Record<string, string> = {};
  for (const [k, v] of Object.entries(filters)) {
    if (v && v !== "all" && !(k === "sort" && v === "updated"))
      currentFilters[k] = v;
  }
  const hasActiveFilters =
    Object.keys(currentFilters).some((k) => k !== "queue") || queue !== "all";

  const statusCountByKey = new Map(
    statusCountRows.map((r) => [r.status, Number(r.count)]),
  );
  const stageKeySets: Record<string, string[]> = {
    open: openKeys,
    pending: keysForStages("pending"),
    resolved: resolvedKeys,
    closed: closedKeys,
  };
  const queueCount = (q: string): number | undefined => {
    if (!queueCounts) return undefined;
    const base: Record<string, number> = {
      all: queueCounts.all,
      mine: queueCounts.mine,
      unassigned: queueCounts.unassigned,
      overdue: queueCounts.overdue,
      at_risk: queueCounts.at_risk,
    };
    if (q in base) return base[q];
    if (statusByKey.has(q)) return statusCountByKey.get(q) ?? 0;
    if (stageKeySets[q])
      return stageKeySets[q].reduce(
        (sum, k) => sum + (statusCountByKey.get(k) ?? 0),
        0,
      );
    return undefined;
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tickets"
        subtitle={`${rows.length} ticket${rows.length === 1 ? "" : "s"} in this view`}
        action={
          hasPermission(actor, "ticket.create") ? (
            <Button asChild variant="brand" className="self-start sm:self-auto">
              <Link href="/dashboard/tickets/new" aria-label="Create new ticket">
                <Plus className="h-4 w-4" /> New ticket
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-5 xl:grid-cols-[16rem_minmax(0,1fr)]">
        {/* Queues + saved views */}
        <aside className="order-2 min-w-0 xl:order-1 xl:sticky xl:top-20 xl:self-start">
          <Card className="hidden p-3.5 xl:block">
            {QUEUE_GROUPS.map((group, gi) => (
              <div
                key={group.label}
                className={cn(gi > 0 && "mt-4 border-t border-border/70 pt-4")}
              >
                <p className="mb-1.5 px-2 text-xs font-medium text-muted-foreground">
                  {group.label}
                </p>
                <div className="space-y-0.5">
                  {group.items.map((q) => {
                    const active = queue === q;
                    const count = queueCount(q);
                    return (
                      <a
                        key={q}
                        href={
                          q === "all"
                            ? "/dashboard/tickets?queue=all"
                            : `/dashboard/tickets?queue=${q}`
                        }
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors",
                          active
                            ? "bg-primary/10 font-medium text-primary"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        <span className="flex w-1.5 shrink-0 justify-center">
                          {(q === "overdue" ||
                            q === "at_risk" ||
                            q === "unassigned" ||
                            statusByKey.has(q)) && (
                            <span
                              className={cn(
                                "block h-1.5 w-1.5 rounded-full",
                                q === "overdue" && "bg-destructive",
                                q === "at_risk" && "bg-warning",
                                q === "unassigned" && "bg-muted-foreground/50",
                              )}
                              style={
                                statusByKey.has(q)
                                  ? {
                                      backgroundColor:
                                        statusByKey.get(q)!.color,
                                    }
                                  : undefined
                              }
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {queueLabel(q)}
                        </span>
                        {count !== undefined && (
                          <span
                            className={cn(
                              "tabular-nums text-[11px]",
                              active
                                ? "text-primary/80"
                                : "text-muted-foreground/70",
                            )}
                          >
                            {count}
                          </span>
                        )}
                      </a>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="mt-4 border-t border-border/70 pt-4">
              <SharedQueues
                queues={sharedQueueRows.map((q: any) => ({
                  id: q.id,
                  name: q.name,
                  description: q.description ?? null,
                  departmentId: q.departmentId ?? null,
                  filters: q.filters ?? {},
                  isActive: q.isActive,
                }))}
                departments={deptRows}
                currentFilters={currentFilters}
                activeQueueId={queueId}
              />
            </div>
            <div className="mt-4 border-t border-border/70 pt-4">
              <SavedViews
                views={viewRows.map((v) => ({
                  id: v.id,
                  name: v.name,
                  filters: v.filters,
                }))}
                currentFilters={currentFilters}
              />
            </div>
          </Card>
          <div className="space-y-4 xl:hidden">
            <SharedQueues
              queues={sharedQueueRows.map((q: any) => ({
                id: q.id,
                name: q.name,
                description: q.description ?? null,
                departmentId: q.departmentId ?? null,
                filters: q.filters ?? {},
                isActive: q.isActive,
              }))}
              departments={deptRows}
              currentFilters={currentFilters}
              activeQueueId={queueId}
            />
            <SavedViews
              views={viewRows.map((v) => ({
                id: v.id,
                name: v.name,
                filters: v.filters,
              }))}
              currentFilters={currentFilters}
            />
          </div>
        </aside>

        {/* Filters + list */}
        <div className="order-1 flex min-w-0 flex-col gap-4 xl:order-2">
          {/* Compact horizontal queue switcher below xl */}
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 xl:hidden">
            {QUEUE_GROUPS.flatMap((g) => g.items).map((q) => {
              const active = queue === q;
              const count = queueCount(q);
              return (
                <a
                  key={q}
                  href={
                    q === "all"
                      ? "/dashboard/tickets?queue=all"
                      : `/dashboard/tickets?queue=${q}`
                  }
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border/70 bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  {queueLabel(q)}
                  {active && count !== undefined && (
                    <span className="tabular-nums text-[10px] text-primary/80">
                      {count}
                    </span>
                  )}
                  <span className="sr-only">
                    {active ? "Active queue" : "Queue"}
                  </span>
                </a>
              );
            })}
          </div>
          <Card className="">
            <form
              method="GET"
              action="/dashboard/tickets"
              className="space-y-3 p-3.5"
            >
              <input type="hidden" name="queue" value={queue} />
              {queueId && (
                <input type="hidden" name="queueId" value={queueId} />
              )}
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    name="search"
                    defaultValue={filters.search}
                    placeholder="Search subject, number or customer."
                    aria-label="Search tickets"
                    className="bg-muted/30 pl-9"
                  />
                </div>
                <Button type="submit" className="h-10 shrink-0 px-5">
                  Apply
                </Button>
                {hasActiveFilters && (
                  <a
                    href="/dashboard/tickets"
                    className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" /> Reset
                  </a>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 min-[1400px]:grid-cols-6">
                <div>
                  <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                    Priority
                  </p>
                  <Select
                    name="priority"
                    defaultValue={filters.priority}
                    aria-label="Filter tickets by priority"
                    className="h-9 w-full bg-muted/30 text-[13px]"
                  >
                    <option value="all">Any priority</option>
                    {Object.entries(PRIORITY_LABELS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                    Channel
                  </p>
                  <Select
                    name="channel"
                    defaultValue={filters.channel}
                    aria-label="Filter tickets by channel"
                    className="h-9 w-full bg-muted/30 text-[13px]"
                  >
                    <option value="all">Any channel</option>
                    {Object.entries(CHANNEL_LABELS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                    Type
                  </p>
                  <Select
                    name="type"
                    defaultValue={filters.type}
                    aria-label="Filter tickets by type"
                    className="h-9 w-full bg-muted/30 text-[13px]"
                  >
                    <option value="all">Any type</option>
                    {Object.entries(TICKET_TYPE_LABELS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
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
                    aria-label="Filter tickets by assignee"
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
                    Tag
                  </p>
                  <Select
                    name="tag"
                    defaultValue={filters.tag}
                    aria-label="Filter tickets by tag"
                    className="h-9 w-full bg-muted/30 text-[13px]"
                  >
                    <option value="all">Any tag</option>
                    {tagRows.map((t) => (
                      <option key={t.id} value={t.name}>
                        {t.name}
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
                    aria-label="Sort tickets by"
                    className="h-9 w-full bg-muted/30 text-[13px]"
                  >
                    <option value="updated">Updated</option>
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
            {rows.length === 0 && !hasActiveFilters ? (
              <EmptyState
                title="No tickets yet"
                description="Create a ticket or submit one from the customer portal."
                icon={<Tray className="h-6 w-6" />}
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
