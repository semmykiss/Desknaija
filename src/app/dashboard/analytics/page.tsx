import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { sql } from "drizzle-orm";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { cn, CHANNEL_LABELS, PRIORITY_LABELS, TICKET_TYPE_LABELS, formatDuration } from "@/lib/utils";
import { Clock, CheckCircle2, TrendingUp, Star, RefreshCw, Inbox, BarChart3, Users, Flame, AlertTriangle } from "lucide-react";

export const dynamic = "force-dynamic";

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

type Row = Record<string, any>;

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const actor = await requirePermission("report.view");
  const sp = await searchParams;
  const days = [7, 30, 90].includes(Number(sp.range)) ? Number(sp.range) : 30;
  const tenantId = actor.tenantId;
  const visible = visibleTicketSql(actor);
  const since = new Date(Date.now() - days * 24 * 3600_000);
  const prevSince = new Date(Date.now() - 2 * days * 24 * 3600_000);

  const [summaryRows, prevRows, trendRows, channelRows, priorityRows, typeRows, agentRows, csatRows] = await Promise.all([
    db.execute(sql`
      select
        count(*)::int as total,
        count(*) filter (where status in ('resolved','closed'))::int as resolved,
        count(*) filter (where status in ('open','pending'))::int as active,
        coalesce(avg(extract(epoch from (first_response_at - created_at))/60) filter (where first_response_at is not null), 0)::float as avg_fr,
        coalesce(avg(extract(epoch from (resolved_at - created_at))/60) filter (where resolved_at is not null), 0)::float as avg_res,
        coalesce(avg(satisfaction_score), 0)::float as csat_avg,
        count(satisfaction_score)::int as csat_count,
        coalesce(sum(reopened_count), 0)::int as reopened,
        count(*) filter (where (resolved_at is not null and due_at is not null and resolved_at > due_at) or (status in ('open','pending') and due_at is not null and now() > due_at))::int as breached,
        count(*) filter (where resolved_at is not null and (due_at is null or resolved_at <= due_at))::int as resolved_on_time
      from tickets where tenant_id = ${tenantId} and created_at >= ${since.toISOString()}::timestamptz and ${visible}
    `),
    db.execute(sql`
      select count(*)::int as total, count(*) filter (where status in ('resolved','closed'))::int as resolved
      from tickets where tenant_id = ${tenantId} and created_at >= ${prevSince.toISOString()}::timestamptz and created_at < ${since.toISOString()}::timestamptz and ${visible}
    `),
    db.execute(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from tickets where tickets.tenant_id = ${tenantId} and date_trunc('day', tickets.created_at) = d.day and ${visible}) as created,
        (select count(*)::int from tickets where tickets.tenant_id = ${tenantId} and tickets.resolved_at is not null and date_trunc('day', tickets.resolved_at) = d.day and ${visible}) as resolved
      from generate_series(date_trunc('day', ${since.toISOString()}::timestamptz), date_trunc('day', now()), interval '1 day') as d(day)
      order by d.day
    `),
    db.execute(sql`select channel, count(*)::int as n from tickets where tenant_id = ${tenantId} and created_at >= ${since.toISOString()}::timestamptz and ${visible} group by channel order by n desc`),
    db.execute(sql`select priority, count(*)::int as n from tickets where tenant_id = ${tenantId} and created_at >= ${since.toISOString()}::timestamptz and ${visible} group by priority order by n desc`),
    db.execute(sql`select type, count(*)::int as n from tickets where tenant_id = ${tenantId} and created_at >= ${since.toISOString()}::timestamptz and ${visible} group by type order by n desc`),
    db.execute(sql`
      select u.id, u.name, u.title, u.availability,
        count(tickets.id)::int as assigned,
        count(tickets.id) filter (where tickets.status in ('resolved','closed'))::int as resolved,
        coalesce(avg(extract(epoch from (tickets.resolved_at - tickets.created_at))/60) filter (where tickets.resolved_at is not null), 0)::float as avg_res,
        coalesce(avg(tickets.satisfaction_score), 0)::float as csat,
        count(tickets.satisfaction_score)::int as csat_count
      from users u
      left join tickets on tickets.assignee_id = u.id and tickets.tenant_id = u.tenant_id and tickets.created_at >= ${since.toISOString()}::timestamptz and ${visible}
      where u.tenant_id = ${tenantId} and u.role in ('owner','admin','agent') and u.is_active = true
      group by u.id, u.name, u.title, u.availability
      order by resolved desc, assigned desc
    `),
    db.execute(sql`select satisfaction_score as score, count(*)::int as n from tickets where tenant_id = ${tenantId} and satisfaction_score is not null and created_at >= ${since.toISOString()}::timestamptz and ${visible} group by satisfaction_score order by satisfaction_score`),
  ]);

  const s = (summaryRows as unknown as Row[])[0] ?? {};
  const prev = (prevRows as unknown as Row[])[0] ?? {};
  const total = Number(s.total ?? 0);
  const resolved = Number(s.resolved ?? 0);
  const prevTotal = Number(prev.total ?? 0);
  const trend = (trendRows as unknown as Row[]).map((r) => ({ day: String(r.day), created: Number(r.created), resolved: Number(r.resolved) }));
  const channels = (channelRows as unknown as Row[]).map((r) => ({ key: String(r.channel), n: Number(r.n) }));
  const priorities = (priorityRows as unknown as Row[]).map((r) => ({ key: String(r.priority), n: Number(r.n) }));
  const types = (typeRows as unknown as Row[]).map((r) => ({ key: String(r.type), n: Number(r.n) }));
  const agents = (agentRows as unknown as Row[]).map((r) => ({
    id: String(r.id), name: String(r.name), title: r.title as string | null, availability: String(r.availability),
    assigned: Number(r.assigned), resolved: Number(r.resolved), avgRes: Number(r.avg_res), csat: Number(r.csat), csatCount: Number(r.csat_count),
  }));
  const csatDist = (csatRows as unknown as Row[]).map((r) => ({ score: Number(r.score), n: Number(r.n) }));
  const csatCount = Number(s.csat_count ?? 0);
  const csatAvg = Number(s.csat_avg ?? 0);
  const csatPositive = csatDist.filter((c) => c.score >= 4).reduce((a, c) => a + c.n, 0);
  const csatPositivePct = csatCount ? Math.round((csatPositive / csatCount) * 100) : 0;

  const closedOrResolved = resolved + Number(s.active ?? 0);
  const slaCompliance = closedOrResolved ? Math.round((Number(s.resolved_on_time ?? 0) / closedOrResolved) * 100) : 100;
  const growth = prevTotal ? Math.round(((total - prevTotal) / prevTotal) * 100) : null;

  const maxTrend = Math.max(1, ...trend.map((t) => Math.max(t.created, t.resolved)));
  const cards = [
    { label: "Tickets created", value: total, icon: Inbox, sub: growth === null ? "No prior period data" : `${growth >= 0 ? "+" : ""}${growth}% vs previous ${days} days`, color: "text-indigo-600 bg-indigo-50" },
    { label: "Resolved", value: resolved, icon: CheckCircle2, sub: `${total ? Math.round((resolved / total) * 100) : 0}% of tickets created`, color: "text-emerald-600 bg-emerald-50" },
    { label: "Avg first response", value: formatDuration(Number(s.avg_fr ?? 0)), icon: Clock, sub: "Across tickets with a reply", color: "text-blue-600 bg-blue-50" },
    { label: "Avg resolution time", value: formatDuration(Number(s.avg_res ?? 0)), icon: TrendingUp, sub: `${s.reopened ?? 0} reopenings in period`, color: "text-violet-600 bg-violet-50" },
  ];

  const maxAgent = Math.max(1, ...agents.map((a) => Math.max(a.assigned, a.resolved)));

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Analytics</h2>
          <p className="mt-1 text-muted-foreground">Support performance, SLA compliance and customer satisfaction.</p>
        </div>
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {RANGES.map((r) => (
            <Link
              key={r.value}
              href={`/dashboard/analytics?range=${r.value}`}
              className={cn("rounded-md px-3 py-1.5 text-xs font-medium transition", String(days) === r.value ? "bg-white text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              {r.label}
            </Link>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <Card key={c.label}>
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted-foreground">{c.label}</p>
                <div className={cn("flex h-9 w-9 items-center justify-center rounded-lg", c.color)}><c.icon className="h-4 w-4" /></div>
              </div>
              <p className="mt-2 text-3xl font-bold">{c.value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{c.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Trend + SLA/CSAT */}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Ticket volume</CardTitle>
              <CardDescription>Created vs resolved per day</CardDescription>
            </div>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-indigo-500" /> Created</span>
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Resolved</span>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex h-44 items-end gap-[3px]">
              {trend.map((t) => (
                <div key={t.day} className="group relative flex h-full flex-1 items-end justify-center gap-[2px]" title={`${t.day}: ${t.created} created, ${t.resolved} resolved`}>
                  <div className="w-full max-w-[10px] rounded-t bg-indigo-500/85 transition group-hover:bg-indigo-600" style={{ height: `${Math.max(t.created ? 4 : 0, (t.created / maxTrend) * 100)}%` }} />
                  <div className="w-full max-w-[10px] rounded-t bg-emerald-500/85 transition group-hover:bg-emerald-600" style={{ height: `${Math.max(t.resolved ? 4 : 0, (t.resolved / maxTrend) * 100)}%` }} />
                </div>
              ))}
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
              <span>{trend[0]?.day}</span>
              <span>{trend[Math.floor(trend.length / 2)]?.day}</span>
              <span>{trend[trend.length - 1]?.day}</span>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><BarChart3 className="h-4 w-4 text-primary" /> SLA compliance</CardTitle></CardHeader>
            <CardContent>
              <div className="flex items-end justify-between">
                <span className="text-4xl font-bold">{slaCompliance}%</span>
                <span className="mb-1 text-xs text-muted-foreground">{s.resolved_on_time ?? 0} met of {closedOrResolved} tickets</span>
              </div>
              <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div className={cn("h-full rounded-full", slaCompliance >= 90 ? "bg-emerald-500" : slaCompliance >= 70 ? "bg-amber-500" : "bg-rose-500")} style={{ width: `${slaCompliance}%` }} />
              </div>
              <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                <AlertTriangle className="h-3.5 w-3.5 text-rose-500" /> {s.breached ?? 0} breach{(s.breached ?? 0) === 1 ? "" : "es"} in this period
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Star className="h-4 w-4 text-amber-500" /> Customer satisfaction</CardTitle></CardHeader>
            <CardContent>
              <div className="flex items-end justify-between">
                <span className="text-4xl font-bold">{csatAvg ? csatAvg.toFixed(1) : "—"}<span className="text-base font-normal text-muted-foreground">/5</span></span>
                <span className="mb-1 text-xs text-muted-foreground">{csatCount} response{csatCount === 1 ? "" : "s"} · {csatPositivePct}% positive</span>
              </div>
              <div className="mt-3 space-y-1.5">
                {[5, 4, 3, 2, 1].map((score) => {
                  const n = csatDist.find((c) => c.score === score)?.n ?? 0;
                  const pct = csatCount ? Math.round((n / csatCount) * 100) : 0;
                  return (
                    <div key={score} className="flex items-center gap-2 text-xs">
                      <span className="w-6 text-muted-foreground">{score}★</span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className={cn("h-full rounded-full", score >= 4 ? "bg-emerald-500" : score === 3 ? "bg-amber-400" : "bg-rose-500")} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="w-6 text-right text-muted-foreground">{n}</span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Breakdowns */}
      <div className="grid gap-6 lg:grid-cols-3">
        {[
          { title: "By channel", rows: channels, labels: CHANNEL_LABELS, colors: ["bg-indigo-500", "bg-sky-500", "bg-violet-500", "bg-emerald-500", "bg-amber-500", "bg-slate-400"] },
          { title: "By priority", rows: priorities, labels: PRIORITY_LABELS, colors: ["bg-rose-500", "bg-amber-500", "bg-sky-500", "bg-slate-400"] },
          { title: "By type", rows: types, labels: TICKET_TYPE_LABELS, colors: ["bg-blue-500", "bg-amber-500", "bg-violet-500", "bg-emerald-500"] },
        ].map((block) => (
          <Card key={block.title}>
            <CardHeader><CardTitle className="text-base">{block.title}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {block.rows.length === 0 && <p className="text-sm text-muted-foreground">No tickets in this period.</p>}
              {block.rows.map((r, i) => {
                const pct = total ? Math.round((r.n / total) * 100) : 0;
                return (
                  <div key={r.key}>
                    <div className="mb-1 flex justify-between text-sm">
                      <span>{block.labels[r.key] ?? r.key}</span>
                      <span className="text-muted-foreground">{r.n} ({pct}%)</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div className={cn("h-full rounded-full", block.colors[i % block.colors.length])} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Agent leaderboard */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Users className="h-4 w-4 text-primary" /> Agent performance</CardTitle>
          <CardDescription>Workload and outcomes for tickets created in this period.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-slate-50/70 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-5 py-3 font-medium">Agent</th>
                  <th className="px-4 py-3 font-medium">Workload</th>
                  <th className="px-4 py-3 font-medium">Assigned</th>
                  <th className="px-4 py-3 font-medium">Resolved</th>
                  <th className="px-4 py-3 font-medium">Avg resolution</th>
                  <th className="px-4 py-3 font-medium">CSAT</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {agents.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3">
                      <p className="font-medium">{a.name}</p>
                      <p className="text-xs text-muted-foreground">{a.title ?? "Support"} · <span className="capitalize">{a.availability}</span></p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex h-2 w-32 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full bg-emerald-500" style={{ width: `${(a.resolved / maxAgent) * 100}%` }} />
                        <div className="h-full bg-indigo-400" style={{ width: `${((a.assigned - a.resolved) / maxAgent) * 100}%` }} />
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground"><span className="text-emerald-600">resolved</span> · <span className="text-indigo-500">in progress</span></p>
                    </td>
                    <td className="px-4 py-3 font-medium">{a.assigned}</td>
                    <td className="px-4 py-3 font-medium">{a.resolved}</td>
                    <td className="px-4 py-3 text-muted-foreground">{a.resolved ? formatDuration(a.avgRes) : "—"}</td>
                    <td className="px-4 py-3">
                      {a.csatCount ? <span className="font-medium">{a.csat.toFixed(1)} <span className="text-xs font-normal text-muted-foreground">({a.csatCount})</span></span> : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                ))}
                {agents.length === 0 && (
                  <tr><td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">No agents yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <RefreshCw className="h-3 w-3" /> Figures refresh on every page load. {s.reopened ? <><Flame className="h-3 w-3 text-amber-500" /> {s.reopened} reopened ticket{s.reopened === 1 ? "" : "s"} this period.</> : null}
      </p>
    </div>
  );
}
