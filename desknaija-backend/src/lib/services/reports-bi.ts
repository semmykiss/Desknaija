/**
 * DeskNaija Business Intelligence (BI) report service.
 *
 * A Freshdesk / Zoho Desk-style reporting layer covering every module:
 * tickets, agents, channels, live chat, calls, CSAT, SLA, customers,
 * operations (knowledge base, automation, AI) and billing.
 *
 * Every figure is tenant-scoped and respects the actor's visibility rules
 * (`visibleTicketSql`, chat scope, permission + feature-flag gates).
 * Both the server-rendered `/dashboard/reports` page and the CSV export
 * API route read from this single service.
 */
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { visibleTicketSql, visibleTicketSqlAlias } from "@/lib/authz/scope";
import { chatRestrictToUserId } from "@/lib/authz/chat";
import { hasPermission, type Actor } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";

/* -------------------------------------------------------------------------- */
/* Public catalog                                                             */
/* -------------------------------------------------------------------------- */

export type BiModule =
  | "overview"
  | "tickets"
  | "agents"
  | "channels"
  | "chat"
  | "calls"
  | "csat"
  | "sla"
  | "customers"
  | "operations"
  | "billing";

export const BI_MODULES: {
  key: BiModule;
  label: string;
  description: string;
}[] = [
  {
    key: "overview",
    label: "Overview",
    description: "Executive summary across every module",
  },
  {
    key: "tickets",
    label: "Tickets",
    description: "Volume, resolution, backlog and ageing",
  },
  {
    key: "agents",
    label: "Agents",
    description: "Workload, output and satisfaction by agent",
  },
  {
    key: "channels",
    label: "Channels",
    description: "Email, portal, chat, WhatsApp and more",
  },
  {
    key: "chat",
    label: "Live Chat",
    description: "Conversations, response times and visitors",
  },
  {
    key: "calls",
    label: "Calls",
    description: "Call volume, outcomes and telephony",
  },
  {
    key: "csat",
    label: "CSAT",
    description: "Satisfaction scores, feedback and trends",
  },
  {
    key: "sla",
    label: "SLA",
    description: "First response and resolution compliance",
  },
  {
    key: "customers",
    label: "Customers",
    description: "Contacts, organisations and repeat demand",
  },
  {
    key: "operations",
    label: "Operations",
    description: "Knowledge base, automation and AI usage",
  },
  {
    key: "billing",
    label: "Billing",
    description: "Invoicing, payments and revenue",
  },
];

export const BI_RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "custom", label: "Custom range" },
] as const;

/** Pre-built report library (Freshdesk / Zoho Desk style catalog). */
export const REPORT_CATALOG: {
  id: string;
  title: string;
  description: string;
  module: BiModule;
  tag: string;
}[] = [
  {
    id: "ticket-volume",
    title: "Ticket volume",
    description: "Created versus resolved demand over time, with growth against the previous period.",
    module: "tickets",
    tag: "Tickets",
  },
  {
    id: "resolution-time",
    title: "Resolution & response time",
    description: "Average, median and bucketed first response and resolution performance.",
    module: "tickets",
    tag: "Tickets",
  },
  {
    id: "backlog-aging",
    title: "Backlog & ticket ageing",
    description: "Open backlog grouped by age, oldest unresolved tickets and overdue work.",
    module: "tickets",
    tag: "Tickets",
  },
  {
    id: "busiest-times",
    title: "Busiest times",
    description: "When tickets and calls arrive across the week to plan rosters.",
    module: "tickets",
    tag: "Tickets",
  },
  {
    id: "agent-performance",
    title: "Agent performance",
    description: "Assigned, resolved, response and resolution times, CSAT and SLA per agent.",
    module: "agents",
    tag: "Agents",
  },
  {
    id: "agent-workload",
    title: "Agent workload",
    description: "Active load, availability and tracked time across the team.",
    module: "agents",
    tag: "Agents",
  },
  {
    id: "channel-performance",
    title: "Channel performance",
    description: "Ticket outcomes, response times and CSAT split by channel.",
    module: "channels",
    tag: "Channels",
  },
  {
    id: "chat-analytics",
    title: "Live chat analytics",
    description: "Conversations, first response, handle time, conversions and visitor intelligence.",
    module: "chat",
    tag: "Live Chat",
  },
  {
    id: "call-analytics",
    title: "Call centre analytics",
    description: "Call volume, answer rate, talk time, dispositions and agent outcomes.",
    module: "calls",
    tag: "Calls",
  },
  {
    id: "csat-feedback",
    title: "CSAT & feedback",
    description: "Combined satisfaction score, rating distribution, comments and agent CSAT.",
    module: "csat",
    tag: "CSAT",
  },
  {
    id: "sla-compliance",
    title: "SLA compliance",
    description: "First response and resolution attainment by policy, priority and agent.",
    module: "sla",
    tag: "SLA",
  },
  {
    id: "customer-report",
    title: "Customers & companies",
    description: "Top contacts, organisations, repeat demand and satisfaction.",
    module: "customers",
    tag: "Customers",
  },
  {
    id: "kb-usage",
    title: "Knowledge base usage",
    description: "Published content, article views and deflection signals.",
    module: "operations",
    tag: "Operations",
  },
  {
    id: "automation-ai",
    title: "Automation & AI operations",
    description: "Rule runs, workflow outcomes, approval latency and AI assistant usage.",
    module: "operations",
    tag: "Operations",
  },
  {
    id: "billing-revenue",
    title: "Billing & revenue",
    description: "Invoices raised, payments collected, outstanding balances and failed charges.",
    module: "billing",
    tag: "Billing",
  },
];

/* -------------------------------------------------------------------------- */
/* Filters & time window                                                      */
/* -------------------------------------------------------------------------- */

