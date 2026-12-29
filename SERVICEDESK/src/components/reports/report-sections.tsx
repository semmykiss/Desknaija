import Link from "next/link";
import {
  Pulse,
  Warning,
  ChartBar,
  BookOpen,
  Robot,
  CheckCircle,
  Clock,
  CreditCard,
  Eye,
  FileText,
  Fire,
  Gauge,
  GitBranch,
  Globe,
  Headset,
  Tray,
  Chat as MessageSquare,
  Chats as MessagesSquare,
  Phone,
  PhoneCall,
  PhoneX,
  Receipt,
  ArrowsClockwise,
  ShieldCheck,
  Star,
  Timer,
  TrendUp,
  UserPlus,
  Users,
  Voicemail,
  FlowArrow,
  Lightning,
} from "@phosphor-icons/react/ssr";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  CHANNEL_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TICKET_TYPE_LABELS,
  cn,
  formatDuration,
} from "@/lib/utils";
import type { BiModule, BiReport } from "@/lib/services/reports-bi";
import {
  BreakdownCard,
  CHART_COLORS,
  DataTable,
  EmptyNote,
  Heatmap,
  KpiGrid,
  MeterRow,
  MiniBar,
  MixRow,
  ScoreDistribution,
  SectionHeading,
  StackedBar,
  TrendChart,
  fmtInt,
  formatNaira as fmtNaira,
  fmtNum,
  formatDate,
  formatSeconds,
  pctOf,
} from "./report-ui";

const labelOf = (map: Record<string, string>, key: string) => map[key] ?? key;
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function growthText(current: number, previous: number, suffix = ""): string {
  if (!previous) return `No prior period baseline${suffix}`;
  const g = Math.round(((current - previous) / previous) * 100);
  return `${g >= 0 ? "+" : ""}${g}% vs previous period${suffix}`;
}

function StatusPill({ value }: { value: string }) {
  const tone =
    value === "resolved" || value === "closed" || value === "approved" || value === "paid" || value === "succeeded"
      ? "border-success/40 text-success"
      : value === "open" || value === "urgent" || value === "breached" || value === "failed" || value === "rejected"
        ? "border-destructive/40 text-destructive"
        : "border-border text-muted-foreground";
  return (
    <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize", tone)}>
      {value.replace(/_/g, " ")}
    </span>
  );
}

function PriorityPill({ value }: { value: string }) {
  const tone =
    value === "urgent"
      ? "border-destructive/50 text-destructive"
      : value === "high"
        ? "border-brass/60 text-brass-text"
        : value === "medium"
          ? "border-primary/30 text-primary"
          : "border-border text-muted-foreground";
  return (
    <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize", tone)}>
      {labelOf(PRIORITY_LABELS, value)}
    </span>
  );
}

function TicketLink({ id, number, subject }: { id: string; number: number; subject: string }) {
  return (
    <Link href={`/dashboard/tickets/${id}`} className="group block max-w-[320px]">
      <span className="font-medium text-primary group-hover:underline">#{number}</span>{" "}
      <span className="truncate">{subject}</span>
    </Link>
  );
}

