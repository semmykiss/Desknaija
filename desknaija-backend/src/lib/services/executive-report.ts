/**
 * DeskNaija Executive Report service.
 *
 * Builds one board-ready, company-branded report covering every module for a
 * Daily / Weekly / Monthly / Quarterly period, with comparison against the
 * previous period. The same structured object feeds the on-screen report and
 * the PDF, Excel and PowerPoint exporters, so every output matches.
 */
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { hasPermission, type Actor } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { getSettings } from "@/lib/settings";
import { getBiReport, type BiFilters, type BiReport } from "@/lib/services/reports-bi";
import {
  formatExecKpiValue,
  formatExecMinutes,
  type ExecKpiFormat,
} from "@/lib/executive-format";

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export type ExecutivePeriod = "daily" | "weekly" | "monthly" | "quarterly";

export const EXECUTIVE_PERIODS: {
  value: ExecutivePeriod;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  { value: "daily", label: "Daily", shortLabel: "Day", description: "Single calendar day (UTC)" },
  { value: "weekly", label: "Weekly", shortLabel: "Week", description: "Monday to Sunday" },
  { value: "monthly", label: "Monthly", shortLabel: "Month", description: "Calendar month" },
  { value: "quarterly", label: "Quarterly", shortLabel: "Quarter", description: "Calendar quarter" },
];

export type ExecutiveParams = {
  period: ExecutivePeriod;
  date: string;
  departmentId?: string;
  agentId?: string;
};

export type ExecKpi = {
  key: string;
  label: string;
  value: number;
  format: ExecKpiFormat;
  previous: number | null;
  growth: number | null;
  /** Which direction is favourable for this metric. */
  goodDirection: "up" | "down" | "neutral";
  sub?: string;
};

export type ExecBreakdown = {
  title: string;
  items: { label: string; value: number }[];
};

export type ExecSeries = {
  title: string;
  labels: string[];
  series: { name: string; values: number[] }[];
};

export type ExecTable = {
  title: string;
  description?: string;
  columns: string[];
  rows: (string | number | null)[][];
  /** Zero-based column indices that should be right aligned. */
  numericColumns?: number[];
};

export type ExecSection = {
  key: string;
  title: string;
  summary: string;
  available: boolean;
  kpis: ExecKpi[];
  series: ExecSeries[];
  breakdowns: ExecBreakdown[];
  tables: ExecTable[];
  insights: string[];
};

export type ExecutiveReport = {
  title: string;
  subtitle: string;
  brand: {
    name: string;
    brandName: string;
    tagline: string;
    logoUrl: string;
    accentColor: string;
    supportEmail: string;
    domain: string;
    website: string;
    footer: string;
  };
  meta: {
    period: ExecutivePeriod;
    periodLabel: string;
    from: string;
    to: string;
    label: string;
    previousFrom: string;
    previousTo: string;
    previousLabel: string;
    days: number;
    generatedAt: string;
    generatedBy: { name: string; email: string };
    filters: {
      departmentId: string | null;
      departmentName: string | null;
      agentId: string | null;
      agentName: string | null;
    };
  };
  headline: {
    eyebrow: string;
    summary: string;
    highlights: string[];
    concerns: string[];
    recommendations: string[];
  };
  kpis: ExecKpi[];
  sections: ExecSection[];
};

/* -------------------------------------------------------------------------- */
/* Parameter parsing & period windows                                         */
/* -------------------------------------------------------------------------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function readParam(
  input: URLSearchParams | Record<string, string | string[] | undefined>,
  key: string,
): string | undefined {
  if (input instanceof URLSearchParams) {
    return input.get(key) ?? undefined;
  }
  const value = input[key];
  return Array.isArray(value) ? value[0] : value;
}

function validDate(value: string | undefined): string | undefined {
  if (!value || !DATE_RE.test(value)) return undefined;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString().slice(0, 10);
}

export function parseExecutiveParams(
  input: URLSearchParams | Record<string, string | string[] | undefined>,
): ExecutiveParams {
  const rawPeriod = readParam(input, "period");
  const period: ExecutivePeriod =
    rawPeriod === "daily" ||
    rawPeriod === "weekly" ||
    rawPeriod === "monthly" ||
    rawPeriod === "quarterly"
      ? rawPeriod
      : "monthly";
  const date =
    validDate(readParam(input, "date")) ?? new Date().toISOString().slice(0, 10);
  const department = readParam(input, "department");
  const agent = readParam(input, "agent");
  return {
    period,
    date,
    departmentId: department && UUID_RE.test(department) ? department : undefined,
    agentId: agent && UUID_RE.test(agent) ? agent : undefined,
  };
}

type PeriodWindow = {
  since: Date;
  until: Date;
  prevSince: Date;
  prevUntil: Date;
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  label: string;
  previousLabel: string;
  periodLabel: string;
  days: number;
};

const DAY_MS = 24 * 3600_000;

function dayLabel(date: Date): string {
  return date.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function shortDayLabel(date: Date): string {
  return date.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function monthYearLabel(date: Date): string {
  return date.toLocaleDateString("en-NG", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function resolvePeriodWindow(period: ExecutivePeriod, anchor: string): PeriodWindow {
  const [y, m, d] = anchor.split("-").map((n) => Number(n));
  let start: Date;
  let end: Date;
  let prevStart: Date;
  let prevEnd: Date;

  if (period === "daily") {
    start = new Date(Date.UTC(y, m - 1, d));
    end = new Date(start.getTime() + DAY_MS);
    prevStart = new Date(start.getTime() - DAY_MS);
    prevEnd = start;
  } else if (period === "weekly") {
    const anchorDate = new Date(Date.UTC(y, m - 1, d));
    const dow = (anchorDate.getUTCDay() + 6) % 7; // Monday = 0
    start = new Date(anchorDate.getTime() - dow * DAY_MS);
    end = new Date(start.getTime() + 7 * DAY_MS);
    prevStart = new Date(start.getTime() - 7 * DAY_MS);
    prevEnd = start;
  } else if (period === "monthly") {
    start = new Date(Date.UTC(y, m - 1, 1));
    end = new Date(Date.UTC(y, m, 1));
    prevStart = new Date(Date.UTC(y, m - 2, 1));
    prevEnd = start;
  } else {
    const q = Math.floor((m - 1) / 3);
    start = new Date(Date.UTC(y, q * 3, 1));
    end = new Date(Date.UTC(y, q * 3 + 3, 1));
    prevStart = new Date(Date.UTC(y, q * 3 - 3, 1));
    prevEnd = start;
  }

  const inclusiveEnd = new Date(end.getTime() - 1);
  const inclusivePrevEnd = new Date(prevEnd.getTime() - 1);

  let label: string;
  let previousLabel: string;
  let periodLabel: string;
  if (period === "daily") {
    label = dayLabel(start);
    previousLabel = dayLabel(prevStart);
    periodLabel = "Daily Report";
  } else if (period === "weekly") {
    label = `${shortDayLabel(start)} - ${dayLabel(inclusiveEnd)}`;
    previousLabel = `${shortDayLabel(prevStart)} - ${dayLabel(inclusivePrevEnd)}`;
    periodLabel = "Weekly Report";
  } else if (period === "monthly") {
    label = monthYearLabel(start);
    previousLabel = monthYearLabel(prevStart);
    periodLabel = "Monthly Report";
  } else {
    const quarter = Math.floor(start.getUTCMonth() / 3) + 1;
    const prevQuarter = Math.floor(prevStart.getUTCMonth() / 3) + 1;
    label = `Q${quarter} ${start.getUTCFullYear()}`;
    previousLabel = `Q${prevQuarter} ${prevStart.getUTCFullYear()}`;
    periodLabel = "Quarterly Report";
  }

  return {
    since: start,
    until: end,
    prevSince: prevStart,
    prevUntil: prevEnd,
    from: isoDay(start),
    to: isoDay(inclusiveEnd),
    prevFrom: isoDay(prevStart),
    prevTo: isoDay(inclusivePrevEnd),
    label,
    previousLabel,
    periodLabel,
    days: Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS)),
  };
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

const growthPct = (current: number, previous: number | null): number | null => {
  if (previous === null || !Number.isFinite(previous) || previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
};

function kpi(
  key: string,
  label: string,
  value: number,
  format: ExecKpiFormat,
  opts: {
    previous?: number | null;
    goodDirection?: "up" | "down" | "neutral";
    sub?: string;
  } = {},
): ExecKpi {
  const previous = opts.previous ?? null;
  return {
    key,
    label,
    value,
    format,
    previous,
    growth: growthPct(value, previous),
    goodDirection: opts.goodDirection ?? "up",
    sub: opts.sub,
  };
}

function kpiText(k: ExecKpi): string {
  return formatExecKpiValue(k.value, k.format);
}

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const round1 = (value: number) => Math.round(value * 10) / 10;

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  pending: "Pending",
  resolved: "Resolved",
  closed: "Closed",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Completed",
  cancelled: "Cancelled",
  new: "New",
  answered: "Answered",
  completed: "Completed",
  missed: "Missed",
  failed: "Failed",
  busy: "Busy",
  "no-answer": "No answer",
  canceled: "Cancelled",
  inbound: "Inbound",
  outbound: "Outbound",
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

function prettyKey(key: string): string {
  const lower = key.toLowerCase();
  if (STATUS_LABELS[lower]) return STATUS_LABELS[lower];
  if (STATUS_LABELS[key]) return STATUS_LABELS[key];
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function breakdown(
  title: string,
  rows: { key: string; n: number }[],
  labels?: Record<string, string>,
): ExecBreakdown {
  return {
    title,
    items: rows.map((r) => ({
      label: labels?.[r.key] ?? prettyKey(String(r.key)),
      value: r.n,
    })),
  };
}

function series(
  title: string,
  points: { label?: string; day: string; [key: string]: unknown }[],
  definitions: { key: string; name: string }[],
): ExecSeries {
  return {
    title,
    labels: points.map((p) => p.label ?? String(p.day)),
    series: definitions.map((d) => ({
      name: d.name,
      values: points.map((p) => num(p[d.key])),
    })),
  };
}

function fmtMinutes(minutes: number): string {
  return formatExecMinutes(minutes);
}

/* -------------------------------------------------------------------------- */
/* Tasks analytics                                                            */
/* -------------------------------------------------------------------------- */