export type BiFilters = {
  module: BiModule;
  range: "7" | "30" | "90" | "custom";
  from?: string;
  to?: string;
  agentId?: string;
  departmentId?: string;
  status?: string;
  channel?: string;
  priority?: string;
  type?: string;
  minRating?: number;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/i;
const CHANNELS = new Set([
  "email",
  "portal",
  "chat",
  "call",
  "whatsapp",
  "api",
  "facebook",
  "instagram",
  "x",
  "sms",
]);
const PRIORITIES = new Set(["low", "medium", "high", "urgent"]);
const STATUSES = new Set(["open", "pending", "resolved", "closed"]);
const MODULE_KEYS = new Set<string>(BI_MODULES.map((m) => m.key));

type SearchParamsInput =
  | Record<string, string | string[] | undefined>
  | URLSearchParams;

function readParam(input: SearchParamsInput, key: string): string | undefined {
  if (input instanceof URLSearchParams) return input.get(key) ?? undefined;
  const value = input[key];
  return Array.isArray(value) ? value[0] : value;
}

function validDate(value: string | undefined): string | undefined {
  if (!value || !DATE_RE.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? undefined : value;
}

export function parseBiFilters(input: SearchParamsInput): BiFilters {
  const rawModule = readParam(input, "module") ?? "overview";
  const module = (MODULE_KEYS.has(rawModule)
    ? rawModule
    : "overview") as BiModule;

  let from = validDate(readParam(input, "from"));
  let to = validDate(readParam(input, "to"));
  if (from && to && from > to) [from, to] = [to, from];

  const rawRange = readParam(input, "range");
  let range: BiFilters["range"];
  if (rawRange === "custom") {
    range = from && to ? "custom" : "30";
  } else if (rawRange === "7" || rawRange === "30" || rawRange === "90") {
    range = rawRange;
  } else {
    range = from && to ? "custom" : "30";
  }
  if (range !== "custom") {
    from = undefined;
    to = undefined;
  }

  const rawAgent = readParam(input, "agent");
  const rawDepartment = readParam(input, "department");
  const rawStatus = readParam(input, "status");
  const rawChannel = readParam(input, "channel");
  const rawPriority = readParam(input, "priority");
  const rawType = readParam(input, "type");
  const rawRating = Number(readParam(input, "minRating"));

  return {
    module,
    range,
    from,
    to,
    agentId: rawAgent && UUID_RE.test(rawAgent) ? rawAgent : undefined,
    departmentId:
      rawDepartment && UUID_RE.test(rawDepartment) ? rawDepartment : undefined,
    status: rawStatus && /^[a-z0-9_-]{1,60}$/i.test(rawStatus) ? rawStatus : undefined,
    channel: rawChannel && CHANNELS.has(rawChannel) ? rawChannel : undefined,
    priority: rawPriority && PRIORITIES.has(rawPriority) ? rawPriority : undefined,
    type: rawType && SLUG_RE.test(rawType) ? rawType : undefined,
    minRating:
      Number.isInteger(rawRating) && rawRating >= 1 && rawRating <= 5
        ? rawRating
        : undefined,
  };
}

export function isKnownStatus(status: string | undefined): boolean {
  return Boolean(status && STATUSES.has(status));
}

export type BiWindow = {
  sinceIso: string;
  untilIso: string;
  prevSinceIso: string;
  prevUntilIso: string;
  days: number;
  from: string;
  to: string;
  label: string;
};

function fmtDay(date: Date): string {
  return date.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function resolveBiWindow(
  filters: BiFilters,
  now: Date = new Date(),
): BiWindow {
  if (filters.range === "custom" && filters.from && filters.to) {
    const end = new Date(`${filters.to}T23:59:59.999Z`);
    let start = new Date(`${filters.from}T00:00:00.000Z`);
    const maxSpan = 366 * 24 * 3600_000;
    if (end.getTime() - start.getTime() > maxSpan) {
      start = new Date(end.getTime() - maxSpan);
    }
    const span = Math.max(end.getTime() - start.getTime(), 3600_000);
    const prevUntil = start;
    const prevSince = new Date(start.getTime() - span);
    const days = Math.max(1, Math.round(span / (24 * 3600_000)));
    return {
      sinceIso: start.toISOString(),
      untilIso: end.toISOString(),
      prevSinceIso: prevSince.toISOString(),
      prevUntilIso: prevUntil.toISOString(),
      days,
      from: start.toISOString().slice(0, 10),
      to: end.toISOString().slice(0, 10),
      label: `${fmtDay(start)} – ${fmtDay(end)}`,
    };
  }

  const days = filters.range === "7" ? 7 : filters.range === "90" ? 90 : 30;
  const until = now;
  const since = new Date(now.getTime() - days * 24 * 3600_000);
  const prevUntil = since;
  const prevSince = new Date(since.getTime() - days * 24 * 3600_000);
  return {
    sinceIso: since.toISOString(),
    untilIso: until.toISOString(),
    prevSinceIso: prevSince.toISOString(),
    prevUntilIso: prevUntil.toISOString(),
    days,
    from: since.toISOString().slice(0, 10),
    to: until.toISOString().slice(0, 10),
    label: `Last ${days} days`,
  };
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

type Row = Record<string, any>;

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const round1 = (value: number) => Math.round(value * 10) / 10;
const pctOf = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : 0;

const asRows = (result: unknown): Row[] =>
  Array.isArray(result)
    ? (result as Row[])
    : (((result as { rows?: Row[] })?.rows ?? []) as Row[]);
const asRow = (result: unknown): Row => asRows(result)[0] ?? {};

function mapCounts(result: unknown): { key: string; n: number }[] {
  return asRows(result).map((r) => ({
    key: String(r.key ?? ""),
    n: num(r.n),
  }));
}

function growth(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function shortDay(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return day;
  return date.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function monthLabel(month: string): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return month;
  return date.toLocaleDateString("en-NG", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Aggregate a daily series into day / week / month buckets for readable charts. */
function bucketSeries(
  rows: Row[],
  keys: string[],
  sinceIso: string,
  untilIso: string,
): { day: string; label: string; [key: string]: string | number }[] {
  const spanDays = Math.max(
    1,
    Math.ceil(
      (new Date(untilIso).getTime() - new Date(sinceIso).getTime()) /
        (24 * 3600_000),
    ),
  );
  const mode = spanDays <= 31 ? "day" : spanDays <= 120 ? "week" : "month";

  type SeriesPoint = { day: string; label: string; [key: string]: string | number };
  const normalized: SeriesPoint[] = rows.map((r) => {
    const point: SeriesPoint = {
      day: String(r.day),
      label: shortDay(String(r.day)),
    };
    for (const k of keys) point[k] = num(r[k]);
    return point;
  });
  if (mode === "day") return normalized;

  const buckets = new Map<string, SeriesPoint>();
  for (const row of normalized) {
    const date = new Date(`${String(row.day)}T00:00:00.000Z`);
    let key: string;
    if (mode === "week") {
      const dow = (date.getUTCDay() + 6) % 7; // Monday = 0
      const start = new Date(date.getTime() - dow * 24 * 3600_000);
      key = start.toISOString().slice(0, 10);
    } else {
      key = String(row.day).slice(0, 7);
    }
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { day: key, label: "" };
      for (const k of keys) bucket[k] = 0;
      buckets.set(key, bucket);
    }
    for (const k of keys) bucket[k] = num(bucket[k]) + num(row[k]);
  }
  return [...buckets.values()].map((bucket) => ({
    ...bucket,
    label:
      mode === "week"
        ? `Wk ${shortDay(String(bucket.day))}`
        : monthLabel(String(bucket.day)),
  })) as SeriesPoint[];
}

function heatmapFromRows(rows: Row[]) {
  const cells: { dow: number; hour: number; n: number }[] = [];
  let max = 0;
  let total = 0;
  for (const r of rows) {
    const dow = num(r.dow);
    const hour = num(r.hour);
    const n = num(r.n);
    cells.push({ dow, hour, n });
    if (n > max) max = n;
    total += n;
  }
  return { cells, max, total };
}

type Bucket = { key: string; n: number; sub?: string };

/* -------------------------------------------------------------------------- */
/* Context                                                                    */
/* -------------------------------------------------------------------------- */

type ScopeCtx = {
  actor: Actor;
  tenantId: string;
  filters: BiFilters;
  window: BiWindow;
  visible: SQL;
  agentId: string | null;
  departmentId: string | null;
  ticketBaseWhere: SQL;
  ticketCreatedWhere: SQL;
  prevTicketCreatedWhere: SQL;
  ticketResolvedWhere: SQL;
  prevTicketResolvedWhere: SQL;
  showChat: boolean;
  showCalls: boolean;
  showBilling: boolean;
  showCustomers: boolean;
  showKb: boolean;
  showAutomation: boolean;
  showAi: boolean;
  showSla: boolean;
  chatRestrict: string | null;
  chatVisible: SQL;
  visitorVisible: SQL;
  chatBaseWhere: SQL;
  chatCreatedWhere: SQL;
  chatPrevWhere: SQL;
  callBaseWhere: SQL;
  callCreatedWhere: SQL;
  callPrevWhere: SQL;
};

function buildScopeCtx(
  actor: Actor,
  filters: BiFilters,
  window: BiWindow,
  settings: unknown,
): ScopeCtx {
  const tenantId = actor.tenantId;
  const visible = visibleTicketSql(actor);
  const agentId = filters.agentId ?? null;
  const departmentId = filters.departmentId ?? null;

  const showChat =
    hasPermission(actor, "chat.view") && isFeatureEnabled("liveChat", settings);
  const showCalls =
    hasPermission(actor, "call.view") &&
    isFeatureEnabled("callCenter", settings);
  const showBilling =
    hasPermission(actor, "billing.view") &&
    isFeatureEnabled("billing", settings);
  const showCustomers = hasPermission(actor, "customer.view");
  const showKb = hasPermission(actor, "kb.view");
  const showAutomation =
    hasPermission(actor, "automation.view") ||
    hasPermission(actor, "approval.view");
  const showAi = hasPermission(actor, "ai.use");
  const showSla = hasPermission(actor, "sla.view");

  const ticketBaseConds: SQL[] = [
    sql`tickets.tenant_id = ${tenantId}`,
    visible,
  ];
  if (agentId) ticketBaseConds.push(sql`tickets.assignee_id = ${agentId}::uuid`);
  if (departmentId)
    ticketBaseConds.push(sql`tickets.department_id = ${departmentId}::uuid`);
  if (filters.status)
    ticketBaseConds.push(sql`tickets.status = ${filters.status}`);
  if (filters.channel)
    ticketBaseConds.push(sql`tickets.channel::text = ${filters.channel}`);
  if (filters.priority)
    ticketBaseConds.push(sql`tickets.priority::text = ${filters.priority}`);
  if (filters.type) ticketBaseConds.push(sql`tickets.type = ${filters.type}`);

  const ticketBaseWhere = sql.join(ticketBaseConds, sql` and `);
  const ticketCreatedWhere = sql`${ticketBaseWhere} and tickets.created_at >= ${window.sinceIso}::timestamptz and tickets.created_at < ${window.untilIso}::timestamptz`;
  const prevTicketCreatedWhere = sql`${ticketBaseWhere} and tickets.created_at >= ${window.prevSinceIso}::timestamptz and tickets.created_at < ${window.prevUntilIso}::timestamptz`;
  const ticketResolvedWhere = sql`${ticketBaseWhere} and tickets.resolved_at >= ${window.sinceIso}::timestamptz and tickets.resolved_at < ${window.untilIso}::timestamptz`;
  const prevTicketResolvedWhere = sql`${ticketBaseWhere} and tickets.resolved_at >= ${window.prevSinceIso}::timestamptz and tickets.resolved_at < ${window.prevUntilIso}::timestamptz`;

  const chatRestrict = hasPermission(actor, "chat.view")
    ? chatRestrictToUserId(actor)
    : actor.userId;
  const chatScope: SQL =
    chatRestrict === null
      ? sql`true`
      : sql`(chat_conversations.assignee_id = ${chatRestrict} or chat_conversations.assignee_id is null)`;
  const chatVisible: SQL = showChat ? chatScope : sql`false`;
  const visitorVisible: SQL = chatRestrict
    ? sql`exists (select 1 from chat_conversations where chat_conversations.visitor_id = chat_visitors.id and chat_conversations.tenant_id = chat_visitors.tenant_id and ${chatScope})`
    : sql`true`;

  const chatBaseConds: SQL[] = [
    sql`chat_conversations.tenant_id = ${tenantId}`,
    chatVisible,
  ];
  if (agentId)
    chatBaseConds.push(sql`chat_conversations.assignee_id = ${agentId}::uuid`);
  const chatBaseWhere = sql.join(chatBaseConds, sql` and `);
  const chatCreatedWhere = sql`${chatBaseWhere} and chat_conversations.created_at >= ${window.sinceIso}::timestamptz and chat_conversations.created_at < ${window.untilIso}::timestamptz`;
  const chatPrevWhere = sql`${chatBaseWhere} and chat_conversations.created_at >= ${window.prevSinceIso}::timestamptz and chat_conversations.created_at < ${window.prevUntilIso}::timestamptz`;

  const callBaseConds: SQL[] = [sql`call_log.tenant_id = ${tenantId}`];
  if (agentId) callBaseConds.push(sql`call_log.handled_by = ${agentId}::uuid`);
  const callBaseWhere = sql.join(callBaseConds, sql` and `);
  const callCreatedWhere = sql`${callBaseWhere} and call_log.created_at >= ${window.sinceIso}::timestamptz and call_log.created_at < ${window.untilIso}::timestamptz`;
  const callPrevWhere = sql`${callBaseWhere} and call_log.created_at >= ${window.prevSinceIso}::timestamptz and call_log.created_at < ${window.prevUntilIso}::timestamptz`;

  return {
    actor,
    tenantId,
    filters,
    window,
    visible,
    agentId,
    departmentId,
    ticketBaseWhere,
    ticketCreatedWhere,
    prevTicketCreatedWhere,
    ticketResolvedWhere,
    prevTicketResolvedWhere,
    showChat,
    showCalls,
    showBilling,
    showCustomers,
    showKb,
    showAutomation,
    showAi,
    showSla,
    chatRestrict,
    chatVisible,
    visitorVisible,
    chatBaseWhere,
    chatCreatedWhere,
    chatPrevWhere,
    callBaseWhere,
    callCreatedWhere,
    callPrevWhere,
  };
}

/* -------------------------------------------------------------------------- */
/* Section: tickets                                                           */
/* -------------------------------------------------------------------------- */

export type AgentRow = {
  id: string;
  name: string;
  title: string | null;
  availability: string;
  assigned: number;
  resolved: number;
  open: number;
  avgFr: number;
  avgRes: number;
  csat: number;
  csatCount: number;
  reopened: number;
  slaMet: number;
  slaBreached: number;
  chats: number;
  calls: number;
  openNow: number;
  trackedMinutes: number;
  billableMinutes: number;
};

async function fetchAgentsRows(
  ctx: ScopeCtx,
): Promise<{ agents: AgentRow[]; availability: Bucket[]; teams: Bucket[] }> {
  const w = ctx.window;
  const chatSelect = ctx.showChat
    ? sql`, (select count(*)::int from chat_conversations where chat_conversations.assignee_id = u.id and chat_conversations.tenant_id = u.tenant_id and chat_conversations.created_at >= ${w.sinceIso}::timestamptz and chat_conversations.created_at < ${w.untilIso}::timestamptz and ${ctx.chatVisible}) as chats`
    : sql`, 0::int as chats`;
  const callSelect = ctx.showCalls
    ? sql`, (select count(*)::int from call_log where call_log.handled_by = u.id and call_log.tenant_id = u.tenant_id and call_log.created_at >= ${w.sinceIso}::timestamptz and call_log.created_at < ${w.untilIso}::timestamptz) as calls`
    : sql`, 0::int as calls`;
  const visibleOpen = visibleTicketSqlAlias(ctx.actor, sql`ot`);
  const agentFilter = ctx.agentId
    ? sql`and u.id = ${ctx.agentId}::uuid`
    : sql``;
  const deptFilter = ctx.departmentId
    ? sql`and exists (select 1 from user_departments ud where ud.user_id = u.id and ud.department_id = ${ctx.departmentId}::uuid and ud.is_active = true)`
    : sql``;
  const timeAgentFilter = ctx.agentId
    ? sql`and ticket_time_entries.user_id = ${ctx.agentId}::uuid`
    : sql``;

  const [agentRows, availabilityRows, teamRows, timeRows] = await Promise.all([
    db.execute(sql`
      select u.id, u.name, u.title, u.availability,
        count(tickets.id)::int as assigned,
        count(tickets.id) filter (where tickets.status in ('resolved','closed'))::int as resolved,
        count(tickets.id) filter (where tickets.status in ('open','pending'))::int as open,
        coalesce(avg(extract(epoch from (tickets.first_response_at - tickets.created_at))/60) filter (where tickets.first_response_at is not null), 0)::float as avg_fr,
        coalesce(avg(extract(epoch from (tickets.resolved_at - tickets.created_at))/60) filter (where tickets.resolved_at is not null), 0)::float as avg_res,
        coalesce(avg(tickets.satisfaction_score) filter (where tickets.satisfaction_score is not null), 0)::float as csat,
        count(tickets.satisfaction_score)::int as csat_count,
        count(tickets.id) filter (where tickets.reopened_count > 0)::int as reopened,
        count(tickets.id) filter (where tickets.resolved_at is not null and tickets.due_at is not null and tickets.resolved_at <= tickets.due_at)::int as sla_met,
        count(tickets.id) filter (where tickets.resolved_at is not null and tickets.due_at is not null and tickets.resolved_at > tickets.due_at)::int as sla_breached,
        (select count(*)::int from tickets ot where ot.assignee_id = u.id and ot.tenant_id = u.tenant_id and ot.status in ('open','pending') and ${visibleOpen}) as open_now
        ${chatSelect}
        ${callSelect}
      from users u
      left join tickets on tickets.assignee_id = u.id and ${ctx.ticketCreatedWhere}
      where u.tenant_id = ${ctx.tenantId}
        and u.role in ('owner','admin','agent')
        and u.is_active = true
        ${agentFilter}
        ${deptFilter}
      group by u.id, u.name, u.title, u.availability
      order by resolved desc, assigned desc, u.name asc
    `),
    db.execute(sql`
      select availability as key, count(*)::int as n
      from users
      where tenant_id = ${ctx.tenantId}
        and role in ('owner','admin','agent')
        and is_active = true
      group by availability order by n desc
    `),
    db.execute(sql`
      select coalesce(t.name, 'No team') as key,
        count(tickets.id)::int as n,
        count(tickets.id) filter (where tickets.status in ('resolved','closed'))::int as resolved
      from teams t
      left join tickets on tickets.team_id = t.id and ${ctx.ticketCreatedWhere}
      where t.tenant_id = ${ctx.tenantId}
      group by 1 order by n desc limit 10
    `),
    db.execute(sql`
      select ticket_time_entries.user_id,
        coalesce(sum(case when ticket_time_entries.ended_at is null then floor(extract(epoch from (now() - ticket_time_entries.started_at))/60) else ticket_time_entries.minutes end), 0)::int as minutes,
        coalesce(sum(case when ticket_time_entries.ended_at is null then case when ticket_time_entries.billable then floor(extract(epoch from (now() - ticket_time_entries.started_at))/60) else 0 end else case when ticket_time_entries.billable then ticket_time_entries.minutes else 0 end end), 0)::int as billable_minutes
      from ticket_time_entries
      where ticket_time_entries.tenant_id = ${ctx.tenantId}
        and ticket_time_entries.started_at >= ${w.sinceIso}::timestamptz
        and ticket_time_entries.started_at < ${w.untilIso}::timestamptz
        ${timeAgentFilter}
      group by ticket_time_entries.user_id
    `),
  ]);

  const timeByUser = new Map<string, { minutes: number; billable: number }>();
  for (const r of asRows(timeRows)) {
    timeByUser.set(String(r.user_id), {
      minutes: num(r.minutes),
      billable: num(r.billable_minutes),
    });
  }

  const agents: AgentRow[] = asRows(agentRows).map((r) => {
    const tracked = timeByUser.get(String(r.id));
    return {
      id: String(r.id),
      name: String(r.name),
      title: (r.title as string | null) ?? null,
      availability: String(r.availability ?? "online"),
      assigned: num(r.assigned),
      resolved: num(r.resolved),
      open: num(r.open),
      avgFr: num(r.avg_fr),
      avgRes: num(r.avg_res),
      csat: num(r.csat),
      csatCount: num(r.csat_count),
      reopened: num(r.reopened),
      slaMet: num(r.sla_met),
      slaBreached: num(r.sla_breached),
      chats: num(r.chats),
      calls: num(r.calls),
      openNow: num(r.open_now),
      trackedMinutes: tracked?.minutes ?? 0,
      billableMinutes: tracked?.billable ?? 0,
    };
  });

  const teams = asRows(teamRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
    sub: `${num(r.resolved)} resolved`,
  }));

  return { agents, availability: mapCounts(availabilityRows), teams };
}

async function fetchTicketsSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const [
    summaryRows,
    prevRows,
    resolvedRows,
    prevResolvedRows,
    backlogRows,
    trendRows,
    bucketRows,
    statusRows,
    priorityRows,
    channelRows,
    typeRows,
    deptRows,
    categoryRows,
    tagRows,
    agingRows,
    oldestRows,
    atRiskRows,
    reopenedRows,
    heatRows,
  ] = await Promise.all([
    db.execute(sql`
      select
        count(*)::int as total,
        count(*) filter (where status = 'open')::int as open,
        count(*) filter (where status = 'pending')::int as pending,
        count(*) filter (where status in ('resolved','closed'))::int as resolved,
        count(*) filter (where status = 'closed')::int as closed,
        count(*) filter (where assignee_id is null and status in ('open','pending'))::int as unassigned,
        count(*) filter (where reopened_count > 0)::int as reopened,
        coalesce(sum(reopened_count), 0)::int as reopen_events,
        coalesce(avg(extract(epoch from (first_response_at - created_at))/60) filter (where first_response_at is not null), 0)::float as avg_fr,
        count(*) filter (where first_response_at is not null)::int as responded,
        coalesce(avg(extract(epoch from (resolved_at - created_at))/60) filter (where resolved_at is not null), 0)::float as avg_res,
        count(*) filter (where resolved_at is not null)::int as resolved_timed,
        count(*) filter (where resolved_at is not null and due_at is not null and resolved_at <= due_at)::int as res_met,
        count(*) filter (where resolved_at is not null and due_at is not null and resolved_at > due_at)::int as res_breached,
        count(*) filter (where first_response_at is not null and first_response_due_at is not null and first_response_at <= first_response_due_at)::int as fr_met,
        count(*) filter (where first_response_at is not null and first_response_due_at is not null and first_response_at > first_response_due_at)::int as fr_breached,
        count(*) filter (where status in ('open','pending') and due_at is not null and due_at < now())::int as overdue_open,
        count(*) filter (where status in ('open','pending') and due_at is not null and due_at >= now() and due_at <= now() + interval '4 hours')::int as at_risk_open,
        coalesce(avg(satisfaction_score) filter (where satisfaction_score is not null), 0)::float as csat_avg,
        count(satisfaction_score)::int as csat_count,
        count(*) filter (where satisfaction_score >= 4)::int as csat_positive,
        count(*) filter (where csat_sent_at is not null)::int as csat_sent
      from tickets where ${ctx.ticketCreatedWhere}
    `),
    db.execute(sql`
      select
        count(*)::int as total,
        count(*) filter (where status in ('resolved','closed'))::int as resolved
      from tickets where ${ctx.prevTicketCreatedWhere}
    `),
    db.execute(sql`select count(*)::int as resolved from tickets where ${ctx.ticketResolvedWhere}`),
    db.execute(sql`select count(*)::int as resolved from tickets where ${ctx.prevTicketResolvedWhere}`),
    db.execute(sql`
      select
        count(*)::int as backlog,
        count(*) filter (where assignee_id is null)::int as unassigned,
        count(*) filter (where due_at is not null and due_at < now())::int as overdue,
        count(*) filter (where reopened_count > 0)::int as reopened
      from tickets
      where ${ctx.ticketBaseWhere} and tickets.status in ('open','pending')
    `),
    db.execute(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from tickets where ${ctx.ticketCreatedWhere} and tickets.created_at >= d.day and tickets.created_at < d.day + interval '1 day') as created,
        (select count(*)::int from tickets where ${ctx.ticketResolvedWhere} and tickets.resolved_at >= d.day and tickets.resolved_at < d.day + interval '1 day') as resolved
      from generate_series(date_trunc('day', ${w.sinceIso}::timestamptz), date_trunc('day', ${w.untilIso}::timestamptz), interval '1 day') as d(day)
      order by d.day
    `),
    db.execute(sql`
      select
        count(*) filter (where resolved_at is not null and resolved_at - created_at < interval '8 hours')::int as res_under8,
        count(*) filter (where resolved_at is not null and resolved_at - created_at >= interval '8 hours' and resolved_at - created_at < interval '24 hours')::int as res_8_24,
        count(*) filter (where resolved_at is not null and resolved_at - created_at >= interval '24 hours' and resolved_at - created_at < interval '72 hours')::int as res_24_72,
        count(*) filter (where resolved_at is not null and resolved_at - created_at >= interval '72 hours')::int as res_over72,
        count(*) filter (where first_response_at is not null and first_response_at - created_at < interval '15 minutes')::int as fr_under15,
        count(*) filter (where first_response_at is not null and first_response_at - created_at >= interval '15 minutes' and first_response_at - created_at < interval '1 hour')::int as fr_15_60,
        count(*) filter (where first_response_at is not null and first_response_at - created_at >= interval '1 hour' and first_response_at - created_at < interval '4 hours')::int as fr_1_4h,
        count(*) filter (where first_response_at is not null and first_response_at - created_at >= interval '4 hours')::int as fr_over4h
      from tickets where ${ctx.ticketCreatedWhere}
    `),
    db.execute(sql`
      select status as key, count(*)::int as n
      from tickets where ${ctx.ticketCreatedWhere}
      group by status order by n desc
    `),
    db.execute(sql`
      select priority::text as key, count(*)::int as n
      from tickets where ${ctx.ticketCreatedWhere}
      group by priority order by n desc
    `),
    db.execute(sql`
      select channel::text as key, count(*)::int as n
      from tickets where ${ctx.ticketCreatedWhere}
      group by channel order by n desc
    `),
    db.execute(sql`
      select type as key, count(*)::int as n
      from tickets where ${ctx.ticketCreatedWhere}
      group by type order by n desc
    `),
    db.execute(sql`
      select coalesce(d.name, 'Unassigned') as key, count(*)::int as n
      from tickets
      left join departments d on d.id = tickets.department_id
      where ${ctx.ticketCreatedWhere}
      group by 1 order by n desc limit 12
    `),
    db.execute(sql`
      select coalesce(nullif(category, ''), 'Uncategorised') as key, count(*)::int as n
      from tickets where ${ctx.ticketCreatedWhere}
      group by 1 order by n desc limit 10
    `),
    db.execute(sql`
      select tag as key, count(*)::int as n
      from tickets cross join lateral unnest(tickets.tags) as tag
      where ${ctx.ticketCreatedWhere}
      group by tag order by n desc limit 10
    `),
    db.execute(sql`
      select
        count(*) filter (where now() - created_at < interval '1 day')::int as d0_1,
        count(*) filter (where now() - created_at >= interval '1 day' and now() - created_at < interval '3 days')::int as d1_3,
        count(*) filter (where now() - created_at >= interval '3 days' and now() - created_at < interval '7 days')::int as d3_7,
        count(*) filter (where now() - created_at >= interval '7 days' and now() - created_at < interval '14 days')::int as d7_14,
        count(*) filter (where now() - created_at >= interval '14 days')::int as d14p
      from tickets
      where ${ctx.ticketBaseWhere} and tickets.status in ('open','pending')
    `),
    db.execute(sql`
      select tickets.id, tickets.number, tickets.subject, tickets.status,
        tickets.priority::text as priority, tickets.channel::text as channel,
        coalesce(u.name, 'Unassigned') as assignee,
        tickets.created_at, tickets.due_at,
        extract(epoch from (now() - tickets.created_at))/3600 as age_hours
      from tickets
      left join users u on u.id = tickets.assignee_id
      where ${ctx.ticketBaseWhere} and tickets.status in ('open','pending')
      order by tickets.created_at asc
      limit 10
    `),
    db.execute(sql`
      select tickets.id, tickets.number, tickets.subject, tickets.status,
        tickets.priority::text as priority, tickets.priority::text as priority_label,
        coalesce(u.name, 'Unassigned') as assignee,
        tickets.due_at, tickets.first_response_due_at,
        tickets.first_response_at,
        extract(epoch from (tickets.due_at - now()))/3600 as hours_to_due
      from tickets
      left join users u on u.id = tickets.assignee_id
      where ${ctx.ticketBaseWhere}
        and tickets.status in ('open','pending')
        and (
          (tickets.due_at is not null and tickets.due_at <= now() + interval '4 hours')
          or (tickets.first_response_at is null and tickets.first_response_due_at is not null and tickets.first_response_due_at <= now() + interval '4 hours')
        )
      order by least(coalesce(tickets.due_at, now() + interval '100 years'), coalesce(tickets.first_response_due_at, now() + interval '100 years')) asc
      limit 10
    `),
    db.execute(sql`
      select tickets.id, tickets.number, tickets.subject, tickets.status,
        tickets.priority::text as priority, tickets.reopened_count,
        coalesce(u.name, 'Unassigned') as assignee, tickets.created_at
      from tickets
      left join users u on u.id = tickets.assignee_id
      where ${ctx.ticketCreatedWhere} and tickets.reopened_count > 0
      order by tickets.reopened_count desc
      limit 10
    `),
    db.execute(sql`
      select extract(dow from created_at)::int as dow,
        extract(hour from created_at)::int as hour,
        count(*)::int as n
      from tickets where ${ctx.ticketCreatedWhere}
      group by 1, 2
    `),
  ]);

  const s = asRow(summaryRows);
  const prevS = asRow(prevRows);
  const backlog = asRow(backlogRows);
  const b = asRow(bucketRows);
  const agingRow = asRow(agingRows);

  const resEvaluable = num(s.res_met) + num(s.res_breached);
  const frEvaluable = num(s.fr_met) + num(s.fr_breached);
  const overallEvaluable = resEvaluable + frEvaluable;
  const slaResolutionRate = pctOf(num(s.res_met), resEvaluable);
  const slaFirstResponseRate = pctOf(num(s.fr_met), frEvaluable);
  const slaCompliance = pctOf(
    num(s.res_met) + num(s.fr_met),
    overallEvaluable,
  );

  return {
    summary: {
      total: num(s.total),
      open: num(s.open),
      pending: num(s.pending),
      resolved: num(s.resolved),
      closed: num(s.closed),
      resolvedInPeriod: num(asRow(resolvedRows).resolved),
      unassigned: num(s.unassigned),
      reopened: num(s.reopened),
      reopenEvents: num(s.reopen_events),
      avgFr: num(s.avg_fr),
      responded: num(s.responded),
      avgRes: num(s.avg_res),
      resolvedTimed: num(s.resolved_timed),
      overdueOpen: num(s.overdue_open),
      atRiskOpen: num(s.at_risk_open),
      csatAvg: num(s.csat_avg),
      csatCount: num(s.csat_count),
      csatPositive: num(s.csat_positive),
      csatSent: num(s.csat_sent),
      slaResolutionRate,
      slaFirstResponseRate,
      slaCompliance,
      slaBreached: num(s.res_breached) + num(s.fr_breached),
      slaMet: num(s.res_met) + num(s.fr_met),
      prevTotal: num(prevS.total),
      prevResolved: num(asRow(prevResolvedRows).resolved),
      totalGrowth: growth(num(s.total), num(prevS.total)),
      resolvedGrowth: growth(
        num(asRow(resolvedRows).resolved),
        num(asRow(prevResolvedRows).resolved),
      ),
    },
    backlog: {
      count: num(backlog.backlog),
      unassigned: num(backlog.unassigned),
      overdue: num(backlog.overdue),
      reopened: num(backlog.reopened),
    },
    trend: bucketSeries(
      asRows(trendRows),
      ["created", "resolved"],
      w.sinceIso,
      w.untilIso,
    ),
    buckets: {
      resolution: [
        { key: "Under 8h", n: num(b.res_under8) },
        { key: "8–24h", n: num(b.res_8_24) },
        { key: "24–72h", n: num(b.res_24_72) },
        { key: "Over 72h", n: num(b.res_over72) },
      ] as Bucket[],
      firstResponse: [
        { key: "Under 15m", n: num(b.fr_under15) },
        { key: "15–60m", n: num(b.fr_15_60) },
        { key: "1–4h", n: num(b.fr_1_4h) },
        { key: "Over 4h", n: num(b.fr_over4h) },
      ] as Bucket[],
    },
    status: mapCounts(statusRows),
    priority: mapCounts(priorityRows),
    channel: mapCounts(channelRows),
    type: mapCounts(typeRows),
    department: mapCounts(deptRows),
    category: mapCounts(categoryRows),
    tags: mapCounts(tagRows),
    aging: [
      { key: "0–1 day", n: num(agingRow.d0_1) },
      { key: "1–3 days", n: num(agingRow.d1_3) },
      { key: "3–7 days", n: num(agingRow.d3_7) },
      { key: "7–14 days", n: num(agingRow.d7_14) },
      { key: "14+ days", n: num(agingRow.d14p) },
    ] as Bucket[],
    oldestTickets: asRows(oldestRows).map((r) => ({
      id: String(r.id),
      number: num(r.number),
      subject: String(r.subject),
      status: String(r.status),
      priority: String(r.priority),
      channel: String(r.channel),
      assignee: String(r.assignee),
      createdAt: r.created_at ? String(r.created_at) : null,
      dueAt: r.due_at ? String(r.due_at) : null,
      ageHours: num(r.age_hours),
    })),
    atRiskTickets: asRows(atRiskRows).map((r) => ({
      id: String(r.id),
      number: num(r.number),
      subject: String(r.subject),
      status: String(r.status),
      priority: String(r.priority),
      assignee: String(r.assignee),
      dueAt: r.due_at ? String(r.due_at) : null,
      firstResponseDueAt: r.first_response_due_at
        ? String(r.first_response_due_at)
        : null,
      firstResponseAt: r.first_response_at
        ? String(r.first_response_at)
        : null,
      hoursToDue: num(r.hours_to_due),
    })),
    reopenedTickets: asRows(reopenedRows).map((r) => ({
      id: String(r.id),
      number: num(r.number),
      subject: String(r.subject),
      status: String(r.status),
      priority: String(r.priority),
      reopenedCount: num(r.reopened_count),
      assignee: String(r.assignee),
      createdAt: r.created_at ? String(r.created_at) : null,
    })),
    heatmap: heatmapFromRows(asRows(heatRows)),
  };
}

/* -------------------------------------------------------------------------- */
/* Section: channels                                                          */
/* -------------------------------------------------------------------------- */

async function fetchChannelsSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const [channelRows, chatTotalRows, callTotalRows, whatsappRows] =
    await Promise.all([
      db.execute(sql`
        select channel::text as channel, count(*)::int as total,
          count(*) filter (where status in ('resolved','closed'))::int as resolved,
          count(*) filter (where status in ('open','pending'))::int as open,
          coalesce(avg(extract(epoch from (first_response_at - created_at))/60) filter (where first_response_at is not null), 0)::float as avg_fr,
          coalesce(avg(extract(epoch from (resolved_at - created_at))/60) filter (where resolved_at is not null), 0)::float as avg_res,
          coalesce(avg(satisfaction_score) filter (where satisfaction_score is not null), 0)::float as csat,
          count(satisfaction_score)::int as csat_count,
          count(*) filter (where satisfaction_score >= 4)::int as csat_positive,
          count(*) filter (where resolved_at is not null and due_at is not null and resolved_at <= due_at)::int as sla_met,
          count(*) filter (where resolved_at is not null and due_at is not null and resolved_at > due_at)::int as sla_breached
        from tickets where ${ctx.ticketCreatedWhere}
        group by channel order by total desc
      `),
      ctx.showChat
        ? db.execute(sql`select count(*)::int as total from chat_conversations where ${ctx.chatCreatedWhere}`)
        : Promise.resolve([]),
      ctx.showCalls
        ? db.execute(sql`select count(*)::int as total from call_log where ${ctx.callCreatedWhere}`)
        : Promise.resolve([]),
      db.execute(sql`
        select count(*)::int as total from ticket_events
        where tenant_id = ${ctx.tenantId}
          and type = 'channel_message'
          and created_at >= ${w.sinceIso}::timestamptz
          and created_at < ${w.untilIso}::timestamptz
      `).catch(() => []),
    ]);

  const channels = asRows(channelRows).map((r) => {
    const total = num(r.total);
    const evaluable = num(r.sla_met) + num(r.sla_breached);
    return {
      channel: String(r.channel),
      total,
      open: num(r.open),
      resolved: num(r.resolved),
      avgFr: num(r.avg_fr),
      avgRes: num(r.avg_res),
      csat: num(r.csat),
      csatCount: num(r.csat_count),
      csatPositivePct: pctOf(num(r.csat_positive), num(r.csat_count)),
      slaCompliance: pctOf(num(r.sla_met), evaluable),
    };
  });

  return {
    channels,
    chatTotal: num(asRow(chatTotalRows).total),
    callTotal: num(asRow(callTotalRows).total),
    whatsappEvents: num(asRow(whatsappRows).total),
  };
}

/* -------------------------------------------------------------------------- */
/* Section: chat                                                              */
/* -------------------------------------------------------------------------- */

async function fetchChatSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const [
    summaryRows,
    prevRows,
    qualityRows,
    trendRows,
    statusRows,
    priorityRows,
    msgRows,
    csatRows,
    visitorRows,
    geoRows,
    routingRows,
    routingStatsRows,
    agentRows,
  ] = await Promise.all([
    db.execute(sql`
      select
        count(*)::int as total,
        count(*) filter (where status = 'open')::int as open,
        count(*) filter (where status = 'pending')::int as pending,
        count(*) filter (where status in ('resolved','closed'))::int as closed,
        count(*) filter (where ticket_id is not null)::int as converted,
        count(*) filter (where offline = true)::int as offline,
        count(*) filter (where assignee_id is null)::int as unassigned,
        count(csat_rating)::int as csat_count,
        coalesce(avg(csat_rating) filter (where csat_rating is not null), 0)::float as csat_avg,
        count(*) filter (where csat_rating >= 4)::int as csat_positive
      from chat_conversations where ${ctx.chatCreatedWhere}
    `),
    db.execute(sql`select count(*)::int as total from chat_conversations where ${ctx.chatPrevWhere}`),
    db.execute(sql`
      select
        coalesce(avg(extract(epoch from (fr.first_agent_at - chat_conversations.created_at))/60) filter (where fr.first_agent_at is not null), 0)::float as avg_fr,
        count(*) filter (where fr.first_agent_at is not null)::int as responded,
        coalesce(avg(extract(epoch from (chat_conversations.last_message_at - chat_conversations.created_at))/60) filter (where chat_conversations.status in ('resolved','closed') and chat_conversations.last_message_at is not null), 0)::float as avg_handle,
        count(*) filter (where fr.first_agent_at is not null and fr.first_agent_at - chat_conversations.created_at < interval '1 minute')::int as fr_under1,
        count(*) filter (where fr.first_agent_at is not null and fr.first_agent_at - chat_conversations.created_at >= interval '1 minute' and fr.first_agent_at - chat_conversations.created_at < interval '5 minutes')::int as fr_1_5,
        count(*) filter (where fr.first_agent_at is not null and fr.first_agent_at - chat_conversations.created_at >= interval '5 minutes' and fr.first_agent_at - chat_conversations.created_at < interval '15 minutes')::int as fr_5_15,
        count(*) filter (where fr.first_agent_at is not null and fr.first_agent_at - chat_conversations.created_at >= interval '15 minutes')::int as fr_over15
      from chat_conversations
      left join lateral (
        select min(chat_messages.created_at) as first_agent_at
        from chat_messages
        where chat_messages.conversation_id = chat_conversations.id
          and chat_messages.author_type = 'agent'
          and chat_messages.is_internal = false
      ) fr on true
      where ${ctx.chatCreatedWhere}
    `),
    db.execute(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from chat_conversations where ${ctx.chatCreatedWhere} and chat_conversations.created_at >= d.day and chat_conversations.created_at < d.day + interval '1 day') as created,
        (select count(*)::int from chat_conversations where ${ctx.chatBaseWhere} and chat_conversations.status in ('resolved','closed') and chat_conversations.updated_at >= d.day and chat_conversations.updated_at < d.day + interval '1 day') as closed
      from generate_series(date_trunc('day', ${w.sinceIso}::timestamptz), date_trunc('day', ${w.untilIso}::timestamptz), interval '1 day') as d(day)
      order by d.day
    `),
    db.execute(sql`
      select status as key, count(*)::int as n
      from chat_conversations where ${ctx.chatCreatedWhere}
      group by status order by n desc
    `),
    db.execute(sql`
      select priority as key, count(*)::int as n
      from chat_conversations where ${ctx.chatCreatedWhere}
      group by priority order by n desc
    `),
    db.execute(sql`
      select chat_messages.author_type::text as key, count(*)::int as n
      from chat_messages
      join chat_conversations on chat_conversations.id = chat_messages.conversation_id
      where chat_messages.tenant_id = ${ctx.tenantId}
        and chat_messages.created_at >= ${w.sinceIso}::timestamptz
        and chat_messages.created_at < ${w.untilIso}::timestamptz
        and ${ctx.chatVisible}
      group by chat_messages.author_type order by n desc
    `),
    db.execute(sql`
      select csat_rating as score, count(*)::int as n
      from chat_conversations
      where ${ctx.chatCreatedWhere} and chat_conversations.csat_rating is not null
      group by csat_rating order by csat_rating
    `),
    db.execute(sql`
      select count(*)::int as total,
        count(*) filter (where created_at >= ${w.sinceIso}::timestamptz and created_at < ${w.untilIso}::timestamptz)::int as new_visitors,
        count(*) filter (where last_seen_at >= ${w.sinceIso}::timestamptz)::int as active,
        count(*) filter (where email is not null)::int as identified
      from chat_visitors
      where chat_visitors.tenant_id = ${ctx.tenantId} and ${ctx.visitorVisible}
    `),
    db.execute(sql`
      select coalesce(nullif(country, ''), 'Unknown') as key, count(*)::int as n
      from chat_visitors
      where chat_visitors.tenant_id = ${ctx.tenantId}
        and chat_visitors.country is not null
        and ${ctx.visitorVisible}
      group by 1 order by n desc limit 6
    `),
    db.execute(sql`
      select coalesce(r.name, d.reason) as key, count(*)::int as n
      from chat_routing_decisions d
      left join chat_routing_rules r on r.id = d.rule_id
      where d.tenant_id = ${ctx.tenantId}
        and d.created_at >= ${w.sinceIso}::timestamptz
        and d.created_at < ${w.untilIso}::timestamptz
      group by 1 order by n desc limit 6
    `),
    db.execute(sql`
      select count(*)::int as total,
        count(*) filter (where assignee_id is null)::int as unrouted,
        count(*) filter (where rule_id is not null)::int as matched
      from chat_routing_decisions
      where tenant_id = ${ctx.tenantId}
        and created_at >= ${w.sinceIso}::timestamptz
        and created_at < ${w.untilIso}::timestamptz
    `),
    db.execute(sql`
      select coalesce(u.name, 'Unassigned') as key,
        count(*)::int as n,
        count(*) filter (where chat_conversations.status in ('resolved','closed'))::int as closed,
        coalesce(avg(chat_conversations.csat_rating) filter (where chat_conversations.csat_rating is not null), 0)::float as csat,
        count(chat_conversations.csat_rating)::int as csat_count
      from chat_conversations
      left join users u on u.id = chat_conversations.assignee_id
      where ${ctx.chatCreatedWhere}
      group by 1 order by n desc limit 12
    `),
  ]);

  const s = asRow(summaryRows);
  const q = asRow(qualityRows);
  const prev = asRow(prevRows);
  const visitor = asRow(visitorRows);
  const routingStats = asRow(routingStatsRows);

  return {
    summary: {
      total: num(s.total),
      open: num(s.open),
      pending: num(s.pending),
      closed: num(s.closed),
      converted: num(s.converted),
      offline: num(s.offline),
      unassigned: num(s.unassigned),
      csatAvg: num(s.csat_avg),
      csatCount: num(s.csat_count),
      csatPositive: num(s.csat_positive),
      prevTotal: num(prev.total),
      growth: growth(num(s.total), num(prev.total)),
    },
    quality: {
      avgFr: num(q.avg_fr),
      responded: num(q.responded),
      avgHandle: num(q.avg_handle),
      buckets: [
        { key: "Under 1m", n: num(q.fr_under1) },
        { key: "1–5m", n: num(q.fr_1_5) },
        { key: "5–15m", n: num(q.fr_5_15) },
        { key: "Over 15m", n: num(q.fr_over15) },
      ] as Bucket[],
    },
    trend: bucketSeries(
      asRows(trendRows),
      ["created", "closed"],
      w.sinceIso,
      w.untilIso,
    ),
    status: mapCounts(statusRows),
    priority: mapCounts(priorityRows),
    messages: mapCounts(msgRows),
    csatDistribution: asRows(csatRows).map((r) => ({
      score: num(r.score),
      n: num(r.n),
    })),
    visitors: {
      total: num(visitor.total),
      newVisitors: num(visitor.new_visitors),
      active: num(visitor.active),
      identified: num(visitor.identified),
      geo: mapCounts(geoRows),
    },
    routing: {
      total: num(routingStats.total),
      unrouted: num(routingStats.unrouted),
      matched: num(routingStats.matched),
      rules: mapCounts(routingRows),
    },
    agents: asRows(agentRows).map((r) => ({
      name: String(r.key),
      conversations: num(r.n),
      closed: num(r.closed),
      csat: num(r.csat),
      csatCount: num(r.csat_count),
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Section: calls                                                             */
/* -------------------------------------------------------------------------- */

async function fetchCallsSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const [
    summaryRows,
    prevRows,
    trendRows,
    statusRows,
    directionRows,
    dispositionRows,
    ivrRows,
    agentRows,
    voicemailRows,
    heatRows,
  ] = await Promise.all([
    db.execute(sql`
      select
        count(*)::int as total,
        count(*) filter (where direction = 'inbound')::int as inbound,
        count(*) filter (where direction = 'outbound')::int as outbound,
        count(*) filter (where status in ('answered','completed','in-progress'))::int as answered,
        count(*) filter (where status in ('busy','failed','no-answer','canceled'))::int as missed,
        coalesce(avg(duration_seconds) filter (where duration_seconds is not null and duration_seconds > 0), 0)::float as avg_seconds,
        coalesce(sum(duration_seconds), 0)::bigint as talk_seconds,
        count(*) filter (where ticket_id is not null)::int as linked_tickets,
        count(*) filter (where conversation_id is not null)::int as linked_chats
      from call_log where ${ctx.callCreatedWhere}
    `),
    db.execute(sql`select count(*)::int as total from call_log where ${ctx.callPrevWhere}`),
    db.execute(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from call_log where ${ctx.callCreatedWhere} and call_log.created_at >= d.day and call_log.created_at < d.day + interval '1 day') as calls,
        (select count(*)::int from call_log where ${ctx.callCreatedWhere} and call_log.created_at >= d.day and call_log.created_at < d.day + interval '1 day' and call_log.status in ('answered','completed','in-progress')) as answered
      from generate_series(date_trunc('day', ${w.sinceIso}::timestamptz), date_trunc('day', ${w.untilIso}::timestamptz), interval '1 day') as d(day)
      order by d.day
    `),
    db.execute(sql`
      select status as key, count(*)::int as n
      from call_log where ${ctx.callCreatedWhere}
      group by status order by n desc
    `),
    db.execute(sql`
      select direction as key, count(*)::int as n
      from call_log where ${ctx.callCreatedWhere}
      group by direction order by n desc
    `),
    db.execute(sql`
      select coalesce(nullif(disposition, ''), 'Not set') as key, count(*)::int as n
      from call_log where ${ctx.callCreatedWhere}
      group by 1 order by n desc limit 8
    `),
    db.execute(sql`
      select coalesce(m.name, 'No menu') as key, count(*)::int as n
      from call_log
      left join ivr_menus m on m.id = call_log.ivr_menu_id
      where ${ctx.callCreatedWhere} and call_log.ivr_menu_id is not null
      group by 1 order by n desc limit 6
    `),
    db.execute(sql`
      select u.id, u.name,
        count(call_log.id)::int as calls,
        count(call_log.id) filter (where call_log.status in ('answered','completed','in-progress'))::int as answered,
        coalesce(sum(call_log.duration_seconds), 0)::bigint as talk_seconds,
        coalesce(avg(call_log.duration_seconds) filter (where call_log.duration_seconds is not null and call_log.duration_seconds > 0), 0)::float as avg_seconds
      from users u
      left join call_log on call_log.handled_by = u.id and ${ctx.callCreatedWhere}
      where u.tenant_id = ${ctx.tenantId}
        and u.role in ('owner','admin','agent')
        and u.is_active = true
        ${ctx.agentId ? sql`and u.id = ${ctx.agentId}::uuid` : sql``}
      group by u.id, u.name
      order by calls desc, u.name asc
      limit 15
    `),
    db.execute(sql`
      select count(*)::int as total,
        count(*) filter (where status = 'new')::int as fresh,
        count(*) filter (where heard_at is not null)::int as heard
      from voicemail_messages
      where tenant_id = ${ctx.tenantId}
        and created_at >= ${w.sinceIso}::timestamptz
        and created_at < ${w.untilIso}::timestamptz
    `),
    db.execute(sql`
      select extract(dow from created_at)::int as dow,
        extract(hour from created_at)::int as hour,
        count(*)::int as n
      from call_log where ${ctx.callCreatedWhere}
      group by 1, 2
    `),
  ]);

  const s = asRow(summaryRows);
  const vm = asRow(voicemailRows);
  const prev = asRow(prevRows);

  return {
    summary: {
      total: num(s.total),
      inbound: num(s.inbound),
      outbound: num(s.outbound),
      answered: num(s.answered),
      missed: num(s.missed),
      avgSeconds: num(s.avg_seconds),
      talkSeconds: num(s.talk_seconds),
      linkedTickets: num(s.linked_tickets),
      linkedChats: num(s.linked_chats),
      answerRate: pctOf(num(s.answered), num(s.total)),
      prevTotal: num(prev.total),
      growth: growth(num(s.total), num(prev.total)),
    },
    trend: bucketSeries(
      asRows(trendRows),
      ["calls", "answered"],
      w.sinceIso,
      w.untilIso,
    ),
    status: mapCounts(statusRows),
    direction: mapCounts(directionRows),
    dispositions: mapCounts(dispositionRows),
    ivr: mapCounts(ivrRows),
    agents: asRows(agentRows).map((r) => ({
      id: String(r.id),
      name: String(r.name),
      calls: num(r.calls),
      answered: num(r.answered),
      talkSeconds: num(r.talk_seconds),
      avgSeconds: num(r.avg_seconds),
    })),
    voicemail: {
      total: num(vm.total),
      fresh: num(vm.fresh),
      heard: num(vm.heard),
    },
    heatmap: heatmapFromRows(asRows(heatRows)),
  };
}

/* -------------------------------------------------------------------------- */
/* Section: CSAT                                                              */
/* -------------------------------------------------------------------------- */

async function fetchCsatSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const minRating = ctx.filters.minRating;

  const ticketCsatConds: SQL[] = [ctx.ticketBaseWhere];
  if (minRating) {
    ticketCsatConds.push(sql`tickets.satisfaction_score >= ${minRating}`);
  } else {
    ticketCsatConds.push(sql`tickets.satisfaction_score is not null`);
  }
  const ticketCsatWhere = sql.join(ticketCsatConds, sql` and `);

  const ticketCreatedCsatWhere = sql`${ticketCsatWhere} and tickets.created_at >= ${w.sinceIso}::timestamptz and tickets.created_at < ${w.untilIso}::timestamptz`;

  const [ticketSummaryRows, ticketDistRows, ticketTrendRows, feedbackRows, chatSummaryRows, chatDistRows, chatFeedbackRows, agentCsatRows] =
    await Promise.all([
      db.execute(sql`
        select
          coalesce(avg(satisfaction_score), 0)::float as csat_avg,
          count(*)::int as csat_count,
          count(*) filter (where satisfaction_score >= 4)::int as positive,
          count(*) filter (where satisfaction_score <= 2)::int as negative,
          count(*) filter (where csat_sent_at is not null)::int as sent
        from tickets where ${ticketCreatedCsatWhere}
      `),
      db.execute(sql`
        select satisfaction_score as score, count(*)::int as n
        from tickets where ${ticketCreatedCsatWhere}
        group by satisfaction_score order by satisfaction_score
      `),
      db.execute(sql`
        select to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day,
          coalesce(avg(satisfaction_score), 0)::float as avg_score,
          count(*)::int as responses
        from tickets where ${ticketCreatedCsatWhere}
        group by 1 order by 1
      `),
      db.execute(sql`
        select tickets.id, tickets.number, tickets.subject,
          tickets.satisfaction_score as rating, tickets.csat_comment,
          tickets.csat_sent_at, tickets.created_at, tickets.resolved_at,
          coalesce(u.name, 'Unassigned') as assignee,
          coalesce(cu.name, 'Customer') as customer
        from tickets
        left join users u on u.id = tickets.assignee_id
        left join customers cu on cu.id = tickets.customer_id
        where ${ticketCreatedCsatWhere}
        order by coalesce(tickets.csat_sent_at, tickets.created_at) desc
        limit 15
      `),
      ctx.showChat
        ? db.execute(sql`
            select
              coalesce(avg(csat_rating), 0)::float as csat_avg,
              count(*)::int as csat_count,
              count(*) filter (where csat_rating >= 4)::int as positive,
              count(*) filter (where csat_rating <= 2)::int as negative
            from chat_conversations
            where ${ctx.chatCreatedWhere}
              and chat_conversations.csat_rating is not null
              ${minRating ? sql`and chat_conversations.csat_rating >= ${minRating}` : sql``}
          `)
        : Promise.resolve([]),
      ctx.showChat
        ? db.execute(sql`
            select csat_rating as score, count(*)::int as n
            from chat_conversations
            where ${ctx.chatCreatedWhere}
              and chat_conversations.csat_rating is not null
              ${minRating ? sql`and chat_conversations.csat_rating >= ${minRating}` : sql``}
            group by csat_rating order by csat_rating
          `)
        : Promise.resolve([]),
      ctx.showChat
        ? db.execute(sql`
            select chat_conversations.id, chat_conversations.subject,
              chat_conversations.csat_rating as rating,
              chat_conversations.csat_comment, chat_conversations.csat_at,
              chat_conversations.created_at,
              coalesce(u.name, 'Unassigned') as assignee,
              coalesce(v.name, v.email, 'Visitor') as customer
            from chat_conversations
            left join users u on u.id = chat_conversations.assignee_id
            left join chat_visitors v on v.id = chat_conversations.visitor_id
            where ${ctx.chatCreatedWhere}
              and chat_conversations.csat_rating is not null
              ${minRating ? sql`and chat_conversations.csat_rating >= ${minRating}` : sql``}
            order by chat_conversations.csat_at desc nulls last, chat_conversations.created_at desc
            limit 10
          `)
        : Promise.resolve([]),
      db.execute(sql`
        select coalesce(u.name, 'Unassigned') as name,
          count(tickets.satisfaction_score)::int as responses,
          coalesce(avg(tickets.satisfaction_score), 0)::float as csat
        from tickets
        left join users u on u.id = tickets.assignee_id
        where ${ticketCreatedCsatWhere}
        group by 1
        having count(tickets.satisfaction_score) > 0
        order by csat desc, responses desc
        limit 12
      `),
    ]);

  const t = asRow(ticketSummaryRows);
  const tc = asRow(chatSummaryRows);
  const totalResponses = num(t.csat_count) + num(tc.csat_count);
  const combinedAvg =
    totalResponses > 0
      ? (num(t.csat_avg) * num(t.csat_count) + num(tc.csat_avg) * num(tc.csat_count)) / totalResponses
      : 0;

  const ticketTrend = bucketSeries(
    asRows(ticketTrendRows),
    ["responses"],
    w.sinceIso,
    w.untilIso,
  ).map((p) => {
    // bucketSeries resets avg; recompute a weighted score per bucket from raw rows.
    return p;
  });

  // Rebuild CSAT trend with a proper response-weighted average per bucket.
  const spanDays = Math.max(
    1,
    Math.ceil(
      (new Date(w.untilIso).getTime() - new Date(w.sinceIso).getTime()) /
        (24 * 3600_000),
    ),
  );
  const mode = spanDays <= 31 ? "day" : spanDays <= 120 ? "week" : "month";
  const trendBuckets = new Map<
    string,
    { label: string; sum: number; responses: number }
  >();
  for (const r of asRows(ticketTrendRows)) {
    const rawDay = String(r.day);
    const date = new Date(`${rawDay}T00:00:00.000Z`);
    let key = rawDay;
    let label = shortDay(rawDay);
    if (mode === "week") {
      const dow = (date.getUTCDay() + 6) % 7;
      const start = new Date(date.getTime() - dow * 24 * 3600_000);
      key = start.toISOString().slice(0, 10);
      label = `Wk ${shortDay(key)}`;
    } else if (mode === "month") {
      key = rawDay.slice(0, 7);
      label = monthLabel(key);
    }
    const bucket = trendBuckets.get(key) ?? {
      label,
      sum: 0,
      responses: 0,
    };
    bucket.sum += num(r.avg_score) * num(r.responses);
    bucket.responses += num(r.responses);
    trendBuckets.set(key, bucket);
  }
  const csatTrend = [...trendBuckets.entries()].map(([day, bucket]) => ({
    day,
    label: bucket.label,
    avgScore: bucket.responses ? round1(bucket.sum / bucket.responses) : 0,
    responses: bucket.responses,
  }));

  return {
    summary: {
      combinedAvg: round1(combinedAvg),
      totalResponses,
      ticket: {
        avg: num(t.csat_avg),
        responses: num(t.csat_count),
        positive: num(t.positive),
        negative: num(t.negative),
        sent: num(t.sent),
        responseRate: pctOf(num(t.csat_count), num(t.sent)),
        positivePct: pctOf(num(t.positive), num(t.csat_count)),
      },
      chat: {
        avg: num(tc.csat_avg),
        responses: num(tc.csat_count),
        positive: num(tc.positive),
        negative: num(tc.negative),
        positivePct: pctOf(num(tc.positive), num(tc.csat_count)),
      },
      filteredByThreshold: minRating ?? null,
    },
    ticketDistribution: asRows(ticketDistRows).map((r) => ({
      score: num(r.score),
      n: num(r.n),
    })),
    chatDistribution: asRows(chatDistRows).map((r) => ({
      score: num(r.score),
      n: num(r.n),
    })),
    trend: csatTrend,
    feedback: asRows(feedbackRows).map((r) => ({
      source: "ticket" as const,
      id: String(r.id),
      reference: `#${num(r.number)}`,
      subject: r.subject ? String(r.subject) : null,
      rating: num(r.rating),
      comment: r.csat_comment ? String(r.csat_comment) : null,
      assignee: String(r.assignee),
      customer: String(r.customer),
      at: r.csat_sent_at
        ? String(r.csat_sent_at)
        : r.resolved_at
          ? String(r.resolved_at)
          : r.created_at
            ? String(r.created_at)
            : null,
    })),
    chatFeedback: asRows(chatFeedbackRows).map((r) => ({
      source: "chat" as const,
      id: String(r.id),
      reference: "Live chat",
      subject: r.subject ? String(r.subject) : null,
      rating: num(r.rating),
      comment: r.csat_comment ? String(r.csat_comment) : null,
      assignee: String(r.assignee),
      customer: String(r.customer),
      at: r.csat_at
        ? String(r.csat_at)
        : r.created_at
          ? String(r.created_at)
          : null,
    })),
    agents: asRows(agentCsatRows).map((r) => ({
      name: String(r.name),
      responses: num(r.responses),
      csat: num(r.csat),
    })),
    ticketTrend,
  };
}

/* -------------------------------------------------------------------------- */
/* Section: SLA                                                               */
/* -------------------------------------------------------------------------- */

async function fetchSlaSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const [
    policyRows,
    priorityRows,
    alertRows,
    riskRows,
    resolutionTrendRows,
  ] = await Promise.all([
    db.execute(sql`
      select p.name as key,
        count(tickets.id)::int as total,
        count(tickets.id) filter (where tickets.resolved_at is not null and tickets.due_at is not null)::int as evaluable,
        count(tickets.id) filter (where tickets.resolved_at is not null and tickets.due_at is not null and tickets.resolved_at <= tickets.due_at)::int as res_met,
        count(tickets.id) filter (where tickets.resolved_at is not null and tickets.due_at is not null and tickets.resolved_at > tickets.due_at)::int as res_breached,
        count(tickets.id) filter (where tickets.first_response_at is not null and tickets.first_response_due_at is not null and tickets.first_response_at <= tickets.first_response_due_at)::int as fr_met,
        count(tickets.id) filter (where tickets.first_response_at is not null and tickets.first_response_due_at is not null and tickets.first_response_at > tickets.first_response_due_at)::int as fr_breached
      from sla_policies p
      left join tickets on tickets.sla_policy_id = p.id and ${ctx.ticketCreatedWhere}
      where p.tenant_id = ${ctx.tenantId}
      group by p.name order by total desc
    `),
    db.execute(sql`
      select priority::text as key, count(*)::int as total,
        count(*) filter (where resolved_at is not null and due_at is not null)::int as evaluable,
        count(*) filter (where resolved_at is not null and due_at is not null and resolved_at <= due_at)::int as res_met,
        count(*) filter (where resolved_at is not null and due_at is not null and resolved_at > due_at)::int as res_breached,
        count(*) filter (where first_response_at is not null and first_response_due_at is not null and first_response_at <= first_response_due_at)::int as fr_met,
        count(*) filter (where first_response_at is not null and first_response_due_at is not null and first_response_at > first_response_due_at)::int as fr_breached
      from tickets where ${ctx.ticketCreatedWhere}
      group by priority order by total desc
    `),
    db.execute(sql`
      select count(*)::int as alerts
      from sla_alerts
      where tenant_id = ${ctx.tenantId}
        and sent_at >= ${w.sinceIso}::timestamptz
        and sent_at < ${w.untilIso}::timestamptz
    `),
    db.execute(sql`
      select tickets.id, tickets.number, tickets.subject, tickets.status,
        tickets.priority::text as priority,
        coalesce(u.name, 'Unassigned') as assignee,
        tickets.due_at, tickets.first_response_due_at, tickets.first_response_at,
        extract(epoch from (tickets.due_at - now()))/3600 as hours_to_due
      from tickets
      left join users u on u.id = tickets.assignee_id
      where ${ctx.ticketBaseWhere}
        and tickets.status in ('open','pending')
        and tickets.due_at is not null
      order by tickets.due_at asc
      limit 12
    `),
    db.execute(sql`
      select to_char(date_trunc('day', tickets.resolved_at), 'YYYY-MM-DD') as day,
        count(*) filter (where tickets.due_at is not null and tickets.resolved_at <= tickets.due_at)::int as met,
        count(*) filter (where tickets.due_at is not null and tickets.resolved_at > tickets.due_at)::int as breached
      from tickets
      where ${ctx.ticketResolvedWhere}
      group by 1 order by 1
    `),
  ]);

  const trendRows = asRows(resolutionTrendRows);
  // Resolve trend buckets with met/breached sums (no averaging).
  const spanDays = Math.max(
    1,
    Math.ceil(
      (new Date(w.untilIso).getTime() - new Date(w.sinceIso).getTime()) /
        (24 * 3600_000),
    ),
  );
  const mode = spanDays <= 31 ? "day" : spanDays <= 120 ? "week" : "month";
  const trendMap = new Map<
    string,
    { label: string; met: number; breached: number }
  >();
  for (const r of trendRows) {
    const rawDay = String(r.day);
    const date = new Date(`${rawDay}T00:00:00.000Z`);
    let key = rawDay;
    let label = shortDay(rawDay);
    if (mode === "week") {
      const dow = (date.getUTCDay() + 6) % 7;
      const start = new Date(date.getTime() - dow * 24 * 3600_000);
      key = start.toISOString().slice(0, 10);
      label = `Wk ${shortDay(key)}`;
    } else if (mode === "month") {
      key = rawDay.slice(0, 7);
      label = monthLabel(key);
    }
    const bucket = trendMap.get(key) ?? { label, met: 0, breached: 0 };
    bucket.met += num(r.met);
    bucket.breached += num(r.breached);
    trendMap.set(key, bucket);
  }

  return {
    policies: asRows(policyRows).map((r) => {
      const resEvaluable = num(r.res_met) + num(r.res_breached);
      const frEvaluable = num(r.fr_met) + num(r.fr_breached);
      return {
        name: String(r.key),
        total: num(r.total),
        resMet: num(r.res_met),
        resBreached: num(r.res_breached),
        frMet: num(r.fr_met),
        frBreached: num(r.fr_breached),
        resolutionRate: pctOf(num(r.res_met), resEvaluable),
        firstResponseRate: pctOf(num(r.fr_met), frEvaluable),
        compliance: pctOf(
          num(r.res_met) + num(r.fr_met),
          resEvaluable + frEvaluable,
        ),
      };
    }),
    priorities: asRows(priorityRows).map((r) => {
      const resEvaluable = num(r.res_met) + num(r.res_breached);
      const frEvaluable = num(r.fr_met) + num(r.fr_breached);
      return {
        priority: String(r.key),
        total: num(r.total),
        resolutionRate: pctOf(num(r.res_met), resEvaluable),
        firstResponseRate: pctOf(num(r.fr_met), frEvaluable),
        compliance: pctOf(
          num(r.res_met) + num(r.fr_met),
          resEvaluable + frEvaluable,
        ),
        breached: num(r.res_breached) + num(r.fr_breached),
      };
    }),
    alerts: num(asRow(alertRows).alerts),
    riskTickets: asRows(riskRows).map((r) => ({
      id: String(r.id),
      number: num(r.number),
      subject: String(r.subject),
      status: String(r.status),
      priority: String(r.priority),
      assignee: String(r.assignee),
      dueAt: r.due_at ? String(r.due_at) : null,
      hoursToDue: num(r.hours_to_due),
      firstResponseAt: r.first_response_at ? String(r.first_response_at) : null,
      firstResponseDueAt: r.first_response_due_at
        ? String(r.first_response_due_at)
        : null,
    })),
    trend: [...trendMap.entries()].map(([day, bucket]) => ({
      day,
      label: bucket.label,
      met: bucket.met,
      breached: bucket.breached,
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Section: customers                                                         */
/* -------------------------------------------------------------------------- */

async function fetchCustomersSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const [
    summaryRows,
    companyRows,
    topCustomerRows,
    orgRows,
    repeatRows,
    growthRows,
    chatMatchedRows,
  ] = await Promise.all([
    db.execute(sql`
      select count(*)::int as total,
        count(*) filter (where created_at >= ${w.sinceIso}::timestamptz and created_at < ${w.untilIso}::timestamptz)::int as new_in_period
      from customers where tenant_id = ${ctx.tenantId}
    `),
    db.execute(sql`
      select count(*)::int as total from companies
      where tenant_id = ${ctx.tenantId} and is_active = true
    `),
    db.execute(sql`
      select cu.id, cu.name, cu.email,
        coalesce(co.name, cu.company) as company,
        count(tickets.id)::int as total,
        count(tickets.id) filter (where tickets.status in ('open','pending'))::int as open_count,
        count(tickets.id) filter (where tickets.status in ('resolved','closed'))::int as resolved_count,
        coalesce(avg(tickets.satisfaction_score) filter (where tickets.satisfaction_score is not null), 0)::float as csat,
        count(tickets.satisfaction_score)::int as csat_count,
        max(tickets.created_at) as last_ticket_at
      from customers cu
      left join companies co on co.id = cu.company_id
      left join tickets on tickets.customer_id = cu.id and ${ctx.ticketCreatedWhere}
      where cu.tenant_id = ${ctx.tenantId}
      group by cu.id, cu.name, cu.email, cu.company, co.name
      having count(tickets.id) > 0
      order by total desc, last_ticket_at desc nulls last
      limit 15
    `),
    db.execute(sql`
      select coalesce(nullif(co.name, ''), nullif(cu.company, ''), 'Independent') as key,
        count(distinct cu.id)::int as contacts,
        count(tickets.id)::int as n,
        count(tickets.id) filter (where tickets.status in ('open','pending'))::int as open_count,
        count(tickets.id) filter (where tickets.status in ('resolved','closed'))::int as resolved_count,
        coalesce(avg(tickets.satisfaction_score) filter (where tickets.satisfaction_score is not null), 0)::float as csat
      from tickets
      left join customers cu on cu.id = tickets.customer_id
      left join companies co on co.id = cu.company_id
      where ${ctx.ticketCreatedWhere}
      group by 1 order by n desc limit 12
    `),
    db.execute(sql`
      select count(*) filter (where cnt = 1)::int as one_time,
        count(*) filter (where cnt > 1)::int as repeat
      from (
        select customer_id, count(*)::int as cnt
        from tickets
        where ${ctx.ticketCreatedWhere} and tickets.customer_id is not null
        group by customer_id
      ) x
    `),
    db.execute(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from customers where customers.tenant_id = ${ctx.tenantId} and customers.created_at >= d.day and customers.created_at < d.day + interval '1 day') as new_customers
      from generate_series(date_trunc('day', ${w.sinceIso}::timestamptz), date_trunc('day', ${w.untilIso}::timestamptz), interval '1 day') as d(day)
      order by d.day
    `),
    ctx.showChat
      ? db.execute(sql`
          select count(distinct cu.id)::int as n
          from customers cu
          join chat_visitors v on v.tenant_id = cu.tenant_id and lower(v.email) = lower(cu.email)
          where cu.tenant_id = ${ctx.tenantId} and cu.email is not null
        `)
      : Promise.resolve([]),
  ]);

  const s = asRow(summaryRows);
  const repeat = asRow(repeatRows);
  const customerIdsWithTickets = num(repeat.one_time) + num(repeat.repeat);

  return {
    summary: {
      total: num(s.total),
      newInPeriod: num(s.new_in_period),
      companies: num(asRow(companyRows).total),
      chatMatched: num(asRow(chatMatchedRows).n),
      oneTime: num(repeat.one_time),
      repeat: num(repeat.repeat),
      repeatRate: pctOf(num(repeat.repeat), customerIdsWithTickets),
    },
    topCustomers: asRows(topCustomerRows).map((r) => ({
      id: String(r.id),
      name: String(r.name),
      email: r.email ? String(r.email) : null,
      company: r.company ? String(r.company) : null,
      total: num(r.total),
      open: num(r.open_count),
      resolved: num(r.resolved_count),
      csat: num(r.csat),
      csatCount: num(r.csat_count),
      lastTicketAt: r.last_ticket_at ? String(r.last_ticket_at) : null,
    })),
    organisations: asRows(orgRows).map((r) => ({
      name: String(r.key),
      contacts: num(r.contacts),
      total: num(r.n),
      open: num(r.open_count),
      resolved: num(r.resolved_count),
      csat: num(r.csat),
    })),
    trend: bucketSeries(asRows(growthRows), ["new_customers"], w.sinceIso, w.untilIso),
  };
}

/* -------------------------------------------------------------------------- */
/* Section: operations (knowledge base, automation, AI)                       */
/* -------------------------------------------------------------------------- */

async function fetchOperationsSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const [
    kbSummaryRows,
    topArticleRows,
    kbCategoryRows,
    automationRows,
    topRuleRows,
    workflowRunRows,
    approvalRows,
    aiSummaryRows,
    aiKindRows,
    aiProviderRows,
  ] = await Promise.all([
    ctx.showKb
      ? db.execute(sql`
          select count(*)::int as total,
            count(*) filter (where published)::int as published,
            count(*) filter (where created_at >= ${w.sinceIso}::timestamptz and created_at < ${w.untilIso}::timestamptz)::int as new_in_period,
            coalesce(sum(view_count), 0)::int as views,
            coalesce(avg(view_count), 0)::float as avg_views
          from kb_articles where tenant_id = ${ctx.tenantId}
        `)
      : Promise.resolve([]),
    ctx.showKb
      ? db.execute(sql`
          select a.id, a.title, a.published, coalesce(a.view_count, 0)::int as views,
            coalesce(c.name, a.category, 'Uncategorised') as category,
            a.updated_at
          from kb_articles a
          left join kb_categories c on c.id = a.category_id
          where a.tenant_id = ${ctx.tenantId}
          order by a.view_count desc nulls last, a.updated_at desc
          limit 12
        `)
      : Promise.resolve([]),
    ctx.showKb
      ? db.execute(sql`
          select coalesce(c.name, 'Uncategorised') as key, count(a.id)::int as n
          from kb_categories c
          left join kb_articles a on a.category_id = c.id and a.tenant_id = c.tenant_id
          where c.tenant_id = ${ctx.tenantId}
          group by 1 order by n desc limit 8
        `)
      : Promise.resolve([]),
    ctx.showAutomation
      ? db.execute(sql`
          select
            (select count(*)::int from automation_rules where tenant_id = ${ctx.tenantId}) as rules,
            (select count(*)::int from automation_rules where tenant_id = ${ctx.tenantId} and active) as active_rules,
            (select coalesce(sum(run_count), 0)::int from automation_rules where tenant_id = ${ctx.tenantId}) as runs,
            (select count(*)::int from workflow_rules where tenant_id = ${ctx.tenantId}) as workflows,
            (select count(*)::int from workflow_rules where tenant_id = ${ctx.tenantId} and active) as active_workflows
        `)
      : Promise.resolve([]),
    ctx.showAutomation
      ? db.execute(sql`
          select name as key, coalesce(run_count, 0)::int as n
          from automation_rules where tenant_id = ${ctx.tenantId}
          order by run_count desc nulls last, name asc limit 8
        `)
      : Promise.resolve([]),
    ctx.showAutomation
      ? db.execute(sql`
          select status as key, count(*)::int as n
          from workflow_runs
          where tenant_id = ${ctx.tenantId}
            and created_at >= ${w.sinceIso}::timestamptz
            and created_at < ${w.untilIso}::timestamptz
          group by status order by n desc
        `)
      : Promise.resolve([]),
    ctx.showAutomation
      ? db.execute(sql`
          select count(*)::int as total,
            count(*) filter (where status = 'pending')::int as pending,
            count(*) filter (where status = 'approved')::int as approved,
            count(*) filter (where status = 'rejected')::int as denied,
            count(*) filter (where status = 'expired')::int as expired,
            coalesce(avg(extract(epoch from (decided_at - requested_at))/3600) filter (where decided_at is not null), 0)::float as avg_decision_hours
          from approval_requests where tenant_id = ${ctx.tenantId}
        `)
      : Promise.resolve([]),
    ctx.showAi
      ? db.execute(sql`
          select count(*)::int as total,
            count(*) filter (where status = 'succeeded')::int as succeeded,
            count(*) filter (where status <> 'succeeded')::int as failed,
            coalesce(avg(latency_ms) filter (where latency_ms is not null), 0)::float as avg_latency,
            coalesce(sum(prompt_tokens), 0)::bigint as prompt_tokens,
            coalesce(sum(completion_tokens), 0)::bigint as completion_tokens
          from ai_interactions
          where tenant_id = ${ctx.tenantId}
            and created_at >= ${w.sinceIso}::timestamptz
            and created_at < ${w.untilIso}::timestamptz
        `)
      : Promise.resolve([]),
    ctx.showAi
      ? db.execute(sql`
          select kind as key, count(*)::int as n,
            count(*) filter (where status = 'succeeded')::int as succeeded
          from ai_interactions
          where tenant_id = ${ctx.tenantId}
            and created_at >= ${w.sinceIso}::timestamptz
            and created_at < ${w.untilIso}::timestamptz
          group by kind order by n desc
        `)
      : Promise.resolve([]),
    ctx.showAi
      ? db.execute(sql`
          select coalesce(provider, 'unknown') as key, count(*)::int as n
          from ai_interactions
          where tenant_id = ${ctx.tenantId}
            and created_at >= ${w.sinceIso}::timestamptz
            and created_at < ${w.untilIso}::timestamptz
          group by 1 order by n desc limit 6
        `)
      : Promise.resolve([]),
  ]);

  const kb = asRow(kbSummaryRows);
  const auto = asRow(automationRows);
  const approvals = asRow(approvalRows);
  const ai = asRow(aiSummaryRows);

  return {
    kb: {
      total: num(kb.total),
      published: num(kb.published),
      newInPeriod: num(kb.new_in_period),
      views: num(kb.views),
      avgViews: num(kb.avg_views),
      categories: mapCounts(kbCategoryRows),
      topArticles: asRows(topArticleRows).map((r) => ({
        id: String(r.id),
        title: String(r.title),
        published: Boolean(r.published),
        views: num(r.views),
        category: String(r.category),
        updatedAt: r.updated_at ? String(r.updated_at) : null,
      })),
    },
    automation: {
      rules: num(auto.rules),
      activeRules: num(auto.active_rules),
      runs: num(auto.runs),
      workflows: num(auto.workflows),
      activeWorkflows: num(auto.active_workflows),
      workflowRuns: mapCounts(workflowRunRows),
      topRules: mapCounts(topRuleRows),
      approvals: {
        total: num(approvals.total),
        pending: num(approvals.pending),
        approved: num(approvals.approved),
        denied: num(approvals.denied),
        expired: num(approvals.expired),
        avgDecisionHours: num(approvals.avg_decision_hours),
      },
    },
    ai: {
      total: num(ai.total),
      succeeded: num(ai.succeeded),
      failed: num(ai.failed),
      avgLatencyMs: num(ai.avg_latency),
      promptTokens: num(ai.prompt_tokens),
      completionTokens: num(ai.completion_tokens),
      byKind: asRows(aiKindRows).map((r) => ({
        key: String(r.key),
        n: num(r.n),
        succeeded: num(r.succeeded),
      })),
      byProvider: mapCounts(aiProviderRows),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Section: billing                                                           */
/* -------------------------------------------------------------------------- */

async function fetchBillingSection(ctx: ScopeCtx) {
  const w = ctx.window;
  const [subscriptionRows, invoiceRows, paymentRows] = await Promise.all([
    db.execute(sql`
      select plan, status, price_ngn, billing_cycle, cancel_at_period_end, current_period_end
      from billing_subscriptions
      where tenant_id = ${ctx.tenantId}
      order by created_at desc limit 1
    `),
    db.execute(sql`
      select status as key, count(*)::int as n, coalesce(sum(total), 0)::bigint as amount
      from billing_invoices
      where tenant_id = ${ctx.tenantId}
        and created_at >= ${w.sinceIso}::timestamptz
        and created_at < ${w.untilIso}::timestamptz
      group by status order by n desc
    `),
    db.execute(sql`
      select status as key, count(*)::int as n, coalesce(sum(amount), 0)::bigint as amount
      from billing_payments
      where tenant_id = ${ctx.tenantId}
        and created_at >= ${w.sinceIso}::timestamptz
        and created_at < ${w.untilIso}::timestamptz
      group by status order by n desc
    `),
  ]);

  const subscription = asRows(subscriptionRows)[0] ?? null;
  const invoices = asRows(invoiceRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
    amount: num(r.amount),
  }));
  const payments = asRows(paymentRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
    amount: num(r.amount),
  }));

  return {
    subscription: subscription
      ? {
          plan: String(subscription.plan),
          status: String(subscription.status),
          priceNgn: num(subscription.price_ngn),
          billingCycle: String(subscription.billing_cycle),
          cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
          currentPeriodEnd: subscription.current_period_end
            ? String(subscription.current_period_end)
            : null,
        }
      : null,
    invoices,
    payments,
    invoiceTotal: invoices.reduce((sum, r) => sum + r.n, 0),
    invoiceCollected: invoices
      .filter((r) => r.key === "paid")
      .reduce((sum, r) => sum + r.amount, 0),
    invoiceOutstanding: invoices
      .filter((r) => r.key === "open" || r.key === "overdue")
      .reduce((sum, r) => sum + r.amount, 0),
    paymentsTotal: payments.reduce((sum, r) => sum + r.n, 0),
    paymentsSucceeded: payments
      .filter((r) => r.key === "succeeded")
      .reduce((sum, r) => sum + r.amount, 0),
    paymentsFailed: payments
      .filter((r) => r.key === "failed")
      .reduce((sum, r) => sum + r.n, 0),
  };
}

/* -------------------------------------------------------------------------- */
/* Filter options                                                             */
/* -------------------------------------------------------------------------- */

export type BiFilterOptions = {
  agents: { id: string; name: string; title: string | null }[];
  departments: { id: string; name: string }[];
  statuses: { key: string; label: string }[];
  channels: string[];
  priorities: string[];
  types: { key: string; label: string }[];
};

export async function getBiFilterOptions(
  actor: Actor,
): Promise<BiFilterOptions> {
  const tenantId = actor.tenantId;
  const [agentRows, departmentRows, statusRows, typeRows, ticketTypeRows] =
    await Promise.all([
      db.execute(sql`
        select id, name, title from users
        where tenant_id = ${tenantId}
          and role in ('owner','admin','agent')
          and is_active = true
        order by name asc
      `),
      db.execute(sql`
        select id, name from departments
        where tenant_id = ${tenantId} and is_active = true
        order by name asc
      `),
      db.execute(sql`
        select key, label from ticket_statuses
        where tenant_id = ${tenantId} and is_active = true
        order by position asc, label asc
      `),
      db.execute(sql`
        select slug as key, name as label from ticket_types
        where tenant_id = ${tenantId} and is_active = true
        order by position asc, name asc
      `),
      db.execute(sql`
        select distinct type as key from tickets
        where tenant_id = ${tenantId}
        order by type asc
      `),
    ]);

  const statuses = asRows(statusRows).map((r) => ({
    key: String(r.key),
    label: String(r.label),
  }));
  const knownStatusKeys = new Set(statuses.map((s) => s.key));
  for (const fallback of [
    { key: "open", label: "Open" },
    { key: "pending", label: "Pending" },
    { key: "resolved", label: "Resolved" },
    { key: "closed", label: "Closed" },
  ]) {
    if (!knownStatusKeys.has(fallback.key)) statuses.push(fallback);
  }

  const types = asRows(typeRows).map((r) => ({
    key: String(r.key),
    label: String(r.label),
  }));
  const knownTypeKeys = new Set(types.map((t) => t.key));
  for (const r of asRows(ticketTypeRows)) {
    const key = String(r.key);
    if (!knownTypeKeys.has(key)) {
      knownTypeKeys.add(key);
      types.push({ key, label: key });
    }
  }

  return {
    agents: asRows(agentRows).map((r) => ({
      id: String(r.id),
      name: String(r.name),
      title: (r.title as string | null) ?? null,
    })),
    departments: asRows(departmentRows).map((r) => ({
      id: String(r.id),
      name: String(r.name),
    })),
    statuses,
    channels: [...CHANNELS],
    priorities: [...PRIORITIES],
    types,
  };
}

/* -------------------------------------------------------------------------- */
/* Orchestrator                                                               */
/* -------------------------------------------------------------------------- */

export type BiAvailability = Record<BiModule, boolean>;

export async function getBiReport(actor: Actor, filters: BiFilters) {
  const [tenantRow] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  const settings = tenantRow?.settings;

  const window = resolveBiWindow(filters);
  const ctx = buildScopeCtx(actor, filters, window, settings);

  const availability: BiAvailability = {
    overview: true,
    tickets: true,
    agents: true,
    channels: true,
    chat: ctx.showChat,
    calls: ctx.showCalls,
    csat: true,
    sla: ctx.showSla,
    customers: ctx.showCustomers,
    operations: ctx.showKb || ctx.showAutomation || ctx.showAi,
    billing: ctx.showBilling,
  };

  const module = filters.module;
  const available = availability[module];

  const result: {
    meta: {
      module: BiModule;
      label: string;
      description: string;
      generatedAt: string;
      window: BiWindow;
      filters: BiFilters;
      available: boolean;
      capabilities: {
        showChat: boolean;
        showCalls: boolean;
        showKb: boolean;
        showAutomation: boolean;
        showAi: boolean;
        showSla: boolean;
        showCustomers: boolean;
        showBilling: boolean;
      };
    };
    availability: BiAvailability;
    overview?: {
      tickets: Awaited<ReturnType<typeof fetchTicketsSection>>;
      agents: Awaited<ReturnType<typeof fetchAgentsRows>>;
      channels: Awaited<ReturnType<typeof fetchChannelsSection>>;
      chat: Awaited<ReturnType<typeof fetchChatSection>> | null;
      calls: Awaited<ReturnType<typeof fetchCallsSection>> | null;
      csat: Awaited<ReturnType<typeof fetchCsatSection>>;
      sla: Awaited<ReturnType<typeof fetchSlaSection>> | null;
      customers: Awaited<ReturnType<typeof fetchCustomersSection>> | null;
    };
    tickets?: Awaited<ReturnType<typeof fetchTicketsSection>>;
    agents?: Awaited<ReturnType<typeof fetchAgentsRows>>;
    channels?: Awaited<ReturnType<typeof fetchChannelsSection>>;
    chat?: Awaited<ReturnType<typeof fetchChatSection>> | null;
    calls?: Awaited<ReturnType<typeof fetchCallsSection>> | null;
    csat?: Awaited<ReturnType<typeof fetchCsatSection>>;
    sla?: Awaited<ReturnType<typeof fetchSlaSection>> | null;
    customers?: Awaited<ReturnType<typeof fetchCustomersSection>> | null;
    operations?: Awaited<ReturnType<typeof fetchOperationsSection>>;
    billing?: Awaited<ReturnType<typeof fetchBillingSection>> | null;
  } = {
    meta: {
      module,
      label: BI_MODULES.find((m) => m.key === module)?.label ?? "Reports",
      description:
        BI_MODULES.find((m) => m.key === module)?.description ?? "",
      generatedAt: new Date().toISOString(),
      window,
      filters,
      available,
      capabilities: {
        showChat: ctx.showChat,
        showCalls: ctx.showCalls,
        showKb: ctx.showKb,
        showAutomation: ctx.showAutomation,
        showAi: ctx.showAi,
        showSla: ctx.showSla,
        showCustomers: ctx.showCustomers,
        showBilling: ctx.showBilling,
      },
    },
    availability,
  };

  if (!available) return result;

  if (module === "overview") {
    const [tickets, agents, channels, chat, calls, csat, sla, customers] =
      await Promise.all([
        fetchTicketsSection(ctx),
        fetchAgentsRows(ctx),
        fetchChannelsSection(ctx),
        ctx.showChat ? fetchChatSection(ctx) : Promise.resolve(null),
        ctx.showCalls ? fetchCallsSection(ctx) : Promise.resolve(null),
        fetchCsatSection(ctx),
        ctx.showSla ? fetchSlaSection(ctx) : Promise.resolve(null),
        ctx.showCustomers ? fetchCustomersSection(ctx) : Promise.resolve(null),
      ]);
    result.overview = {
      tickets,
      agents,
      channels,
      chat,
      calls,
      csat,
      sla,
      customers,
    };
    result.tickets = tickets;
    result.agents = agents;
    result.channels = channels;
    result.chat = chat;
    result.calls = calls;
    result.csat = csat;
    result.sla = sla;
    result.customers = customers;
  } else if (module === "tickets") {
    result.tickets = await fetchTicketsSection(ctx);
  } else if (module === "agents") {
    result.agents = await fetchAgentsRows(ctx);
  } else if (module === "channels") {
    result.channels = await fetchChannelsSection(ctx);
  } else if (module === "chat") {
    result.chat = await fetchChatSection(ctx);
  } else if (module === "calls") {
    result.calls = await fetchCallsSection(ctx);
  } else if (module === "csat") {
    result.csat = await fetchCsatSection(ctx);
  } else if (module === "sla") {
    result.sla = await fetchSlaSection(ctx);
  } else if (module === "customers") {
    result.customers = await fetchCustomersSection(ctx);
  } else if (module === "operations") {
    result.operations = await fetchOperationsSection(ctx);
  } else if (module === "billing") {
    result.billing = await fetchBillingSection(ctx);
  }

  return result;
}

export type BiReport = Awaited<ReturnType<typeof getBiReport>>;