function AgentsTable({
  agents,
  showChat,
  showCalls,
  detailed,
}: {
  agents: NonNullable<BiReport["agents"]>["agents"];
  showChat: boolean;
  showCalls: boolean;
  detailed?: boolean;
}) {
  const maxAgent = Math.max(1, ...agents.map((a) => Math.max(a.assigned, a.resolved)));
  const columns: { label: string; align?: "right" }[] = [
    { label: "Agent" },
    { label: "Workload" },
    { label: "Assigned", align: "right" },
    { label: "Resolved", align: "right" },
    { label: "Avg first response", align: "right" },
    { label: "Avg resolution", align: "right" },
    ...(showChat ? [{ label: "Chats", align: "right" as const }] : []),
    ...(showCalls ? [{ label: "Calls", align: "right" as const }] : []),
    ...(detailed
      ? [
          { label: "Open now", align: "right" as const },
          { label: "SLA met", align: "right" as const },
          { label: "SLA breached", align: "right" as const },
          { label: "Reopened", align: "right" as const },
          { label: "Tracked", align: "right" as const },
        ]
      : []),
    { label: "CSAT", align: "right" },
  ];
  return (
    <DataTable
      columns={columns}
      emptyText="No agents yet."
      rows={agents.map((a) => [
        <div key="agent">
          <p className="font-medium">{a.name}</p>
          <p className="text-xs text-muted-foreground">
            {a.title ?? "Support"} · <span className="capitalize">{a.availability}</span>
          </p>
        </div>,
        <div key="workload" className="w-32">
          <div className="flex h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: `${(a.resolved / maxAgent) * 100}%` }} />
            <div
              className="h-full bg-chart-4"
              style={{ width: `${(Math.max(0, a.assigned - a.resolved) / maxAgent) * 100}%` }}
            />
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            <span className="text-primary">resolved</span> · open
          </p>
        </div>,
        fmtInt(a.assigned),
        <span key="resolved" className="font-medium">{fmtInt(a.resolved)}</span>,
        a.assigned ? formatDuration(a.avgFr) : "-",
        a.resolved ? formatDuration(a.avgRes) : "-",
        ...(showChat ? [a.chats || "-"] : []),
        ...(showCalls ? [a.calls || "-"] : []),
        ...(detailed
          ? [
              a.openNow || "-",
              a.slaMet || "-",
              a.slaBreached ? <span key="sb" className="text-destructive">{a.slaBreached}</span> : "0",
              a.reopened || "-",
              a.trackedMinutes
                ? `${fmtInt(Math.round(a.trackedMinutes / 60))}h${a.billableMinutes ? ` · ${fmtInt(Math.round(a.billableMinutes / 60))}h billable` : ""}`
                : "-",
            ]
          : []),
        a.csatCount ? (
          <span key="csat" className="font-medium">
            {a.csat.toFixed(1)}{" "}
            <span className="text-xs font-normal text-muted-foreground">({a.csatCount})</span>
          </span>
        ) : (
          <span key="csat" className="text-muted-foreground">-</span>
        ),
      ])}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Overview                                                                   */
/* -------------------------------------------------------------------------- */

function Overview({ report }: { report: BiReport }) {
  const t = report.tickets;
  const agents = report.agents;
  const channels = report.channels;
  const chat = report.chat;
  const calls = report.calls;
  const csat = report.csat;
  const sla = report.sla;
  const customers = report.customers;
  if (!t) return null;
  const s = t.summary;

  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Tickets created",
            value: fmtInt(s.total),
            sub: growthText(s.total, s.prevTotal),
            icon: <Tray className="h-3.5 w-3.5" />,
          },
          {
            label: "Resolved in period",
            value: fmtInt(s.resolvedInPeriod),
            sub: growthText(s.resolvedInPeriod, s.prevResolved),
            icon: <CheckCircle className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg first response",
            value: s.responded ? formatDuration(s.avgFr) : "-",
            sub: `${fmtInt(s.responded)} of ${fmtInt(s.total)} tickets answered`,
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg resolution time",
            value: s.resolvedTimed ? formatDuration(s.avgRes) : "-",
            sub: `${fmtInt(s.reopened)} reopened in period`,
            icon: <TrendUp className="h-3.5 w-3.5" />,
          },
          ...(chat
            ? [
                {
                  label: "Chat conversations",
                  value: fmtInt(chat.summary.total),
                  sub: `${fmtInt(chat.summary.closed)} closed · ${pctOf(chat.summary.converted, chat.summary.total)}% converted`,
                  icon: <MessagesSquare className="h-3.5 w-3.5" />,
                },
              ]
            : []),
          ...(calls
            ? [
                {
                  label: "Calls handled",
                  value: fmtInt(calls.summary.total),
                  sub: `${calls.summary.answerRate}% answer rate · ${fmtInt(calls.summary.missed)} missed`,
                  icon: <PhoneCall className="h-3.5 w-3.5" />,
                },
              ]
            : []),
          {
            label: "Backlog (open)",
            value: fmtInt(t.backlog.count),
            sub: `${fmtInt(t.backlog.overdue)} overdue · ${fmtInt(t.backlog.unassigned)} unassigned`,
            icon: <Fire className="h-3.5 w-3.5" />,
          },
          {
            label: "CSAT",
            value: csat && csat.summary.totalResponses ? `${fmtNum(csat.summary.combinedAvg)}/5` : "-",
            sub: csat
              ? `${fmtInt(csat.summary.totalResponses)} responses · ${csat.summary.ticket.positivePct}% positive`
              : "No ratings yet",
            icon: <Star className="h-3.5 w-3.5" />,
          },
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Ticket volume</CardTitle>
              <CardDescription>Created vs resolved per day</CardDescription>
            </div>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Created
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-chart-2" /> Resolved
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <TrendChart
              points={t.trend}
              series={[
                { key: "created", label: "Created", className: "bg-primary" },
                { key: "resolved", label: "Resolved", className: "bg-chart-2" },
              ]}
            />
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-brass-text" /> SLA compliance
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-end justify-between">
                <span className="font-display text-4xl font-normal tracking-[-0.02em] tabular-nums">
                  {s.slaCompliance}%
                </span>
                <span className="mb-1 text-xs text-muted-foreground">
                  {fmtInt(s.slaMet)} met · {fmtInt(s.slaBreached)} breached
                </span>
              </div>
              <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn("h-full rounded-full", s.slaCompliance >= 70 ? "bg-primary" : "bg-status-breached")}
                  style={{ width: `${s.slaCompliance}%` }}
                />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                <span>First response: <strong className="text-foreground">{s.slaFirstResponseRate}%</strong></span>
                <span>Resolution: <strong className="text-foreground">{s.slaResolutionRate}%</strong></span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Star className="h-4 w-4 text-brass-text" /> Customer satisfaction
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-end justify-between">
                <span className="font-display text-4xl font-normal tracking-[-0.02em] tabular-nums">
                  {s.csatCount ? s.csatAvg.toFixed(1) : "-"}
                  <span className="text-base font-normal text-muted-foreground">/5</span>
                </span>
                <span className="mb-1 text-xs text-muted-foreground">
                  {fmtInt(s.csatCount)} response{s.csatCount === 1 ? "" : "s"} ·{" "}
                  {pctOf(s.csatPositive, s.csatCount)}% positive
                </span>
              </div>
              <ScoreDistribution dist={csat?.ticketDistribution ?? []} count={s.csatCount} />
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <BreakdownCard
          title="By channel"
          rows={t.channel}
          labels={CHANNEL_LABELS}
          total={s.total}
          emptyText="No tickets in this period."
        />
        <BreakdownCard
          title="By priority"
          rows={t.priority}
          labels={PRIORITY_LABELS}
          colors={["bg-primary", "bg-chart-5", "bg-chart-2", "bg-muted-foreground/50"]}
          total={s.total}
          emptyText="No tickets in this period."
        />
        <BreakdownCard
          title="By status"
          rows={t.status}
          labels={STATUS_LABELS}
          colors={["bg-primary", "bg-chart-2", "bg-success", "bg-chart-4"]}
          total={s.total}
          emptyText="No tickets in this period."
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" /> Agent performance
            </CardTitle>
            <CardDescription>Top agents by resolved tickets in this period.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-border bg-muted/60 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    <th className="px-5 py-3 font-medium">Agent</th>
                    <th className="px-4 py-3 text-right font-medium">Assigned</th>
                    <th className="px-4 py-3 text-right font-medium">Resolved</th>
                    <th className="px-4 py-3 text-right font-medium">Open now</th>
                    <th className="px-4 py-3 text-right font-medium">CSAT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {(agents?.agents ?? []).slice(0, 6).map((a) => (
                    <tr key={a.id} className="hover:bg-muted/40">
                      <td className="px-5 py-3">
                        <p className="font-medium">{a.name}</p>
                        <p className="text-xs text-muted-foreground">{a.title ?? "Support"}</p>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{a.assigned}</td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">{a.resolved}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{a.openNow}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {a.csatCount ? `${a.csat.toFixed(1)} (${a.csatCount})` : "-"}
                      </td>
                    </tr>
                  ))}
                  {(agents?.agents ?? []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">No agents yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Workspace snapshot</CardTitle>
            <CardDescription>Cross-module totals for this period.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <MixRow
              icon={<MessagesSquare className="h-3.5 w-3.5" />}
              label="Live chat conversations"
              value={chat ? fmtInt(chat.summary.total) : "Unavailable"}
              hint={chat ? `${chat.quality.responded} answered · ${fmtNum(chat.quality.avgFr)}m avg first reply` : undefined}
            />
            <MixRow
              icon={<Phone className="h-3.5 w-3.5" />}
              label="Calls"
              value={calls ? fmtInt(calls.summary.total) : "Unavailable"}
              hint={calls ? `${fmtInt(calls.summary.answered)} answered · ${fmtInt(calls.summary.linkedTickets)} linked to tickets` : undefined}
            />
            <MixRow
              icon={<Users className="h-3.5 w-3.5" />}
              label="Customers"
              value={customers ? fmtInt(customers.summary.total) : "Unavailable"}
              hint={customers ? `${fmtInt(customers.summary.newInPeriod)} new · ${customers.summary.repeatRate}% repeat` : undefined}
            />
            <MixRow
              icon={<ShieldCheck className="h-3.5 w-3.5" />}
              label="SLA policies"
              value={sla ? fmtInt(sla.policies.length) : "Unavailable"}
              hint={sla ? `${fmtInt(sla.alerts)} alerts · ${sla.priorities.reduce((a, p) => a + p.breached, 0)} priority breaches` : undefined}
            />
            <MixRow
              icon={<Globe className="h-3.5 w-3.5" />}
              label="Channels in use"
              value={fmtInt(channels?.channels.length ?? 0)}
              hint={channels ? `${channels.channels[0]?.channel ?? "-"} leads demand` : undefined}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tickets                                                                    */
/* -------------------------------------------------------------------------- */

function TicketsSection({ report }: { report: BiReport }) {
  const t = report.tickets;
  if (!t) return null;
  const s = t.summary;
  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Tickets created",
            value: fmtInt(s.total),
            sub: growthText(s.total, s.prevTotal),
            icon: <Tray className="h-3.5 w-3.5" />,
          },
          {
            label: "Resolved in period",
            value: fmtInt(s.resolvedInPeriod),
            sub: growthText(s.resolvedInPeriod, s.prevResolved),
            icon: <CheckCircle className="h-3.5 w-3.5" />,
          },
          {
            label: "Open backlog",
            value: fmtInt(t.backlog.count),
            sub: `${fmtInt(t.backlog.overdue)} overdue · ${fmtInt(t.backlog.unassigned)} unassigned · ${fmtInt(t.backlog.reopened)} reopened`,
            icon: <Fire className="h-3.5 w-3.5" />,
          },
          {
            label: "At risk (due in 4h)",
            value: fmtInt(s.atRiskOpen),
            sub: `${fmtInt(s.overdueOpen)} already overdue`,
            icon: <Warning className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg first response",
            value: s.responded ? formatDuration(s.avgFr) : "-",
            sub: `${fmtInt(s.responded)} answered · ${s.slaFirstResponseRate}% within SLA`,
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg resolution time",
            value: s.resolvedTimed ? formatDuration(s.avgRes) : "-",
            sub: `${fmtInt(s.resolvedTimed)} resolved · ${s.slaResolutionRate}% within SLA`,
            icon: <Timer className="h-3.5 w-3.5" />,
          },
          {
            label: "Reopened tickets",
            value: fmtInt(s.reopened),
            sub: `${fmtInt(s.reopenEvents)} reopen events · ${pctOf(s.reopened, s.total)}% of created`,
            icon: <ArrowsClockwise className="h-3.5 w-3.5" />,
          },
          {
            label: "SLA compliance",
            value: `${s.slaCompliance}%`,
            sub: `${fmtInt(s.slaMet)} met · ${fmtInt(s.slaBreached)} breached`,
            icon: <ShieldCheck className="h-3.5 w-3.5" />,
          },
        ]}
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Ticket volume</CardTitle>
            <CardDescription>Created versus resolved over the selected period</CardDescription>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Created</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-chart-2" /> Resolved</span>
          </div>
        </CardHeader>
        <CardContent>
          <TrendChart
            points={t.trend}
            series={[
              { key: "created", label: "Created", className: "bg-primary" },
              { key: "resolved", label: "Resolved", className: "bg-chart-2" },
            ]}
            height="h-56"
          />
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <BreakdownCard title="By status" rows={t.status} labels={STATUS_LABELS} total={s.total} emptyText="No tickets in this period." />
        <BreakdownCard
          title="By priority"
          rows={t.priority}
          labels={PRIORITY_LABELS}
          colors={["bg-primary", "bg-chart-5", "bg-chart-2", "bg-muted-foreground/50"]}
          total={s.total}
          emptyText="No tickets in this period."
        />
        <BreakdownCard title="By channel" rows={t.channel} labels={CHANNEL_LABELS} total={s.total} emptyText="No tickets in this period." />
        <BreakdownCard
          title="By type"
          rows={t.type}
          labels={TICKET_TYPE_LABELS}
          colors={["bg-primary", "bg-chart-4", "bg-chart-2", "bg-brass"]}
          total={s.total}
          emptyText="No tickets in this period."
        />
        <BreakdownCard title="By department" rows={t.department} total={s.total} emptyText="No tickets in this period." />
        <BreakdownCard title="By category" rows={t.category} total={s.total} emptyText="No tickets in this period." />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <BreakdownCard
          title="First response time buckets"
          description="How quickly tickets receive their first human reply."
          rows={t.buckets.firstResponse}
          colors={["bg-success", "bg-chart-2", "bg-chart-5", "bg-status-breached"]}
          total={t.buckets.firstResponse.reduce((a, r) => a + r.n, 0)}
          emptyText="No responded tickets in this period."
        />
        <BreakdownCard
          title="Resolution time buckets"
          description="Time from creation to resolution."
          rows={t.buckets.resolution}
          colors={["bg-success", "bg-chart-2", "bg-chart-5", "bg-status-breached"]}
          total={t.buckets.resolution.reduce((a, r) => a + r.n, 0)}
          emptyText="No resolved tickets in this period."
        />
      </div>

      {t.tags.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top tags</CardTitle>
            <CardDescription>Recurring themes across tickets created in this period.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {t.tags.map((tag) => (
              <span key={tag.key} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs">
                {tag.key}
                <span className="tabular-nums text-muted-foreground">{tag.n}</span>
              </span>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <CardHeader>
            <CardTitle className="text-base">Backlog ageing</CardTitle>
            <CardDescription>Open and pending tickets by age since creation.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {t.aging.map((b, i) => (
              <MiniBar
                key={b.key}
                label={b.key}
                value={b.n}
                max={Math.max(1, ...t.aging.map((x) => x.n))}
                color={i >= 3 ? "bg-status-breached" : CHART_COLORS[i % CHART_COLORS.length]}
              />
            ))}
          </CardContent>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Busiest times</CardTitle>
            <CardDescription>Ticket creation by weekday and hour — plan rosters around the peaks.</CardDescription>
          </CardHeader>
          <CardContent>
            <Heatmap cells={t.heatmap.cells} max={t.heatmap.max} />
          </CardContent>
        </Card>
      </div>

      <SectionHeading icon={<Fire className="h-4 w-4" />} title="Backlog detail" description="Oldest, at-risk and reopened tickets that need attention." />
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Oldest open tickets</CardTitle>
            <CardDescription>Longest-waiting unresolved tickets, oldest first.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-border bg-muted/60 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    <th className="px-5 py-3 font-medium">Ticket</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Priority</th>
                    <th className="px-4 py-3 font-medium">Assignee</th>
                    <th className="px-4 py-3 font-medium">Created</th>
                    <th className="px-4 py-3 text-right font-medium">Age</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {t.oldestTickets.map((r) => (
                    <tr key={r.id} className="hover:bg-muted/40">
                      <td className="px-5 py-3"><TicketLink id={r.id} number={r.number} subject={r.subject} /></td>
                      <td className="px-4 py-3"><StatusPill value={r.status} /></td>
                      <td className="px-4 py-3"><PriorityPill value={r.priority} /></td>
                      <td className="px-4 py-3 text-muted-foreground">{r.assignee}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDate(r.createdAt)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted-foreground">
                        {Math.floor(r.ageHours / 24)}d {Math.round(r.ageHours % 24)}h
                      </td>
                    </tr>
                  ))}
                  {t.oldestTickets.length === 0 && (
                    <tr><td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">No open tickets in the backlog.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <DataTable
            columns={[
              { label: "Ticket" },
              { label: "Priority" },
              { label: "Assignee" },
              { label: "Due", align: "right" },
              { label: "Time to due", align: "right" },
            ]}
            emptyText="No tickets at risk right now."
            rows={t.atRiskTickets.map((r) => [
              <TicketLink key="t" id={r.id} number={r.number} subject={r.subject} />,
              <PriorityPill key="p" value={r.priority} />,
              r.assignee,
              <span key="d" className="whitespace-nowrap">{r.dueAt ? formatDate(r.dueAt) : "No due date"}</span>,
              r.hoursToDue <= 0 ? (
                <span key="h" className="font-medium text-destructive">
                  {Math.abs(Math.round(r.hoursToDue))}h overdue
                </span>
              ) : (
                <span key="h" className="text-muted-foreground">{fmtNum(r.hoursToDue)}h left</span>
              ),
            ])}
          />
          <DataTable
            columns={[
              { label: "Reopened ticket" },
              { label: "Status" },
              { label: "Assignee" },
              { label: "Reopens", align: "right" },
            ]}
            emptyText="No reopened tickets in this period."
            rows={t.reopenedTickets.map((r) => [
              <TicketLink key="t" id={r.id} number={r.number} subject={r.subject} />,
              <StatusPill key="s" value={r.status} />,
              r.assignee,
              <span key="r" className="font-medium">{r.reopenedCount}×</span>,
            ])}
          />
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Agents                                                                     */
/* -------------------------------------------------------------------------- */

function AgentsSection({ report }: { report: BiReport }) {
  const a = report.agents;
  if (!a) return null;
  const caps = report.meta.capabilities;
  const totalAssigned = a.agents.reduce((s, r) => s + r.assigned, 0);
  const totalResolved = a.agents.reduce((s, r) => s + r.resolved, 0);
  const tracked = a.agents.reduce((s, r) => s + r.trackedMinutes, 0);
  const billable = a.agents.reduce((s, r) => s + r.billableMinutes, 0);
  const weightedFr =
    a.agents.reduce((s, r) => s + r.avgFr * (r.assigned || 0), 0) / Math.max(1, totalAssigned);
  const maxResolved = Math.max(1, ...a.agents.map((r) => r.resolved));

  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Active agents",
            value: fmtInt(a.agents.length),
            sub: `${a.availability.find((x) => x.key === "online")?.n ?? 0} online right now`,
            icon: <Users className="h-3.5 w-3.5" />,
          },
          {
            label: "Tickets assigned",
            value: fmtInt(totalAssigned),
            sub: `${fmtInt(totalResolved)} resolved (${pctOf(totalResolved, totalAssigned)}%)`,
            icon: <Tray className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg first response",
            value: totalAssigned ? formatDuration(weightedFr) : "-",
            sub: "Weighted by agent workload",
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            label: "Tracked time",
            value: tracked ? `${fmtInt(Math.round(tracked / 60))}h` : "-",
            sub: billable ? `${fmtInt(Math.round(billable / 60))}h billable (${pctOf(billable, tracked)}%)` : "No billable time logged",
            icon: <Timer className="h-3.5 w-3.5" />,
          },
        ]}
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" /> Agent performance
          </CardTitle>
          <CardDescription>
            Output, response times, SLA and satisfaction per agent for the selected period.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <AgentsTable agents={a.agents} showChat={caps.showChat} showCalls={caps.showCalls} detailed />
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Resolved by agent</CardTitle>
            <CardDescription>Compare output across the team.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {a.agents.length === 0 && <EmptyNote text="No agents yet." />}
            {a.agents.slice(0, 10).map((r, i) => (
              <MiniBar
                key={r.id}
                label={r.name}
                value={r.resolved}
                hint={`${r.assigned} assigned`}
                max={maxResolved}
                color={CHART_COLORS[i % CHART_COLORS.length]}
              />
            ))}
          </CardContent>
        </Card>
        <div className="space-y-6">
          <BreakdownCard
            title="Availability"
            description="Agents by current status."
            rows={a.availability}
            labels={{ online: "Online", away: "Away", busy: "Busy", offline: "Offline" }}
            total={a.availability.reduce((s, r) => s + r.n, 0)}
            emptyText="No availability data."
          />
          <BreakdownCard
            title="Tickets by team"
            description="Volume across support teams."
            rows={a.teams}
            total={a.teams.reduce((s, r) => s + r.n, 0)}
            emptyText="No teams configured."
          />
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Channels                                                                   */
/* -------------------------------------------------------------------------- */

function ChannelsSection({ report }: { report: BiReport }) {
  const c = report.channels;
  if (!c) return null;
  const totalTickets = c.channels.reduce((s, r) => s + r.total, 0);
  const resolved = c.channels.reduce((s, r) => s + r.resolved, 0);
  const best = [...c.channels].filter((r) => r.csatCount > 0).sort((x, y) => y.csat - x.csat)[0];
  const fastest = [...c.channels].filter((r) => r.avgFr > 0).sort((x, y) => x.avgFr - y.avgFr)[0];
  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Ticket demand",
            value: fmtInt(totalTickets),
            sub: `${fmtInt(resolved)} resolved (${pctOf(resolved, totalTickets)}%)`,
            icon: <Tray className="h-3.5 w-3.5" />,
          },
          {
            label: "Channels active",
            value: fmtInt(c.channels.length),
            sub: c.channels.slice(0, 3).map((r) => labelOf(CHANNEL_LABELS, r.channel)).join(", ") || "None",
            icon: <Globe className="h-3.5 w-3.5" />,
          },
          {
            label: "Fastest first response",
            value: fastest ? labelOf(CHANNEL_LABELS, fastest.channel) : "-",
            sub: fastest ? `${formatDuration(fastest.avgFr)} average` : "No response data",
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            label: "Highest CSAT",
            value: best ? labelOf(CHANNEL_LABELS, best.channel) : "-",
            sub: best ? `${best.csat.toFixed(1)}/5 from ${best.csatCount} responses` : "No ratings yet",
            icon: <Star className="h-3.5 w-3.5" />,
          },
        ]}
      />

      {c.channels.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Demand mix</CardTitle>
            <CardDescription>Share of tickets created in this period by channel.</CardDescription>
          </CardHeader>
          <CardContent>
            <StackedBar
              rows={c.channels.map((r) => ({ key: r.channel, n: r.total }))}
              labels={CHANNEL_LABELS}
            />
          </CardContent>
        </Card>
      )}

      <DataTable
        columns={[
          { label: "Channel" },
          { label: "Tickets", align: "right" },
          { label: "Open", align: "right" },
          { label: "Resolved", align: "right" },
          { label: "Avg first response", align: "right" },
          { label: "Avg resolution", align: "right" },
          { label: "SLA compliance", align: "right" },
          { label: "CSAT", align: "right" },
        ]}
        emptyText="No ticket demand in this period."
        rows={c.channels.map((r) => [
          <span key="c" className="font-medium">{labelOf(CHANNEL_LABELS, r.channel)}</span>,
          fmtInt(r.total),
          fmtInt(r.open),
          fmtInt(r.resolved),
          r.avgFr ? formatDuration(r.avgFr) : "-",
          r.avgRes ? formatDuration(r.avgRes) : "-",
          `${r.slaCompliance}%`,
          r.csatCount ? (
            <span key="csat" className="font-medium">
              {r.csat.toFixed(1)}{" "}
              <span className="text-xs font-normal text-muted-foreground">({r.csatCount})</span>
            </span>
          ) : (
            "-"
          ),
        ])}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <DataTable
          columns={[{ label: "Other channel" }, { label: "Activity", align: "right" }]}
          emptyText="No live chat or call activity in this period."
          rows={[
            ...(report.meta.capabilities.showChat
              ? [["Live chat conversations", fmtInt(c.chatTotal)]]
              : []),
            ...(report.meta.capabilities.showCalls
              ? [["Call center calls", fmtInt(c.callTotal)]]
              : []),
            ...(c.whatsappEvents
              ? [["WhatsApp channel events", fmtInt(c.whatsappEvents)]]
              : []),
          ]}
        />
        <BreakdownCard
          title="Ticket demand by channel"
          rows={c.channels.map((r) => ({ key: r.channel, n: r.total }))}
          labels={CHANNEL_LABELS}
          total={totalTickets}
          emptyText="No ticket demand in this period."
        />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Chat                                                                       */
/* -------------------------------------------------------------------------- */

function ChatSection({ report }: { report: BiReport }) {
  const c = report.chat;
  if (!c) return <Unavailable module="Live chat" />;
  const s = c.summary;
  const q = c.quality;
  const maxAgent = Math.max(1, ...c.agents.map((r) => r.conversations));
  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Conversations",
            value: fmtInt(s.total),
            sub: growthText(s.total, s.prevTotal),
            icon: <MessagesSquare className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg first response",
            value: q.responded ? formatDuration(q.avgFr) : "-",
            sub: `${fmtInt(q.responded)} of ${fmtInt(s.total)} got an agent reply`,
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg handle time",
            value: s.closed ? formatDuration(q.avgHandle) : "-",
            sub: "First message to resolution",
            icon: <Timer className="h-3.5 w-3.5" />,
          },
          {
            label: "Converted to tickets",
            value: fmtInt(s.converted),
            sub: `${pctOf(s.converted, s.total)}% conversion rate`,
            icon: <GitBranch className="h-3.5 w-3.5" />,
          },
          {
            label: "Open conversations",
            value: fmtInt(s.open + s.pending),
            sub: `${fmtInt(s.open)} open · ${fmtInt(s.pending)} pending · ${fmtInt(s.unassigned)} unassigned`,
            icon: <MessageSquare className="h-3.5 w-3.5" />,
          },
          {
            label: "Closed",
            value: fmtInt(s.closed),
            sub: `${fmtInt(s.offline)} offline messages captured`,
            icon: <CheckCircle className="h-3.5 w-3.5" />,
          },
          {
            label: "Chat CSAT",
            value: s.csatCount ? `${s.csatAvg.toFixed(1)}/5` : "-",
            sub: s.csatCount ? `${fmtInt(s.csatCount)} ratings · ${pctOf(s.csatPositive, s.csatCount)}% positive` : "No ratings yet",
            icon: <Star className="h-3.5 w-3.5" />,
          },
          {
            label: "Visitors",
            value: fmtInt(c.visitors.total),
            sub: `${fmtInt(c.visitors.newVisitors)} new · ${fmtInt(c.visitors.identified)} identified`,
            icon: <Users className="h-3.5 w-3.5" />,
          },
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Conversation volume</CardTitle>
              <CardDescription>Created versus closed over the period</CardDescription>
            </div>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Created</span>
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-chart-3" /> Closed</span>
            </div>
          </CardHeader>
          <CardContent>
            <TrendChart
              points={c.trend}
              series={[
                { key: "created", label: "Created", className: "bg-primary" },
                { key: "closed", label: "Closed", className: "bg-chart-3" },
              ]}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Star className="h-4 w-4 text-brass-text" /> Chat CSAT
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-end justify-between">
              <span className="font-display text-4xl font-normal tracking-[-0.02em] tabular-nums">
                {s.csatCount ? s.csatAvg.toFixed(1) : "-"}
                <span className="text-base font-normal text-muted-foreground">/5</span>
              </span>
              <span className="mb-1 text-xs text-muted-foreground">{fmtInt(s.csatCount)} rating{s.csatCount === 1 ? "" : "s"}</span>
            </div>
            <ScoreDistribution dist={c.csatDistribution} count={s.csatCount} />
            <div className="mt-4 space-y-2 border-t border-divider pt-3 text-xs text-muted-foreground">
              {c.messages.map((m) => {
                const total = c.messages.reduce((a, r) => a + r.n, 0);
                return (
                  <div key={m.key} className="flex justify-between">
                    <span className="capitalize">{m.key === "customer" ? "Visitor" : m.key} messages</span>
                    <span className="tabular-nums">{fmtInt(m.n)} ({pctOf(m.n, total)}%)</span>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <BreakdownCard title="By status" rows={c.status} labels={STATUS_LABELS} total={s.total} emptyText="No conversations in this period." />
        <BreakdownCard
          title="By priority"
          rows={c.priority}
          labels={PRIORITY_LABELS}
          colors={["bg-primary", "bg-chart-5", "bg-chart-2", "bg-muted-foreground/50"]}
          total={s.total}
          emptyText="No conversations in this period."
        />
        <BreakdownCard
          title="First response buckets"
          description="Time until the first agent message."
          rows={q.buckets}
          colors={["bg-success", "bg-chart-2", "bg-chart-5", "bg-status-breached"]}
          total={q.buckets.reduce((a, r) => a + r.n, 0)}
          emptyText="No agent responses in this period."
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Conversations by agent</CardTitle>
          <CardDescription>Volume and satisfaction handled through live chat.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {c.agents.length === 0 && <EmptyNote text="No conversations in this period." />}
          {c.agents.map((a, i) => (
            <MiniBar
              key={a.name}
              label={a.name}
              value={a.conversations}
              hint={`${a.closed} closed${a.csatCount ? ` · CSAT ${a.csat.toFixed(1)} (${a.csatCount})` : ""}`}
              max={maxAgent}
              color={CHART_COLORS[i % CHART_COLORS.length]}
            />
          ))}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <GitBranch className="h-4 w-4 text-primary" /> Routing
            </CardTitle>
            <CardDescription>{fmtInt(c.routing.total)} routing decisions in this period.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {c.routing.rules.length === 0 ? (
              <EmptyNote text="No routing decisions in this period." />
            ) : (
              c.routing.rules.map((r, i) => (
                <MiniBar
                  key={r.key}
                  label={r.key}
                  value={r.n}
                  max={Math.max(1, ...c.routing.rules.map((x) => x.n))}
                  color={CHART_COLORS[i % CHART_COLORS.length]}
                />
              ))
            )}
            <p className="border-t border-divider pt-3 text-xs text-muted-foreground">
              {fmtInt(c.routing.unrouted)} left unassigned · {fmtInt(c.routing.matched)} matched a rule.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Globe className="h-4 w-4 text-primary" /> Visitor intelligence
            </CardTitle>
            <CardDescription>Who is reaching out through the widget.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <MixRow icon={<Users className="h-3.5 w-3.5" />} label="Total visitors" value={fmtInt(c.visitors.total)} hint={`${fmtInt(c.visitors.newVisitors)} new this period`} />
            <MixRow icon={<Pulse className="h-3.5 w-3.5" />} label="Active in period" value={fmtInt(c.visitors.active)} hint="Seen recently" />
            <MixRow icon={<Headset className="h-3.5 w-3.5" />} label="Identified" value={fmtInt(c.visitors.identified)} hint="Shared an email address" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top visitor locations</CardTitle>
            <CardDescription>Geographic mix of chat visitors.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {c.visitors.geo.length === 0 ? (
              <EmptyNote text="No visitor location data." />
            ) : (
              c.visitors.geo.map((g, i) => (
                <MiniBar
                  key={g.key}
                  label={g.key}
                  value={g.n}
                  max={Math.max(1, ...c.visitors.geo.map((x) => x.n))}
                  color={CHART_COLORS[i % CHART_COLORS.length]}
                />
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Calls                                                                      */
/* -------------------------------------------------------------------------- */

function CallsSection({ report }: { report: BiReport }) {
  const c = report.calls;
  if (!c) return <Unavailable module="Call center" />;
  const s = c.summary;
  const maxAgent = Math.max(1, ...c.agents.map((r) => r.calls));
  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Total calls",
            value: fmtInt(s.total),
            sub: growthText(s.total, s.prevTotal),
            icon: <PhoneCall className="h-3.5 w-3.5" />,
          },
          {
            label: "Answer rate",
            value: `${s.answerRate}%`,
            sub: `${fmtInt(s.answered)} answered · ${fmtInt(s.missed)} missed`,
            icon: <CheckCircle className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg talk time",
            value: s.total ? formatSeconds(s.avgSeconds) : "-",
            sub: `${formatSeconds(s.talkSeconds)} total talk time`,
            icon: <Timer className="h-3.5 w-3.5" />,
          },
          {
            label: "Call mix",
            value: `${fmtInt(s.inbound)} in / ${fmtInt(s.outbound)} out`,
            sub: `${fmtInt(s.linkedTickets)} linked tickets · ${fmtInt(s.linkedChats)} linked chats`,
            icon: <Phone className="h-3.5 w-3.5" />,
          },
          {
            label: "Missed calls",
            value: fmtInt(s.missed),
            sub: `${pctOf(s.missed, s.total)}% of all calls`,
            icon: <PhoneX className="h-3.5 w-3.5" />,
          },
          {
            label: "Voicemails",
            value: fmtInt(c.voicemail.total),
            sub: `${fmtInt(c.voicemail.fresh)} new · ${fmtInt(c.voicemail.heard)} heard`,
            icon: <Voicemail className="h-3.5 w-3.5" />,
          },
        ]}
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Call volume</CardTitle>
            <CardDescription>All calls versus answered per day</CardDescription>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Calls</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-chart-2" /> Answered</span>
          </div>
        </CardHeader>
        <CardContent>
          <TrendChart
            points={c.trend}
            series={[
              { key: "calls", label: "Calls", className: "bg-primary" },
              { key: "answered", label: "Answered", className: "bg-chart-2" },
            ]}
          />
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <BreakdownCard title="By status" rows={c.status} total={s.total} emptyText="No calls in this period." />
        <BreakdownCard
          title="By direction"
          rows={c.direction}
          labels={{ inbound: "Inbound", outbound: "Outbound" }}
          colors={["bg-primary", "bg-chart-2"]}
          total={s.total}
          emptyText="No calls in this period."
        />
        <BreakdownCard title="Dispositions" rows={c.dispositions} total={s.total} emptyText="No call dispositions recorded." />
        <BreakdownCard title="IVR menu paths" rows={c.ivr} total={c.ivr.reduce((a, r) => a + r.n, 0)} emptyText="No IVR menu activity." />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Calls by agent</CardTitle>
            <CardDescription>Volume and talk time handled per agent.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {c.agents.length === 0 && <EmptyNote text="No agents configured." />}
            {c.agents.map((a, i) => (
              <MiniBar
                key={a.id}
                label={a.name}
                value={a.calls}
                hint={`${a.answered} answered${a.avgSeconds ? ` · avg ${formatSeconds(a.avgSeconds)}` : ""}`}
                max={maxAgent}
                color={CHART_COLORS[i % CHART_COLORS.length]}
              />
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Busiest call times</CardTitle>
            <CardDescription>Call arrival by weekday and hour.</CardDescription>
          </CardHeader>
          <CardContent>
            <Heatmap cells={c.heatmap.cells} max={c.heatmap.max} unit="calls" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* CSAT                                                                       */
/* -------------------------------------------------------------------------- */

function CsatSection({ report }: { report: BiReport }) {
  const c = report.csat;
  if (!c) return null;
  const s = c.summary;
  const feedback = [...c.feedback, ...c.chatFeedback].sort((a, b) =>
    String(b.at ?? "").localeCompare(String(a.at ?? "")),
  );
  return (
    <div className="space-y-6">
      {s.filteredByThreshold ? (
        <div className="flex items-center gap-2 rounded-xl border border-brass/40 bg-brass/5 px-4 py-3 text-sm">
          <Star className="h-4 w-4 text-brass-text" />
          Showing responses with a rating of {s.filteredByThreshold}★ or higher.
        </div>
      ) : null}
      <KpiGrid
        items={[
          {
            label: "Combined CSAT",
            value: s.totalResponses ? `${fmtNum(s.combinedAvg)}/5` : "-",
            sub: `${fmtInt(s.totalResponses)} responses across tickets${report.meta.capabilities.showChat ? " and chat" : ""}`,
            icon: <Star className="h-3.5 w-3.5" />,
          },
          {
            label: "Ticket CSAT",
            value: s.ticket.responses ? `${fmtNum(s.ticket.avg)}/5` : "-",
            sub: `${fmtInt(s.ticket.responses)} responses · ${s.ticket.positivePct}% positive`,
            icon: <Tray className="h-3.5 w-3.5" />,
          },
          {
            label: "Survey response rate",
            value: s.ticket.sent ? `${s.ticket.responseRate}%` : "-",
            sub: `${fmtInt(s.ticket.responses)} of ${fmtInt(s.ticket.sent)} surveys answered`,
            icon: <FileText className="h-3.5 w-3.5" />,
          },
          {
            label: "Unhappy responses",
            value: fmtInt(s.ticket.negative + s.chat.negative),
            sub: "Rated 1–2 stars; follow up with these customers",
            icon: <Warning className="h-3.5 w-3.5" />,
          },
          ...(report.meta.capabilities.showChat
            ? [
                {
                  label: "Chat CSAT",
                  value: s.chat.responses ? `${fmtNum(s.chat.avg)}/5` : "-",
                  sub: s.chat.responses
                    ? `${fmtInt(s.chat.responses)} responses · ${s.chat.positivePct}% positive`
                    : "No chat ratings yet",
                  icon: <MessagesSquare className="h-3.5 w-3.5" />,
                },
              ]
            : []),
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>CSAT trend</CardTitle>
              <CardDescription>Average rating and response volume by day</CardDescription>
            </div>
            <span className="text-xs text-muted-foreground">Weighted by response count</span>
          </CardHeader>
          <CardContent>
            {c.trend.length === 0 ? (
              <EmptyNote text="No satisfaction responses in this period." />
            ) : (
              <div className="flex h-56 items-end gap-1.5">
                {c.trend.map((p) => (
                  <div
                    key={p.day}
                    className="group flex h-full flex-1 flex-col items-center justify-end gap-1"
                    title={`${p.day}: ${p.avgScore}/5 from ${p.responses} responses`}
                  >
                    <span className="text-[10px] tabular-nums text-muted-foreground">{p.responses}</span>
                    <div
                      className={cn(
                        "w-full max-w-[36px] rounded-t-[3px]",
                        p.avgScore >= 4 ? "bg-primary" : p.avgScore >= 3 ? "bg-chart-2" : "bg-status-breached",
                      )}
                      style={{ height: `${(p.avgScore / 5) * 100}%` }}
                    />
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Ticket ratings</CardTitle>
              <CardDescription>Score distribution across ticket surveys.</CardDescription>
            </CardHeader>
            <CardContent>
              <ScoreDistribution dist={c.ticketDistribution} count={s.ticket.responses} />
            </CardContent>
          </Card>
          {report.meta.capabilities.showChat && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Chat ratings</CardTitle>
                <CardDescription>Score distribution across live chat surveys.</CardDescription>
              </CardHeader>
              <CardContent>
                <ScoreDistribution dist={c.chatDistribution} count={s.chat.responses} />
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">CSAT by agent</CardTitle>
            <CardDescription>Average ticket rating per agent.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {c.agents.length === 0 && <EmptyNote text="No rated tickets in this period." />}
            {c.agents.map((a, i) => (
              <MiniBar
                key={a.name}
                label={a.name}
                value={a.responses}
                hint={`CSAT ${a.csat.toFixed(1)}/5 · ${a.responses} response${a.responses === 1 ? "" : "s"}`}
                max={Math.max(1, ...c.agents.map((x) => x.responses))}
                color={CHART_COLORS[i % CHART_COLORS.length]}
              />
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Recent feedback</CardTitle>
            <CardDescription>Latest comments from customers across tickets and chat.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="max-h-[420px] divide-y divide-divider overflow-y-auto">
              {feedback.length === 0 && <p className="px-5 py-10 text-center text-sm text-muted-foreground">No feedback collected in this period.</p>}
              {feedback.map((f) => (
                <div key={`${f.source}-${f.id}`} className="px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-0.5 text-brass-text">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star key={n} className={cn("h-3.5 w-3.5", n <= f.rating ? "fill-current" : "opacity-25")} />
                        ))}
                      </span>
                      <span className="text-sm font-medium">{f.customer}</span>
                      <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                        {f.source === "ticket" ? "Ticket" : "Chat"}
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground">{formatDate(f.at)}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {f.source === "ticket" && f.subject ? `${f.reference} · ${f.subject}` : f.subject ?? f.reference} · Assigned to {f.assignee}
                  </p>
                  {f.comment ? (
                    <p className="mt-2 text-sm leading-relaxed">“{f.comment}”</p>
                  ) : (
                    <p className="mt-2 text-sm italic text-muted-foreground">No comment left.</p>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* SLA                                                                        */
/* -------------------------------------------------------------------------- */

function SlaSection({ report }: { report: BiReport }) {
  const s = report.sla;
  if (!s) {
    return (
      <div className="rounded-xl border border-border bg-card px-5 py-10 text-center">
        <ShieldCheck className="mx-auto mb-2 h-5 w-5 text-brass-text" />
        <p className="text-sm font-medium">SLA reporting is not available for your account.</p>
        <p className="mt-1 text-xs text-muted-foreground">Ask an administrator for the SLA view permission.</p>
      </div>
    );
  }
  const t = report.tickets?.summary;
  const worstPolicy = [...s.policies].sort((a, b) => a.compliance - b.compliance)[0];
  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Overall compliance",
            value: t ? `${t.slaCompliance}%` : "-",
            sub: t ? `${fmtInt(t.slaMet)} met · ${fmtInt(t.slaBreached)} breached` : "No ticket data",
            icon: <ShieldCheck className="h-3.5 w-3.5" />,
          },
          {
            label: "First response SLA",
            value: t ? `${t.slaFirstResponseRate}%` : "-",
            sub: t ? `${fmtInt(t.responded)} tickets with a first response` : "No ticket data",
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            label: "Resolution SLA",
            value: t ? `${t.slaResolutionRate}%` : "-",
            sub: t ? `${fmtInt(t.resolvedTimed)} tickets resolved with targets` : "No ticket data",
            icon: <CheckCircle className="h-3.5 w-3.5" />,
          },
          {
            label: "SLA alerts sent",
            value: fmtInt(s.alerts),
            sub: `${s.riskTickets.length} open ticket${s.riskTickets.length === 1 ? "" : "s"} approaching or past due`,
            icon: <Warning className="h-3.5 w-3.5" />,
          },
        ]}
      />

      <DataTable
        columns={[
          { label: "Policy" },
          { label: "Tickets", align: "right" },
          { label: "First response", align: "right" },
          { label: "Resolution", align: "right" },
          { label: "Compliance", align: "right" },
          { label: "Breached", align: "right" },
        ]}
        emptyText="No SLA policies configured."
        rows={s.policies.map((p) => [
          <span key="p" className="font-medium">{p.name}</span>,
          fmtInt(p.total),
          <span key="fr" className="text-muted-foreground">
            {fmtInt(p.frMet)} met · {fmtInt(p.frBreached)} breached ({p.firstResponseRate}%)
          </span>,
          <span key="res" className="text-muted-foreground">
            {fmtInt(p.resMet)} met · {fmtInt(p.resBreached)} breached ({p.resolutionRate}%)
          </span>,
          <span key="c" className={cn("font-medium", p.compliance < 70 && "text-destructive")}>{p.compliance}%</span>,
          fmtInt(p.frBreached + p.resBreached),
        ])}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Resolution SLA trend</CardTitle>
              <CardDescription>Tickets met versus breached on resolution target</CardDescription>
            </div>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-success" /> Met</span>
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-status-breached" /> Breached</span>
            </div>
          </CardHeader>
          <CardContent>
            <TrendChart
              points={s.trend}
              series={[
                { key: "met", label: "Met", className: "bg-success" },
                { key: "breached", label: "Breached", className: "bg-status-breached" },
              ]}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Compliance by priority</CardTitle>
            <CardDescription>{worstPolicy ? `Lowest policy: ${worstPolicy.name} (${worstPolicy.compliance}%)` : "Target attainment per priority."}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {s.priorities.length === 0 && <EmptyNote text="No priority SLA data." />}
            {s.priorities.map((p) => (
              <div key={p.priority}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="capitalize">{labelOf(PRIORITY_LABELS, p.priority)}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {p.compliance}% · {p.breached} breached
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn("h-full rounded-full", p.compliance >= 70 ? "bg-primary" : "bg-status-breached")}
                    style={{ width: `${p.compliance}%` }}
                  />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Open tickets by due date</CardTitle>
            <CardDescription>Next tickets to breach their SLA targets.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-border bg-muted/60 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    <th className="px-5 py-3 font-medium">Ticket</th>
                    <th className="px-4 py-3 font-medium">Priority</th>
                    <th className="px-4 py-3 font-medium">Assignee</th>
                    <th className="px-4 py-3 text-right font-medium">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {s.riskTickets.map((r) => (
                    <tr key={r.id} className="hover:bg-muted/40">
                      <td className="px-5 py-3"><TicketLink id={r.id} number={r.number} subject={r.subject} /></td>
                      <td className="px-4 py-3"><PriorityPill value={r.priority} /></td>
                      <td className="px-4 py-3 text-muted-foreground">{r.assignee}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                        {r.dueAt ? (
                          r.hoursToDue <= 0 ? (
                            <span className="font-medium text-destructive">{Math.abs(Math.round(r.hoursToDue))}h overdue</span>
                          ) : (
                            <span>{fmtNum(r.hoursToDue)}h left</span>
                          )
                        ) : (
                          "-"
                        )}
                      </td>
                    </tr>
                  ))}
                  {s.riskTickets.length === 0 && (
                    <tr><td colSpan={4} className="px-5 py-10 text-center text-muted-foreground">No open tickets with SLA targets.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Policy attainment</CardTitle>
            <CardDescription>First response and resolution rates per policy.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {s.policies.length === 0 && <EmptyNote text="No SLA policies configured." />}
            {s.policies.map((p) => (
              <div key={p.name} className="space-y-2">
                <MeterRow label={`${p.name} · first response`} value={p.frMet} max={p.frMet + p.frBreached} hint={`${p.firstResponseRate}%`} tone={p.firstResponseRate >= 70 ? "ok" : "warn"} />
                <MeterRow label={`${p.name} · resolution`} value={p.resMet} max={p.resMet + p.resBreached} hint={`${p.resolutionRate}%`} tone={p.resolutionRate >= 70 ? "ok" : "warn"} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Customers                                                                  */
/* -------------------------------------------------------------------------- */

function CustomersSection({ report }: { report: BiReport }) {
  const c = report.customers;
  if (!c) {
    return (
      <div className="rounded-xl border border-border bg-card px-5 py-10 text-center">
        <Users className="mx-auto mb-2 h-5 w-5 text-brass-text" />
        <p className="text-sm font-medium">Customer reporting is not available for your account.</p>
      </div>
    );
  }
  const s = c.summary;
  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Total customers",
            value: fmtInt(s.total),
            sub: `${fmtInt(s.newInPeriod)} new in this period`,
            icon: <Users className="h-3.5 w-3.5" />,
          },
          {
            label: "Companies",
            value: fmtInt(s.companies),
            sub: "Active organisations on file",
            icon: <Globe className="h-3.5 w-3.5" />,
          },
          {
            label: "Repeat customers",
            value: `${s.repeatRate}%`,
            sub: `${fmtInt(s.repeat)} repeat · ${fmtInt(s.oneTime)} one-time`,
            icon: <ArrowsClockwise className="h-3.5 w-3.5" />,
          },
          {
            label: "Matched to chat",
            value: fmtInt(s.chatMatched),
            sub: "Customers with a matching live chat visitor",
            icon: <MessagesSquare className="h-3.5 w-3.5" />,
          },
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>New customers</CardTitle>
            <CardDescription>Customer records created over the selected period.</CardDescription>
          </CardHeader>
          <CardContent>
            <TrendChart
              points={c.trend}
              series={[{ key: "new_customers", label: "New customers", className: "bg-primary" }]}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Customer mix</CardTitle>
            <CardDescription>Demand concentration and loyalty.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <MixRow icon={<UserPlus className="h-3.5 w-3.5" />} label="New this period" value={fmtInt(s.newInPeriod)} hint={`${pctOf(s.newInPeriod, s.total)}% of customer base`} />
            <MixRow icon={<ArrowsClockwise className="h-3.5 w-3.5" />} label="Repeat customers" value={fmtInt(s.repeat)} hint="Raised more than one ticket" />
            <MixRow icon={<Users className="h-3.5 w-3.5" />} label="One-time customers" value={fmtInt(s.oneTime)} hint="Single ticket in period" />
            <MixRow icon={<MessagesSquare className="h-3.5 w-3.5" />} label="Chat-matched" value={fmtInt(s.chatMatched)} hint="Also seen on live chat" />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Top customers</CardTitle>
          <CardDescription>Highest-volume contacts in this period.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-border bg-muted/60 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  <th className="px-5 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Company</th>
                  <th className="px-4 py-3 text-right font-medium">Tickets</th>
                  <th className="px-4 py-3 text-right font-medium">Open</th>
                  <th className="px-4 py-3 text-right font-medium">Resolved</th>
                  <th className="px-4 py-3 text-right font-medium">CSAT</th>
                  <th className="px-4 py-3 text-right font-medium">Last ticket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {c.topCustomers.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/40">
                    <td className="px-5 py-3">
                      <p className="font-medium">{r.name}</p>
                      <p className="text-xs text-muted-foreground">{r.email ?? "No email"}</p>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{r.company ?? "—"}</td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">{r.total}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.open}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.resolved}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.csatCount ? `${r.csat.toFixed(1)} (${r.csatCount})` : "-"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right text-muted-foreground">{formatDate(r.lastTicketAt)}</td>
                  </tr>
                ))}
                {c.topCustomers.length === 0 && (
                  <tr><td colSpan={7} className="px-5 py-10 text-center text-muted-foreground">No customer ticket activity in this period.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <DataTable
        columns={[
          { label: "Organisation" },
          { label: "Contacts", align: "right" },
          { label: "Tickets", align: "right" },
          { label: "Open", align: "right" },
          { label: "Resolved", align: "right" },
          { label: "CSAT", align: "right" },
        ]}
        emptyText="No organisation activity in this period."
        rows={c.organisations.map((r) => [
          <span key="o" className="font-medium">{r.name}</span>,
          fmtInt(r.contacts),
          fmtInt(r.total),
          fmtInt(r.open),
          fmtInt(r.resolved),
          r.csat ? `${r.csat.toFixed(1)}/5` : "-",
        ])}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Operations                                                                 */
/* -------------------------------------------------------------------------- */

function OperationsSection({ report }: { report: BiReport }) {
  const o = report.operations;
  if (!o) {
    return (
      <div className="rounded-xl border border-border bg-card px-5 py-10 text-center">
        <Lightning className="mx-auto mb-2 h-5 w-5 text-brass-text" />
        <p className="text-sm font-medium">Operations reporting is not available for your account.</p>
      </div>
    );
  }
  const caps = report.meta.capabilities;
  const maxRule = Math.max(1, ...o.automation.topRules.map((r) => r.n));
  const maxArticle = Math.max(1, ...o.kb.topArticles.map((r) => r.views));
  const aiSuccessRate = pctOf(o.ai.succeeded, o.ai.total);
  return (
    <div className="space-y-6">
      {caps.showKb && (
        <section className="space-y-4">
          <SectionHeading icon={<BookOpen className="h-4 w-4" />} title="Knowledge base" description="Self-service content and deflection signals." />
          <KpiGrid
            items={[
              {
                label: "Articles",
                value: fmtInt(o.kb.total),
                sub: `${fmtInt(o.kb.published)} published · ${fmtInt(o.kb.newInPeriod)} added in period`,
                icon: <FileText className="h-3.5 w-3.5" />,
              },
              {
                label: "Article views",
                value: fmtInt(o.kb.views),
                sub: "All-time reads",
                icon: <Eye className="h-3.5 w-3.5" />,
              },
              {
                label: "Avg views / article",
                value: o.kb.avgViews.toFixed(0),
                sub: "Helps spot stale content",
                icon: <Gauge className="h-3.5 w-3.5" />,
              },
              {
                label: "Categories",
                value: fmtInt(o.kb.categories.length),
                sub: "Content organisation",
                icon: <BookOpen className="h-3.5 w-3.5" />,
              },
            ]}
          />
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base">Most-read articles</CardTitle>
                <CardDescription>Top published content by lifetime views.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {o.kb.topArticles.length === 0 && <EmptyNote text="No knowledge base articles yet." />}
                {o.kb.topArticles.map((a, i) => (
                  <MiniBar
                    key={a.id}
                    label={a.title}
                    value={a.views}
                    hint={`${a.category} · ${a.published ? "Published" : "Draft"}`}
                    max={maxArticle}
                    color={CHART_COLORS[i % CHART_COLORS.length]}
                  />
                ))}
              </CardContent>
            </Card>
            <BreakdownCard
              title="Articles by category"
              rows={o.kb.categories}
              total={o.kb.categories.reduce((a, r) => a + r.n, 0)}
              emptyText="No categories configured."
            />
          </div>
        </section>
      )}

      {caps.showAutomation && (
        <section className="space-y-4">
          <SectionHeading icon={<FlowArrow className="h-4 w-4" />} title="Automation & approvals" description="Rules, workflows and approval decision health." />
          <KpiGrid
            items={[
              {
                label: "Automation rules",
                value: fmtInt(o.automation.rules),
                sub: `${fmtInt(o.automation.activeRules)} active · ${fmtInt(o.automation.runs)} lifetime runs`,
                icon: <Lightning className="h-3.5 w-3.5" />,
              },
              {
                label: "Workflows",
                value: fmtInt(o.automation.workflows),
                sub: `${fmtInt(o.automation.activeWorkflows)} active`,
                icon: <FlowArrow className="h-3.5 w-3.5" />,
              },
              {
                label: "Workflow runs",
                value: fmtInt(o.automation.workflowRuns.reduce((a, r) => a + r.n, 0)),
                sub: o.automation.workflowRuns.map((r) => `${cap(r.key)} ${r.n}`).join(" · ") || "No runs in period",
                icon: <Pulse className="h-3.5 w-3.5" />,
              },
              {
                label: "Pending approvals",
                value: fmtInt(o.automation.approvals.pending),
                sub: o.automation.approvals.avgDecisionHours
                  ? `${o.automation.approvals.avgDecisionHours.toFixed(1)}h average decision time`
                  : "No decisions recorded",
                icon: <ShieldCheck className="h-3.5 w-3.5" />,
              },
            ]}
          />
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base">Most-run automation rules</CardTitle>
                <CardDescription>Lifetime executions per rule.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {o.automation.topRules.length === 0 && <EmptyNote text="No automation rules yet." />}
                {o.automation.topRules.map((r, i) => (
                  <MiniBar key={r.key} label={r.key} value={r.n} max={maxRule} color={CHART_COLORS[i % CHART_COLORS.length]} />
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Approval requests</CardTitle>
                <CardDescription>Decision outcomes across workflow approvals.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <MixRow icon={<Clock className="h-3.5 w-3.5" />} label="Pending" value={fmtInt(o.automation.approvals.pending)} />
                <MixRow icon={<CheckCircle className="h-3.5 w-3.5" />} label="Approved" value={fmtInt(o.automation.approvals.approved)} />
                <MixRow icon={<Warning className="h-3.5 w-3.5" />} label="Rejected" value={fmtInt(o.automation.approvals.denied)} />
                <MixRow icon={<Timer className="h-3.5 w-3.5" />} label="Expired" value={fmtInt(o.automation.approvals.expired)} />
                <MixRow icon={<Gauge className="h-3.5 w-3.5" />} label="Avg decision time" value={o.automation.approvals.avgDecisionHours ? `${o.automation.approvals.avgDecisionHours.toFixed(1)}h` : "-"} />
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      {caps.showAi && (
        <section className="space-y-4">
          <SectionHeading icon={<Robot className="h-4 w-4" />} title="AI copilot" description="Assistant usage, reliability, latency and token consumption." />
          <KpiGrid
            items={[
              {
                label: "AI interactions",
                value: fmtInt(o.ai.total),
                sub: `${fmtInt(o.ai.succeeded)} succeeded · ${fmtInt(o.ai.failed)} failed`,
                icon: <Robot className="h-3.5 w-3.5" />,
              },
              {
                label: "Success rate",
                value: o.ai.total ? `${aiSuccessRate}%` : "-",
                sub: "Completed generations vs attempts",
                icon: <CheckCircle className="h-3.5 w-3.5" />,
              },
              {
                label: "Avg latency",
                value: o.ai.total ? `${Math.round(o.ai.avgLatencyMs)}ms` : "-",
                sub: "Time to generate a response",
                icon: <Timer className="h-3.5 w-3.5" />,
              },
              {
                label: "Tokens used",
                value: fmtInt(o.ai.promptTokens + o.ai.completionTokens),
                sub: `${fmtInt(o.ai.promptTokens)} prompt · ${fmtInt(o.ai.completionTokens)} completion`,
                icon: <Pulse className="h-3.5 w-3.5" />,
              },
            ]}
          />
          <div className="grid gap-6 lg:grid-cols-2">
            <BreakdownCard
              title="Interactions by kind"
              rows={o.ai.byKind.map((r) => ({ key: r.key, n: r.n, sub: `${r.succeeded} ok` }))}
              total={o.ai.total}
              emptyText="No AI interactions in this period."
            />
            <BreakdownCard
              title="Interactions by provider"
              rows={o.ai.byProvider}
              total={o.ai.byProvider.reduce((a, r) => a + r.n, 0)}
              emptyText="No AI interactions in this period."
            />
          </div>
        </section>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Billing                                                                    */
/* -------------------------------------------------------------------------- */

function BillingSection({ report }: { report: BiReport }) {
  const b = report.billing;
  if (!b) {
    return (
      <div className="rounded-xl border border-border bg-card px-5 py-10 text-center">
        <Receipt className="mx-auto mb-2 h-5 w-5 text-brass-text" />
        <p className="text-sm font-medium">Billing reporting is not available for your account.</p>
      </div>
    );
  }
  const sub = b.subscription;
  const openInvoices = b.invoices
    .filter((r) => r.key === "open" || r.key === "overdue")
    .reduce((a, r) => a + r.n, 0);
  return (
    <div className="space-y-6">
      <KpiGrid
        items={[
          {
            label: "Current plan",
            value: sub ? cap(sub.plan) : "None",
            sub: sub ? `${fmtNaira(sub.priceNgn)} / ${sub.billingCycle} · ${sub.status}` : "No subscription on record",
            icon: <CreditCard className="h-3.5 w-3.5" />,
          },
          {
            label: "Revenue collected",
            value: fmtNaira(b.paymentsSucceeded || b.invoiceCollected),
            sub: `${fmtInt(b.paymentsTotal)} payment attempts in period`,
            icon: <CheckCircle className="h-3.5 w-3.5" />,
          },
          {
            label: "Outstanding",
            value: fmtNaira(b.invoiceOutstanding),
            sub: `${fmtInt(openInvoices)} open invoice${openInvoices === 1 ? "" : "s"}`,
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            label: "Failed payments",
            value: fmtInt(b.paymentsFailed),
            sub: "Require dunning follow-up",
            icon: <Warning className="h-3.5 w-3.5" />,
          },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <BreakdownCard
          title="Invoices by status"
          rows={b.invoices.map((r) => ({ key: r.key, n: r.n, sub: fmtNaira(r.amount) }))}
          total={b.invoiceTotal}
          emptyText="No invoices in this period."
        />
        <BreakdownCard
          title="Payments by status"
          rows={b.payments.map((r) => ({ key: r.key, n: r.n, sub: fmtNaira(r.amount) }))}
          total={b.paymentsTotal}
          emptyText="No payments in this period."
        />
      </div>

      <DataTable
        columns={[
          { label: "Invoice status" },
          { label: "Invoices", align: "right" },
          { label: "Amount", align: "right" },
        ]}
        emptyText="No invoices in this period."
        rows={b.invoices.map((r) => [
          <span key="s" className="capitalize">{cap(r.key)}</span>,
          fmtInt(r.n),
          fmtNaira(r.amount),
        ])}
      />
      <DataTable
        columns={[
          { label: "Payment status" },
          { label: "Payments", align: "right" },
          { label: "Amount", align: "right" },
        ]}
        emptyText="No payments in this period."
        rows={b.payments.map((r) => [
          <span key="s" className="capitalize">{cap(r.key)}</span>,
          fmtInt(r.n),
          fmtNaira(r.amount),
        ])}
      />
    </div>
  );
}

function Unavailable({ module }: { module: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-5 py-10 text-center">
      <p className="text-sm font-medium">{module} reporting is not available for your account.</p>
      <p className="mt-1 text-xs text-muted-foreground">
        The module may be disabled for this workspace, or your role may not include permission to view it.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Dispatcher                                                                 */
/* -------------------------------------------------------------------------- */

export function ReportSections({
  report,
  module,
}: {
  report: BiReport;
  module: BiModule;
}) {
  switch (module) {
    case "tickets":
      return <TicketsSection report={report} />;
    case "agents":
      return <AgentsSection report={report} />;
    case "channels":
      return <ChannelsSection report={report} />;
    case "chat":
      return <ChatSection report={report} />;
    case "calls":
      return <CallsSection report={report} />;
    case "csat":
      return <CsatSection report={report} />;
    case "sla":
      return <SlaSection report={report} />;
    case "customers":
      return <CustomersSection report={report} />;
    case "operations":
      return <OperationsSection report={report} />;
    case "billing":
      return <BillingSection report={report} />;
    default:
      return <Overview report={report} />;
  }
}