type TaskAnalytics = {
  created: number;
  completed: number;
  prevCreated: number;
  prevCompleted: number;
  active: number;
  overdue: number;
  inProgress: number;
  unassigned: number;
  byStatus: { key: string; n: number }[];
  byPriority: { key: string; n: number }[];
  agents: {
    name: string;
    created: number;
    completed: number;
    active: number;
    overdue: number;
  }[];
  activeTasks: {
    title: string;
    status: string;
    priority: string;
    assignee: string;
    dueAt: string | null;
    hoursToDue: number | null;
  }[];
};

async function fetchTaskAnalytics(
  tenantId: string,
  filters: { departmentId?: string; agentId?: string },
  sinceIso: string,
  untilIso: string,
  prevSinceIso: string,
  prevUntilIso: string,
): Promise<TaskAnalytics> {
  const conds: SQL[] = [sql`t.tenant_id = ${tenantId}`];
  if (filters.departmentId)
    conds.push(sql`t.department_id = ${filters.departmentId}::uuid`);
  if (filters.agentId) conds.push(sql`t.assignee_id = ${filters.agentId}::uuid`);
  const where = sql.join(conds, sql` and `);

  const [summaryRes, statusRes, priorityRes, agentRes, activeRes] =
    await Promise.all([
      db.execute(sql`
        select
          count(*) filter (where t.created_at >= ${sinceIso}::timestamptz and t.created_at < ${untilIso}::timestamptz)::int as created,
          count(*) filter (where t.status = 'done' and t.completed_at >= ${sinceIso}::timestamptz and t.completed_at < ${untilIso}::timestamptz)::int as completed,
          count(*) filter (where t.created_at >= ${prevSinceIso}::timestamptz and t.created_at < ${prevUntilIso}::timestamptz)::int as prev_created,
          count(*) filter (where t.status = 'done' and t.completed_at >= ${prevSinceIso}::timestamptz and t.completed_at < ${prevUntilIso}::timestamptz)::int as prev_completed,
          count(*) filter (where t.status in ('open','in_progress','blocked'))::int as active,
          count(*) filter (where t.status in ('open','in_progress','blocked') and t.due_at is not null and t.due_at < now())::int as overdue,
          count(*) filter (where t.status = 'in_progress')::int as in_progress,
          count(*) filter (where t.status in ('open','in_progress','blocked') and t.assignee_id is null)::int as unassigned
        from tasks t where ${where}
      `),
      db.execute(sql`
        select t.status as key, count(*)::int as n
        from tasks t
        where ${where} and t.created_at >= ${sinceIso}::timestamptz and t.created_at < ${untilIso}::timestamptz
        group by t.status order by n desc
      `),
      db.execute(sql`
        select t.priority as key, count(*)::int as n
        from tasks t
        where ${where} and t.created_at >= ${sinceIso}::timestamptz and t.created_at < ${untilIso}::timestamptz
        group by t.priority order by n desc
      `),
      db.execute(sql`
        select coalesce(u.name, 'Unassigned') as name,
          count(*) filter (where t.created_at >= ${sinceIso}::timestamptz and t.created_at < ${untilIso}::timestamptz)::int as created,
          count(*) filter (where t.status = 'done' and t.completed_at >= ${sinceIso}::timestamptz and t.completed_at < ${untilIso}::timestamptz)::int as completed,
          count(*) filter (where t.status in ('open','in_progress','blocked'))::int as active,
          count(*) filter (where t.status in ('open','in_progress','blocked') and t.due_at is not null and t.due_at < now())::int as overdue
        from tasks t
        left join users u on u.id = t.assignee_id
        where ${where}
        group by 1
        having count(*) filter (where t.created_at >= ${sinceIso}::timestamptz and t.created_at < ${untilIso}::timestamptz) > 0
          or count(*) filter (where t.status in ('open','in_progress','blocked')) > 0
        order by active desc, created desc
        limit 12
      `),
      db.execute(sql`
        select t.title, t.status, t.priority, coalesce(u.name, 'Unassigned') as assignee,
          t.due_at,
          extract(epoch from (t.due_at - now())) / 3600 as hours_to_due
        from tasks t
        left join users u on u.id = t.assignee_id
        where ${where} and t.status in ('open','in_progress','blocked')
        order by (t.due_at is null), t.due_at asc, t.created_at desc
        limit 12
      `),
    ]);

  const summary = (Array.isArray(summaryRes) ? summaryRes : (summaryRes as any).rows ?? [])[0] ?? {};
  const rows = (r: unknown): Record<string, any>[] =>
    Array.isArray(r) ? (r as Record<string, any>[]) : ((r as any).rows ?? []);
  const mapCounts = (r: unknown) =>
    rows(r).map((x) => ({ key: String(x.key ?? ""), n: num(x.n) }));

  return {
    created: num(summary.created),
    completed: num(summary.completed),
    prevCreated: num(summary.prev_created),
    prevCompleted: num(summary.prev_completed),
    active: num(summary.active),
    overdue: num(summary.overdue),
    inProgress: num(summary.in_progress),
    unassigned: num(summary.unassigned),
    byStatus: mapCounts(statusRes),
    byPriority: mapCounts(priorityRes),
    agents: rows(agentRes).map((r) => ({
      name: String(r.name),
      created: num(r.created),
      completed: num(r.completed),
      active: num(r.active),
      overdue: num(r.overdue),
    })),
    activeTasks: rows(activeRes).map((r) => ({
      title: String(r.title),
      status: String(r.status),
      priority: String(r.priority),
      assignee: String(r.assignee),
      dueAt: r.due_at ? String(r.due_at) : null,
      hoursToDue: r.hours_to_due === null || r.hours_to_due === undefined ? null : num(r.hours_to_due),
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Main builder                                                               */
/* -------------------------------------------------------------------------- */

export async function getExecutiveReport(
  actor: Actor,
  params: ExecutiveParams,
): Promise<ExecutiveReport> {
  const window = resolvePeriodWindow(params.period, params.date);
  const sinceIso = window.since.toISOString();
  const untilIso = window.until.toISOString();
  const prevSinceIso = window.prevSince.toISOString();
  const prevUntilIso = window.prevUntil.toISOString();

  const baseFilters: BiFilters = {
    module: "overview",
    range: "custom",
    from: window.from,
    to: window.to,
    agentId: params.agentId,
    departmentId: params.departmentId,
  };

  const [tenantRow, overview, departmentRow, agentRow, prevTicketRows] =
    await Promise.all([
      db
        .select({
          name: tenants.name,
          slug: tenants.slug,
          domain: tenants.domain,
          settings: tenants.settings,
        })
        .from(tenants)
        .where(eq(tenants.id, actor.tenantId))
        .limit(1),
      getBiReport(actor, baseFilters),
      params.departmentId
        ? db.execute(sql`
            select name from departments
            where id = ${params.departmentId}::uuid and tenant_id = ${actor.tenantId}
            limit 1
          `)
        : Promise.resolve([]),
      params.agentId
        ? db.execute(sql`
            select name from users
            where id = ${params.agentId}::uuid and tenant_id = ${actor.tenantId}
            limit 1
          `)
        : Promise.resolve([]),
      (async () => {
        const visible = visibleTicketSql(actor);
        const conds: SQL[] = [
          sql`tickets.tenant_id = ${actor.tenantId}`,
          visible,
        ];
        if (params.departmentId)
          conds.push(sql`tickets.department_id = ${params.departmentId}::uuid`);
        if (params.agentId)
          conds.push(sql`tickets.assignee_id = ${params.agentId}::uuid`);
        const where = sql.join(conds, sql` and `);
        return db.execute(sql`
          select
            count(*)::int as total,
            count(*) filter (where tickets.status in ('resolved','closed'))::int as resolved,
            coalesce(avg(extract(epoch from (tickets.first_response_at - tickets.created_at)) / 60) filter (where tickets.first_response_at is not null), 0)::float as avg_fr,
            coalesce(avg(extract(epoch from (tickets.resolved_at - tickets.created_at)) / 60) filter (where tickets.resolved_at is not null), 0)::float as avg_res,
            count(*) filter (where tickets.resolved_at is not null and tickets.due_at is not null and tickets.resolved_at <= tickets.due_at)::int as res_met,
            count(*) filter (where tickets.resolved_at is not null and tickets.due_at is not null and tickets.resolved_at > tickets.due_at)::int as res_breached,
            count(*) filter (where tickets.first_response_at is not null and tickets.first_response_due_at is not null and tickets.first_response_at <= tickets.first_response_due_at)::int as fr_met,
            count(*) filter (where tickets.first_response_at is not null and tickets.first_response_due_at is not null and tickets.first_response_at > tickets.first_response_due_at)::int as fr_breached,
            coalesce(avg(tickets.satisfaction_score) filter (where tickets.satisfaction_score is not null), 0)::float as csat_avg,
            count(tickets.satisfaction_score)::int as csat_count
          from tickets
          where ${where}
            and tickets.created_at >= ${prevSinceIso}::timestamptz
            and tickets.created_at < ${prevUntilIso}::timestamptz
        `);
      })(),
    ]);

  const tenant = tenantRow[0];
  const settings = getSettings(tenant?.settings);
  const rowsOf = (r: unknown): Record<string, any>[] =>
    Array.isArray(r) ? (r as Record<string, any>[]) : ((r as any).rows ?? []);
  const departmentName = rowsOf(departmentRow)[0]?.name
    ? String(rowsOf(departmentRow)[0].name)
    : null;
  const agentName = rowsOf(agentRow)[0]?.name
    ? String(rowsOf(agentRow)[0].name)
    : null;

  const cap = overview.meta.capabilities;
  const needsOps = cap.showKb || cap.showAutomation || cap.showAi;
  const canViewTasks = hasPermission(actor, "task.view");

  const [opsReport, billingReport, taskAnalytics] = await Promise.all([
    needsOps
      ? getBiReport(actor, { ...baseFilters, module: "operations" })
      : Promise.resolve(null),
    overview.availability.billing
      ? getBiReport(actor, { ...baseFilters, module: "billing" })
      : Promise.resolve(null),
    canViewTasks
      ? fetchTaskAnalytics(
          actor.tenantId,
          { departmentId: params.departmentId, agentId: params.agentId },
          sinceIso,
          untilIso,
          prevSinceIso,
          prevUntilIso,
        )
      : Promise.resolve(null),
  ]);

  const tickets = overview.tickets!;
  const agents = overview.agents!;
  const channels = overview.channels!;
  const chat = overview.chat ?? null;
  const calls = overview.calls ?? null;
  const csat = overview.csat!;
  const sla = overview.sla ?? null;
  const customers = overview.customers ?? null;
  const operations = opsReport?.operations ?? null;
  const billing = billingReport?.billing ?? null;

  const prevTicket = rowsOf(prevTicketRows)[0] ?? {};
  const prevResEval = num(prevTicket.res_met) + num(prevTicket.res_breached);
  const prevFrEval = num(prevTicket.fr_met) + num(prevTicket.fr_breached);
  const prevSlaCompliance =
    prevResEval + prevFrEval > 0
      ? Math.round(((num(prevTicket.res_met) + num(prevTicket.fr_met)) / (prevResEval + prevFrEval)) * 100)
      : 0;

  const ts = tickets.summary;
  const totalInteractions =
    ts.total + (chat?.summary.total ?? 0) + (calls?.summary.total ?? 0);
  const resolutionRate =
    ts.total > 0 ? Math.round((ts.resolvedInPeriod / ts.total) * 100) : 0;

  const brand = {
    name: tenant?.name ?? "Workspace",
    brandName: settings.portal.brandName || tenant?.name || "Workspace",
    tagline: settings.portal.tagline || "Customer experience & service operations",
    logoUrl: settings.portal.logoUrl || "",
    accentColor: settings.portal.accentColor || "#315D79",
    supportEmail: settings.portal.supportEmail || settings.email.fromEmail || "",
    domain: tenant?.domain ?? "",
    website: tenant?.domain
      ? tenant.domain.startsWith("http")
        ? tenant.domain
        : `https://${tenant.domain}`
      : "",
    footer: "Confidential - prepared for executive leadership",
  };

  /* ------------------------------- Executive KPIs ------------------------- */
  const execKpis: ExecKpi[] = [
    kpi("tickets_created", "Tickets created", ts.total, "int", {
      previous: ts.prevTotal,
      goodDirection: "neutral",
      sub: `Previous period: ${ts.prevTotal}`,
    }),
    kpi("tickets_resolved", "Tickets resolved", ts.resolvedInPeriod, "int", {
      previous: ts.prevResolved,
      goodDirection: "up",
      sub: `Previous period: ${ts.prevResolved}`,
    }),
    kpi("resolution_rate", "Resolution rate", resolutionRate, "pct", {
      previous: null,
      goodDirection: "up",
      sub: "Resolved in period as share of created",
    }),
    kpi("avg_first_response", "Avg first response", ts.avgFr, "minutes", {
      previous: num(prevTicket.avg_fr),
      goodDirection: "down",
      sub: "Across tickets created in period",
    }),
    kpi("avg_resolution", "Avg resolution time", ts.avgRes, "minutes", {
      previous: num(prevTicket.avg_res),
      goodDirection: "down",
      sub: "From creation to resolution",
    }),
    kpi("sla_compliance", "SLA compliance", ts.slaCompliance, "pct", {
      previous: prevSlaCompliance,
      goodDirection: "up",
      sub: `${ts.slaBreached} breaches in period`,
    }),
    kpi("csat_avg", "Customer satisfaction", csat.summary.combinedAvg, "score", {
      previous: null,
      goodDirection: "up",
      sub: `${csat.summary.totalResponses} responses`,
    }),
    kpi("open_backlog", "Open backlog", tickets.backlog.count, "int", {
      previous: null,
      goodDirection: "down",
      sub: `${tickets.backlog.overdue} overdue · ${tickets.backlog.unassigned} unassigned`,
    }),
    kpi("overdue_open", "Overdue open tickets", ts.overdueOpen, "int", {
      previous: null,
      goodDirection: "down",
      sub: `${ts.atRiskOpen} at risk within 4 hours`,
    }),
    kpi("chat_conversations", "Live chat conversations", chat?.summary.total ?? 0, "int", {
      previous: chat ? chat.summary.prevTotal : null,
      goodDirection: "neutral",
      sub: chat ? `${chat.summary.closed} closed · ${chat.summary.converted} converted` : "Chat module unavailable",
    }),
    kpi("calls_handled", "Calls handled", calls?.summary.total ?? 0, "int", {
      previous: calls ? calls.summary.prevTotal : null,
      goodDirection: "neutral",
      sub: calls ? `${calls.summary.answerRate}% answer rate` : "Call module unavailable",
    }),
    kpi("tasks_completed", "Tasks completed", taskAnalytics?.completed ?? 0, "int", {
      previous: taskAnalytics ? taskAnalytics.prevCompleted : null,
      goodDirection: "up",
      sub: taskAnalytics
        ? `${taskAnalytics.active} active · ${taskAnalytics.overdue} overdue`
        : "Task module unavailable",
    }),
  ];

  /* ------------------------------- Tickets -------------------------------- */
  const ticketInsights: string[] = [];
  if (ts.totalGrowth !== null) {
    ticketInsights.push(
      `Ticket volume ${ts.totalGrowth >= 0 ? "grew" : "declined"} ${Math.abs(ts.totalGrowth)}% versus the previous period (${ts.prevTotal} → ${ts.total}).`,
    );
  }
  ticketInsights.push(
    `Average first response was ${fmtMinutes(ts.avgFr)} and average resolution ${fmtMinutes(ts.avgRes)}; SLA compliance closed at ${ts.slaCompliance}%.`,
  );
  const topChannel = tickets.channel[0];
  if (topChannel) {
    ticketInsights.push(
      `${prettyKey(topChannel.key)} was the busiest intake channel with ${topChannel.n} ticket${topChannel.n === 1 ? "" : "s"}.`,
    );
  }
  const topDept = tickets.department[0];
  if (topDept) {
    ticketInsights.push(
      `${topDept.key} handled the largest share of demand (${topDept.n} tickets).`,
    );
  }
  if (tickets.backlog.overdue > 0 || ts.unassigned > 0) {
    ticketInsights.push(
      `Backlog risk: ${tickets.backlog.overdue} open tickets are overdue and ${tickets.backlog.unassigned} are unassigned.`,
    );
  }

  const ticketsSection: ExecSection = {
    key: "tickets",
    title: "Ticket Operations",
    summary: `${ts.total} tickets created and ${ts.resolvedInPeriod} resolved in ${window.label}. SLA compliance ${ts.slaCompliance}% with ${tickets.backlog.overdue} overdue open tickets.`,
    available: true,
    kpis: [
      kpi("total", "Tickets created", ts.total, "int", { previous: ts.prevTotal }),
      kpi("resolved", "Resolved in period", ts.resolvedInPeriod, "int", { previous: ts.prevResolved }),
      kpi("open", "Open", ts.open, "int", { sub: `${ts.pending} pending` }),
      kpi("unassigned", "Unassigned", ts.unassigned, "int", { goodDirection: "down" }),
      kpi("avg_fr", "Avg first response", ts.avgFr, "minutes", { previous: num(prevTicket.avg_fr), goodDirection: "down" }),
      kpi("avg_res", "Avg resolution", ts.avgRes, "minutes", { previous: num(prevTicket.avg_res), goodDirection: "down" }),
      kpi("sla", "SLA compliance", ts.slaCompliance, "pct", { previous: prevSlaCompliance }),
      kpi("overdue", "Overdue open", ts.overdueOpen, "int", { goodDirection: "down" }),
    ],
    series: [
      series("Volume trend", tickets.trend, [
        { key: "created", name: "Created" },
        { key: "resolved", name: "Resolved" },
      ]),
    ],
    breakdowns: [
      breakdown("Status mix", tickets.status),
      breakdown("Priority mix", tickets.priority),
      breakdown("Channel mix", tickets.channel),
      breakdown("Department mix", tickets.department),
      breakdown("Top categories", tickets.category),
      breakdown("Top tags", tickets.tags),
    ],
    tables: [
      {
        title: "Ageing backlog",
        description: "Open and pending tickets by age",
        columns: ["Age bucket", "Open tickets"],
        rows: tickets.aging.map((r) => [r.key, r.n]),
        numericColumns: [1],
      },
      {
        title: "Oldest open tickets",
        description: "Longest-waiting unresolved tickets",
        columns: ["Ticket", "Subject", "Status", "Priority", "Assignee", "Age"],
        rows: tickets.oldestTickets.map((r) => [
          `#${r.number}`,
          r.subject,
          prettyKey(r.status),
          prettyKey(r.priority),
          r.assignee,
          fmtMinutes(r.ageHours * 60),
        ]),
        numericColumns: [],
      },
      {
        title: "At-risk tickets",
        description: "Due within four hours or first-response overdue",
        columns: ["Ticket", "Subject", "Status", "Priority", "Assignee", "Hours to due"],
        rows: tickets.atRiskTickets.map((r) => [
          `#${r.number}`,
          r.subject,
          prettyKey(r.status),
          prettyKey(r.priority),
          r.assignee,
          round1(r.hoursToDue),
        ]),
        numericColumns: [5],
      },
    ],
    insights: ticketInsights,
  };

  /* ------------------------------- Agents --------------------------------- */
  const topAgents = [...agents.agents].sort((a, b) => b.resolved - a.resolved).slice(0, 5);
  const activeAgents = agents.agents.filter((a) => a.assigned > 0 || a.chats > 0 || a.calls > 0);
  const agentsSection: ExecSection = {
    key: "agents",
    title: "Team Performance",
    summary: `${activeAgents.length} team members handled work in the period. ${topAgents[0] ? `${topAgents[0].name} led with ${topAgents[0].resolved} tickets resolved.` : ""}`,
    available: true,
    kpis: [
      kpi("active_agents", "Active team members", activeAgents.length, "int"),
      kpi("tickets_resolved", "Tickets resolved", agents.agents.reduce((sum, a) => sum + a.resolved, 0), "int"),
      kpi("avg_csat", "Average CSAT", (() => {
        const withCsat = agents.agents.filter((a) => a.csatCount > 0);
        return withCsat.length
          ? round1(withCsat.reduce((s, a) => s + a.csat, 0) / withCsat.length)
          : 0;
      })(), "score"),
      kpi("tracked_minutes", "Tracked time", agents.agents.reduce((sum, a) => sum + a.trackedMinutes, 0), "minutes", {
        sub: `${agents.agents.reduce((sum, a) => sum + a.billableMinutes, 0)} billable minutes`,
      }),
    ],
    series: [],
    breakdowns: [
      breakdown("Availability", agents.availability),
      breakdown("Team volume", agents.teams.map((t) => ({ key: t.key, n: t.n }))),
    ],
    tables: [
      {
        title: "Agent scorecard",
        description: "Workload, throughput, response times, CSAT and SLA by agent",
        columns: [
          "Agent", "Assigned", "Resolved", "Open", "Avg first response", "Avg resolution",
          "CSAT", "SLA met", "SLA breached", "Chats", "Calls", "Tracked time",
        ],
        rows: agents.agents.map((a) => [
          a.name,
          a.assigned,
          a.resolved,
          a.open,
          fmtMinutes(a.avgFr),
          fmtMinutes(a.avgRes),
          a.csatCount > 0 ? round1(a.csat) : "-",
          a.slaMet,
          a.slaBreached,
          a.chats,
          a.calls,
          fmtMinutes(a.trackedMinutes),
        ]),
        numericColumns: [1, 2, 3, 6, 7, 8, 9, 10],
      },
    ],
    insights: topAgents.length
      ? [
          `Top resolver: ${topAgents[0].name} (${topAgents[0].resolved} resolved, CSAT ${topAgents[0].csatCount ? round1(topAgents[0].csat) : "n/a"}).`,
          `Highest CSAT: ${
            (() => {
              const best = agents.agents.filter((a) => a.csatCount >= 1).sort((a, b) => b.csat - a.csat)[0];
              return best ? `${best.name} (${round1(best.csat)} / 5 from ${best.csatCount} responses)` : "no responses yet";
            })()
          }.`,
        ]
      : ["No agent activity in this period."],
  };

  /* ------------------------------ Channels -------------------------------- */
  const channelsSection: ExecSection = {
    key: "channels",
    title: "Channel Performance",
    summary: `${channels.channels.length} channels active. ${chat ? `${chat.summary.total} live chat conversations` : ""}${chat && calls ? " and " : ""}${calls ? `${calls.summary.total} calls` : ""}${!chat && !calls ? "Omnichannel data across ticket intake channels." : " were handled in addition to ticket channels."}`,
    available: true,
    kpis: [
      kpi("channels_active", "Channels with volume", channels.channels.filter((c) => c.total > 0).length, "int"),
      kpi("tickets", "Tickets created", channels.channels.reduce((s, c) => s + c.total, 0), "int"),
      kpi("whatsapp_events", "WhatsApp events", channels.whatsappEvents, "int"),
      kpi("chat_calls", "Chats + calls", channels.chatTotal + channels.callTotal, "int", {
        sub: `${channels.chatTotal} chats · ${channels.callTotal} calls`,
      }),
    ],
    series: [],
    breakdowns: [
      breakdown("Tickets by channel", channels.channels.map((c) => ({ key: c.channel, n: c.total }))),
    ],
    tables: [
      {
        title: "Channel scorecard",
        columns: ["Channel", "Tickets", "Open", "Resolved", "Avg first response", "Avg resolution", "CSAT", "Positive %", "SLA compliance %"],
        rows: channels.channels.map((c) => [
          prettyKey(c.channel),
          c.total,
          c.open,
          c.resolved,
          fmtMinutes(c.avgFr),
          fmtMinutes(c.avgRes),
          c.csatCount > 0 ? round1(c.csat) : "-",
          c.csatCount > 0 ? c.csatPositivePct : "-",
          c.slaCompliance,
        ]),
        numericColumns: [1, 2, 3, 6, 7, 8],
      },
    ],
    insights: channels.channels[0]
      ? [`${prettyKey(channels.channels[0].channel)} produced the most tickets (${channels.channels[0].total}).`]
      : ["No channel activity recorded in this period."],
  };

  /* ------------------------------- Live chat ------------------------------ */
  const sections: ExecSection[] = [ticketsSection, agentsSection, channelsSection];

  if (chat) {
    sections.push({
      key: "chat",
      title: "Live Chat",
      summary: `${chat.summary.total} conversations started (${chat.summary.growth !== null ? `${chat.summary.growth >= 0 ? "+" : ""}${chat.summary.growth}%` : "no prior baseline"}), ${chat.summary.closed} resolved, ${chat.summary.converted} converted to tickets.`,
      available: true,
      kpis: [
        kpi("conversations", "Conversations", chat.summary.total, "int", { previous: chat.summary.prevTotal, goodDirection: "neutral" }),
        kpi("closed", "Resolved / closed", chat.summary.closed, "int"),
        kpi("converted", "Converted to tickets", chat.summary.converted, "int"),
        kpi("avg_fr", "Avg first response", chat.quality.avgFr, "minutes", { goodDirection: "down" }),
        kpi("avg_handle", "Avg handle time", chat.quality.avgHandle, "minutes", { goodDirection: "down" }),
        kpi("csat", "Chat CSAT", chat.summary.csatAvg, "score", { sub: `${chat.summary.csatCount} responses` }),
        kpi("visitors", "Visitors", chat.visitors.total, "int", { sub: `${chat.visitors.newVisitors} new · ${chat.visitors.identified} identified` }),
        kpi("unassigned", "Unassigned", chat.summary.unassigned, "int", { goodDirection: "down" }),
      ],
      series: [
        series("Conversation trend", chat.trend, [
          { key: "created", name: "Started" },
          { key: "closed", name: "Closed" },
        ]),
      ],
      breakdowns: [
        breakdown("Status mix", chat.status),
        breakdown("Priority mix", chat.priority),
        breakdown("Message authors", chat.messages),
        breakdown("Visitor geography", chat.visitors.geo),
      ],
      tables: [
        {
          title: "Chat agent performance",
          columns: ["Agent", "Conversations", "Closed", "CSAT", "Responses"],
          rows: chat.agents.map((a) => [a.name, a.conversations, a.closed, a.csatCount > 0 ? round1(a.csat) : "-", a.csatCount]),
          numericColumns: [1, 2, 3, 4],
        },
      ],
      insights: [
        `${chat.summary.csatPositive} of ${chat.summary.csatCount} chat ratings were positive.`,
        `Average first response was ${fmtMinutes(chat.quality.avgFr)} across ${chat.quality.responded} responded conversations.`,
      ],
    });
  }

  /* --------------------------------- Calls -------------------------------- */
  if (calls) {
    sections.push({
      key: "calls",
      title: "Call Centre",
      summary: `${calls.summary.total} calls (${calls.summary.inbound} inbound, ${calls.summary.outbound} outbound) with a ${calls.summary.answerRate}% answer rate and ${fmtMinutes(calls.summary.talkSeconds / 60)} total talk time.`,
      available: true,
      kpis: [
        kpi("calls", "Total calls", calls.summary.total, "int", { previous: calls.summary.prevTotal, goodDirection: "neutral" }),
        kpi("answered", "Answered", calls.summary.answered, "int"),
        kpi("missed", "Missed", calls.summary.missed, "int", { goodDirection: "down" }),
        kpi("answer_rate", "Answer rate", calls.summary.answerRate, "pct"),
        kpi("avg_talk", "Avg talk time", calls.summary.avgSeconds / 60, "minutes", { goodDirection: "down" }),
        kpi("talk_time", "Total talk time", calls.summary.talkSeconds / 60, "minutes"),
        kpi("linked_tickets", "Linked tickets", calls.summary.linkedTickets, "int"),
        kpi("linked_chats", "Linked chats", calls.summary.linkedChats, "int"),
      ],
      series: [
        series("Call trend", calls.trend, [
          { key: "calls", name: "Calls" },
          { key: "answered", name: "Answered" },
        ]),
      ],
      breakdowns: [
        breakdown("Call direction", calls.direction),
        breakdown("Call status", calls.status),
        breakdown("Top dispositions", calls.dispositions),
        breakdown("IVR menus", calls.ivr),
      ],
      tables: [
        {
          title: "Call agent performance",
          columns: ["Agent", "Calls", "Answered", "Talk time", "Avg talk"],
          rows: calls.agents.map((a) => [a.name, a.calls, a.answered, fmtMinutes(a.talkSeconds / 60), fmtMinutes(a.avgSeconds / 60)]),
          numericColumns: [1, 2],
        },
      ],
      insights: [
        `Answer rate was ${calls.summary.answerRate}% with ${calls.summary.missed} missed calls.`,
        `${calls.voicemail.total} voicemails received; ${calls.voicemail.fresh} still new.`,
      ],
    });
  }

  /* --------------------------------- CSAT --------------------------------- */
  sections.push({
    key: "csat",
    title: "Customer Satisfaction",
    summary: `${csat.summary.totalResponses} responses with a combined average of ${csat.summary.combinedAvg} / 5. Ticket CSAT averaged ${round1(csat.summary.ticket.avg)} / 5 from ${csat.summary.ticket.responses} responses.`,
    available: true,
    kpis: [
      kpi("combined", "Combined CSAT", csat.summary.combinedAvg, "score", { sub: `${csat.summary.totalResponses} responses` }),
      kpi("ticket_avg", "Ticket CSAT", csat.summary.ticket.avg, "score", { sub: `${csat.summary.ticket.responses} responses` }),
      kpi("positive", "Positive sentiment", csat.summary.ticket.positivePct, "pct"),
      kpi("response_rate", "Survey response rate", csat.summary.ticket.responseRate, "pct", { sub: `${csat.summary.ticket.sent} surveys sent` }),
      kpi("chat_avg", "Chat CSAT", csat.summary.chat.avg, "score", { sub: `${csat.summary.chat.responses} responses` }),
      kpi("negative", "Negative responses", csat.summary.ticket.negative, "int", { goodDirection: "down" }),
    ],
    series: [
      series("CSAT trend", csat.trend, [
        { key: "avgScore", name: "Average score" },
        { key: "responses", name: "Responses" },
      ]),
    ],
    breakdowns: [
      breakdown("Ticket rating distribution", csat.ticketDistribution.map((r) => ({ key: `${r.score} star`, n: r.n }))),
      breakdown("Chat rating distribution", csat.chatDistribution.map((r) => ({ key: `${r.score} star`, n: r.n }))),
    ],
    tables: [
      {
        title: "Recent ticket feedback",
        columns: ["Reference", "Subject", "Rating", "Customer", "Assignee", "Comment"],
        rows: csat.feedback.map((f) => [
          f.reference,
          f.subject ?? "-",
          f.rating,
          f.customer,
          f.assignee,
          f.comment ?? "-",
        ]),
      },
      {
        title: "CSAT by agent",
        columns: ["Agent", "Responses", "CSAT"],
        rows: csat.agents.map((a) => [a.name, a.responses, round1(a.csat)]),
        numericColumns: [1, 2],
      },
    ],
    insights: [
      `${csat.summary.ticket.positive} positive and ${csat.summary.ticket.negative} negative ticket ratings were recorded.`,
    ],
  });

  /* ---------------------------------- SLA --------------------------------- */
  if (sla) {
    sections.push({
      key: "sla",
      title: "SLA & Escalations",
      summary: `${tickets.summary.slaCompliance}% overall SLA compliance across first response and resolution. ${tickets.summary.slaBreached} breaches recorded in the period.`,
      available: true,
      kpis: [
        kpi("compliance", "Overall compliance", tickets.summary.slaCompliance, "pct"),
        kpi("first_response", "First response SLA", tickets.summary.slaFirstResponseRate, "pct"),
        kpi("resolution", "Resolution SLA", tickets.summary.slaResolutionRate, "pct"),
        kpi("breached", "Breaches", tickets.summary.slaBreached, "int", { goodDirection: "down" }),
        kpi("alerts", "SLA alerts", sla.alerts, "int", { goodDirection: "down" }),
        kpi("risk", "Tickets at risk", sla.riskTickets.length, "int", { goodDirection: "down" }),
      ],
      series: [
        series("SLA outcomes", sla.trend, [
          { key: "met", name: "Met" },
          { key: "breached", name: "Breached" },
        ]),
      ],
      breakdowns: [],
      tables: [
        {
          title: "SLA by policy",
          columns: ["Policy", "Tickets", "First response %", "Resolution %", "Compliance %"],
          rows: sla.policies.map((p) => [p.name, p.total, p.firstResponseRate, p.resolutionRate, p.compliance]),
          numericColumns: [1, 2, 3, 4],
        },
        {
          title: "SLA by priority",
          columns: ["Priority", "Tickets", "First response %", "Resolution %", "Breaches", "Compliance %"],
          rows: sla.priorities.map((p) => [prettyKey(p.priority), p.total, p.firstResponseRate, p.resolutionRate, p.breached, p.compliance]),
          numericColumns: [1, 2, 3, 4, 5],
        },
        {
          title: "Open tickets by due date",
          columns: ["Ticket", "Subject", "Priority", "Assignee", "Due", "Hours to due"],
          rows: sla.riskTickets.map((r) => [
            `#${r.number}`,
            r.subject,
            prettyKey(r.priority),
            r.assignee,
            r.dueAt ? r.dueAt.slice(0, 16).replace("T", " ") : "-",
            round1(r.hoursToDue),
          ]),
          numericColumns: [5],
        },
      ],
      insights: [
        `First response SLA met ${tickets.summary.slaFirstResponseRate}% and resolution SLA met ${tickets.summary.slaResolutionRate}%.`,
        `${tickets.summary.slaBreached} SLA breaches were recorded; ${sla.riskTickets.length} open tickets are due within 4 hours or already at risk.`,
      ],
    });
  }

  /* ------------------------------- Customers ------------------------------ */
  if (customers) {
    sections.push({
      key: "customers",
      title: "Customers & Accounts",
      summary: `${customers.summary.total} customers on record, ${customers.summary.newInPeriod} new in ${window.label}. ${customers.summary.companies} organisations and a ${customers.summary.repeatRate}% repeat-customer rate.`,
      available: true,
      kpis: [
        kpi("total", "Total customers", customers.summary.total, "int"),
        kpi("new", "New customers", customers.summary.newInPeriod, "int"),
        kpi("companies", "Organisations", customers.summary.companies, "int"),
        kpi("repeat_rate", "Repeat customer rate", customers.summary.repeatRate, "pct"),
        kpi("chat_matched", "Matched to chat visitors", customers.summary.chatMatched, "int"),
      ],
      series: [
        series("New customers", customers.trend, [{ key: "new_customers", name: "New customers" }]),
      ],
      breakdowns: [],
      tables: [
        {
          title: "Top customers",
          columns: ["Customer", "Company", "Tickets", "Open", "Resolved", "CSAT"],
          rows: customers.topCustomers.map((c) => [
            c.name,
            c.company ?? "-",
            c.total,
            c.open,
            c.resolved,
            c.csatCount > 0 ? round1(c.csat) : "-",
          ]),
          numericColumns: [2, 3, 4, 5],
        },
        {
          title: "Top organisations",
          columns: ["Organisation", "Contacts", "Tickets", "Open", "Resolved", "CSAT"],
          rows: customers.organisations.map((o) => [
            o.name,
            o.contacts,
            o.total,
            o.open,
            o.resolved,
            o.csat ? round1(o.csat) : "-",
          ]),
          numericColumns: [1, 2, 3, 4, 5],
        },
      ],
      insights: [
        `${customers.summary.repeat} repeat customers versus ${customers.summary.oneTime} one-time customers.`,
      ],
    });
  }

  /* --------------------------------- Tasks -------------------------------- */
  if (taskAnalytics) {
    const ta = taskAnalytics;
    const taskCompletionRate = ta.created > 0 ? Math.round((ta.completed / ta.created) * 100) : 0;
    sections.push({
      key: "tasks",
      title: "Tasks & Internal Work",
      summary: `${ta.created} tasks created and ${ta.completed} completed in ${window.label}. ${ta.active} tasks remain active, ${ta.overdue} of them overdue.`,
      available: true,
      kpis: [
        kpi("created", "Tasks created", ta.created, "int", { previous: ta.prevCreated, goodDirection: "neutral" }),
        kpi("completed", "Tasks completed", ta.completed, "int", { previous: ta.prevCompleted, goodDirection: "up" }),
        kpi("completion_rate", "Completion rate", taskCompletionRate, "pct"),
        kpi("active", "Active tasks", ta.active, "int", { goodDirection: "down", sub: `${ta.inProgress} in progress` }),
        kpi("overdue", "Overdue tasks", ta.overdue, "int", { goodDirection: "down" }),
        kpi("unassigned", "Unassigned tasks", ta.unassigned, "int", { goodDirection: "down" }),
      ],
      series: [],
      breakdowns: [
        breakdown("Tasks by status", ta.byStatus),
        breakdown("Tasks by priority", ta.byPriority),
      ],
      tables: [
        {
          title: "Task workload by assignee",
          columns: ["Assignee", "Created", "Completed", "Active", "Overdue"],
          rows: ta.agents.map((a) => [a.name, a.created, a.completed, a.active, a.overdue]),
          numericColumns: [1, 2, 3, 4],
        },
        {
          title: "Active task register",
          columns: ["Task", "Status", "Priority", "Assignee", "Due"],
          rows: ta.activeTasks.map((t) => [
            t.title,
            prettyKey(t.status),
            prettyKey(t.priority),
            t.assignee,
            t.dueAt
              ? t.dueAt.slice(0, 16).replace("T", " ") + (t.hoursToDue !== null && t.hoursToDue < 0 ? " (overdue)" : "")
              : "-",
          ]),
        },
      ],
      insights: [
        `${ta.completed} of ${ta.created} tasks created in the period were completed (${taskCompletionRate}%).`,
        ta.overdue > 0
          ? `${ta.overdue} active tasks are past their due date and need attention.`
          : "No active tasks are overdue.",
      ],
    });
  }

  /* ------------------------------- Operations ----------------------------- */
  if (operations) {
    const o = operations;
    sections.push({
      key: "operations",
      title: "Operations, Automation & AI",
      summary: `${o.kb.total} knowledge base articles (${o.kb.newInPeriod} new), ${o.automation.runs} automation runs, ${o.automation.approvals.total} approvals and ${o.ai.total} AI interactions.`,
      available: true,
      kpis: [
        kpi("kb_articles", "KB articles", o.kb.total, "int", { sub: `${o.kb.published} published` }),
        kpi("kb_views", "KB views", o.kb.views, "int"),
        kpi("automation_runs", "Automation runs", o.automation.runs, "int", { sub: `${o.automation.activeRules} active rules` }),
        kpi("approvals_pending", "Pending approvals", o.automation.approvals.pending, "int", { goodDirection: "down" }),
        kpi("ai_interactions", "AI interactions", o.ai.total, "int", { sub: `${o.ai.succeeded} succeeded` }),
        kpi("ai_latency", "Avg AI latency", o.ai.avgLatencyMs, "int", { sub: "milliseconds" }),
      ],
      series: [],
      breakdowns: [
        breakdown("Articles by category", o.kb.categories),
        breakdown("Top automation rules", o.automation.topRules),
        breakdown("Workflow outcomes", o.automation.workflowRuns),
        breakdown("AI interactions by kind", o.ai.byKind.map((r) => ({ key: r.key, n: r.n }))),
      ],
      tables: [
        {
          title: "Top knowledge base articles",
          columns: ["Title", "Category", "Published", "Views"],
          rows: o.kb.topArticles.map((a) => [a.title, a.category, a.published ? "Yes" : "No", a.views]),
          numericColumns: [3],
        },
      ],
      insights: [
        `Knowledge base views reached ${o.kb.views}; automation executed ${o.automation.runs} runs across ${o.automation.activeRules} active rules.`,
        `AI handled ${o.ai.total} interactions with ${o.ai.failed} failures and ${o.ai.promptTokens + o.ai.completionTokens} total tokens.`,
      ],
    });
  }

  /* --------------------------------- Billing ------------------------------ */
  if (billing) {
    const b = billing;
    sections.push({
      key: "billing",
      title: "Billing & Revenue",
      summary: `${b.invoiceTotal} invoices issued in the period with NGN ${Math.round(b.invoiceCollected).toLocaleString("en-NG")} collected and NGN ${Math.round(b.invoiceOutstanding).toLocaleString("en-NG")} outstanding.`,
      available: true,
      kpis: [
        kpi("invoices", "Invoices in period", b.invoiceTotal, "int"),
        kpi("collected", "Collected", b.invoiceCollected, "currency"),
        kpi("outstanding", "Outstanding", b.invoiceOutstanding, "currency", { goodDirection: "down" }),
        kpi("payments", "Payments in period", b.paymentsTotal, "int"),
        kpi("payments_succeeded", "Payments succeeded", b.paymentsSucceeded, "currency"),
        kpi("payments_failed", "Failed payments", b.paymentsFailed, "int", { goodDirection: "down" }),
      ],
      series: [],
      breakdowns: [
        breakdown("Invoices by status", b.invoices.map((r) => ({ key: r.key, n: r.n }))),
        breakdown("Payments by status", b.payments.map((r) => ({ key: r.key, n: r.n }))),
      ],
      tables: [
        {
          title: "Invoices by status",
          columns: ["Status", "Invoices", "Amount (NGN)"],
          rows: b.invoices.map((r) => [prettyKey(r.key), r.n, Math.round(r.amount)]),
          numericColumns: [1, 2],
        },
        {
          title: "Payments by status",
          columns: ["Status", "Payments", "Amount (NGN)"],
          rows: b.payments.map((r) => [prettyKey(r.key), r.n, Math.round(r.amount)]),
          numericColumns: [1, 2],
        },
      ],
      insights: b.subscription
        ? [`Current subscription: ${b.subscription.plan} (${b.subscription.status}), billed ${b.subscription.billingCycle.toLowerCase()} at NGN ${b.subscription.priceNgn.toLocaleString("en-NG")}.`]
        : ["No active billing subscription."],
    });
  }

  /* --------------------------- Narrative & highlights --------------------- */
  const highlights: string[] = [];
  const concerns: string[] = [];
  const recommendations: string[] = [];

  highlights.push(
    `Handled ${totalInteractions.toLocaleString("en-NG")} customer interactions: ${ts.total} tickets${chat ? `, ${chat.summary.total} chats` : ""}${calls ? ` and ${calls.summary.total} calls` : ""}.`,
  );
  if (ts.resolvedInPeriod > 0) {
    highlights.push(
      `Resolved ${ts.resolvedInPeriod} tickets at an average resolution time of ${fmtMinutes(ts.avgRes)}.`,
    );
  }
  if (ts.slaCompliance >= 90) {
    highlights.push(`SLA compliance held strong at ${ts.slaCompliance}% with ${ts.slaBreached} breaches.`);
  }
  if (csat.summary.totalResponses > 0) {
    highlights.push(
      `Customers rated support ${csat.summary.combinedAvg} / 5 across ${csat.summary.totalResponses} responses.`,
    );
  }
  if (taskAnalytics && taskAnalytics.completed > 0) {
    highlights.push(
      `Teams closed ${taskAnalytics.completed} tasks, with ${taskAnalytics.active} active in the pipeline.`,
    );
  }
  if (billing && billing.invoiceCollected > 0) {
    highlights.push(
      `Collected NGN ${Math.round(billing.invoiceCollected).toLocaleString("en-NG")} in the period.`,
    );
  }
  if (!highlights.length) highlights.push("Operations remained stable with no material activity recorded.");

  if (ts.slaBreached > 0) {
    concerns.push(`${ts.slaBreached} SLA breaches were recorded; first-response compliance was ${ts.slaFirstResponseRate}%.`);
  }
  if (tickets.backlog.overdue > 0) {
    concerns.push(`${tickets.backlog.overdue} open tickets are past their due date, with ${tickets.backlog.unassigned} unassigned.`);
  }
  if (ts.totalGrowth !== null && ts.totalGrowth > 20) {
    concerns.push(`Ticket volume increased ${ts.totalGrowth}% versus the previous period — capacity should be checked.`);
  }
  if (csat.summary.totalResponses > 0 && csat.summary.combinedAvg < 4) {
    concerns.push(`Customer satisfaction averaged ${csat.summary.combinedAvg} / 5, below the 4.0 target.`);
  }
  if (calls && calls.summary.missed > 0 && calls.summary.answerRate < 85) {
    concerns.push(`Call answer rate was ${calls.summary.answerRate}% (${calls.summary.missed} missed calls).`);
  }
  if (taskAnalytics && taskAnalytics.overdue > 0) {
    concerns.push(`${taskAnalytics.overdue} active tasks are overdue across the team.`);
  }
  if (!concerns.length) concerns.push("No material risks were detected in the reporting period.");

  if (tickets.backlog.overdue > 0 || (taskAnalytics?.overdue ?? 0) > 0) {
    recommendations.push("Run a backlog clearing sprint focused on overdue tickets and tasks; reassign unowned work.");
  }
  if (ts.slaCompliance < 95) {
    recommendations.push("Review SLA policies and staffing during peak intake windows to lift compliance above 95%.");
  }
  if (csat.summary.totalResponses > 0 && csat.summary.combinedAvg < 4.5) {
    recommendations.push("Coach the team on the lowest-rated interactions and close the loop on detractor feedback.");
  }
  if (ts.totalGrowth !== null && ts.totalGrowth > 10) {
    recommendations.push("Compare channel mix and knowledge-base coverage to deflect rising demand.");
  }
  recommendations.push("Continue weekly executive reviews with this report to track trend consistency across periods.");

  const headlineSummary = `${window.periodLabel} for ${brand.brandName} covering ${window.label}. ${ts.total} tickets were created and ${ts.resolvedInPeriod} resolved (${resolutionRate}% resolution rate) with ${ts.slaCompliance}% SLA compliance and ${csat.summary.combinedAvg} / 5 CSAT.${taskAnalytics ? ` ${taskAnalytics.completed} tasks were completed.` : ""}`;

  return {
    title: "Executive Report",
    subtitle: `${window.periodLabel} · ${window.label}`,
    brand,
    meta: {
      period: params.period,
      periodLabel: window.periodLabel,
      from: window.from,
      to: window.to,
      label: window.label,
      previousFrom: window.prevFrom,
      previousTo: window.prevTo,
      previousLabel: window.previousLabel,
      days: window.days,
      generatedAt: new Date().toISOString(),
      generatedBy: { name: actor.name, email: actor.email },
      filters: {
        departmentId: params.departmentId ?? null,
        departmentName,
        agentId: params.agentId ?? null,
        agentName,
      },
    },
    headline: {
      eyebrow: "Executive intelligence across all modules",
      summary: headlineSummary,
      highlights,
      concerns,
      recommendations,
    },
    kpis: execKpis,
    sections,
  };
}

export type ExecutiveReportRow = { label: string; value: string };

/** Plain-text KPI value for use in WhatsApp/email summaries if needed. */
export function executiveKpiText(k: ExecKpi): string {
  return kpiText(k);
}
