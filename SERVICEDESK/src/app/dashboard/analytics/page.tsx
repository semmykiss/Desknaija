import Link from "next/link";
import { type ReactNode } from "react";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { chatRestrictToUserId } from "@/lib/authz/chat";
import { visibleTicketSql } from "@/lib/authz/scope";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { sql, eq, type SQL } from "drizzle-orm";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import {
  cn,
  CHANNEL_LABELS,
  PRIORITY_LABELS,
  TICKET_TYPE_LABELS,
  STATUS_LABELS,
  formatDuration,
  formatNaira,
  formatRelative,
} from "@/lib/utils";
import {
  Pulse,
  Warning,
  ChartBar,
  BookOpen,
  Robot,
  Buildings,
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
  Devices,
  CursorClick,
  Phone,
  PhoneCall,
  PhoneX,
  Radio,
  Receipt,
  ArrowsClockwise,
  HardDrives,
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

export const dynamic = "force-dynamic";

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

type Row = Record<string, any>;

const num = (v: unknown) => Number(v ?? 0);
const pctOf = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : 0;
const asRows = (v: unknown): Row[] =>
  Array.isArray(v)
    ? (v as Row[])
    : (((v as { rows?: Row[] })?.rows ?? []) as Row[]);
const asRow = (v: unknown): Row => asRows(v)[0] ?? {};

const nf = new Intl.NumberFormat("en-NG");
const fmtInt = (v: number) => nf.format(Math.round(v));

function formatSeconds(total: number): string {
  const s = Math.max(0, Math.round(total));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/** "+12%" / "-4%" vs the previous period, or null when there is no baseline. */
function growthLabel(current: number, previous: number): string | null {
  if (!previous) return null;
  const g = Math.round(((current - previous) / previous) * 100);
  return `${g >= 0 ? "+" : ""}${g}%`;
}

/**
 * Live-chat visibility predicate. Chat has no department column, so actors
 * without a tenant-wide `chat.view` only see conversations assigned to them or
 * still unassigned (mirrors `chatRestrictToUserId`).
 */
function chatScopeSql(restrictUserId: string | null): SQL {
  if (!restrictUserId) return sql`true`;
  return sql`(chat_conversations.assignee_id = ${restrictUserId} or chat_conversations.assignee_id is null)`;
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const actor = await requirePermission("report.view");
  const sp = await searchParams;
  const days = [7, 30, 90].includes(Number(sp.range)) ? Number(sp.range) : 30;
  const tenantId = actor.tenantId;
  const visible = visibleTicketSql(actor);
  const since = new Date(Date.now() - days * 24 * 3600_000);
  const prevSince = new Date(Date.now() - 2 * days * 24 * 3600_000);
  const sinceIso = since.toISOString();
  const prevSinceIso = prevSince.toISOString();

  const [tenantRow] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  // Module coverage: a section is only queried (and rendered) when the actor
  // holds the module permission and the tenant has the feature enabled.
  const showChat =
    hasPermission(actor, "chat.view") &&
    isFeatureEnabled("liveChat", tenantRow?.settings);
  const showCalls =
    hasPermission(actor, "call.view") &&
    isFeatureEnabled("callCenter", tenantRow?.settings);
  const showBilling =
    hasPermission(actor, "billing.view") &&
    isFeatureEnabled("billing", tenantRow?.settings);
  const showCustomers = hasPermission(actor, "customer.view");
  const showAutomation =
    hasPermission(actor, "automation.view") ||
    hasPermission(actor, "approval.view");
  const showKb = hasPermission(actor, "kb.view");
  const showSla = hasPermission(actor, "sla.view");

  const chatRestrict = showChat ? chatRestrictToUserId(actor) : null;
  const chatVisible = chatScopeSql(chatRestrict);
  // Visitors inherit chat visibility: a restricted actor only counts visitors
  // attached to a conversation they may open.
  const visitorVisible = chatRestrict
    ? sql`exists (select 1 from chat_conversations where chat_conversations.visitor_id = chat_visitors.id and chat_conversations.tenant_id = chat_visitors.tenant_id and ${chatVisible})`
    : sql`true`;

  // ---------------------------------------------------------------- tickets
  const [
    summaryRows,
    prevRows,
    trendRows,
    channelRows,
    priorityRows,
    typeRows,
    statusRows,
    departmentRows,
    agentRows,
    csatRows,
  ] = await Promise.all([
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
from tickets where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz and ${visible}
`),
    db.execute(sql`
select count(*)::int as total, count(*) filter (where status in ('resolved','closed'))::int as resolved
from tickets where tenant_id = ${tenantId} and created_at >= ${prevSinceIso}::timestamptz and created_at < ${sinceIso}::timestamptz and ${visible}
`),
    db.execute(sql`
select to_char(d.day, 'YYYY-MM-DD') as day,
(select count(*)::int from tickets where tickets.tenant_id = ${tenantId} and date_trunc('day', tickets.created_at) = d.day and ${visible}) as created,
(select count(*)::int from tickets where tickets.tenant_id = ${tenantId} and tickets.resolved_at is not null and date_trunc('day', tickets.resolved_at) = d.day and ${visible}) as resolved
from generate_series(date_trunc('day', ${sinceIso}::timestamptz), date_trunc('day', now()), interval '1 day') as d(day)
order by d.day
`),
    db.execute(
      sql`select channel, count(*)::int as n from tickets where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz and ${visible} group by channel order by n desc`,
    ),
    db.execute(
      sql`select priority, count(*)::int as n from tickets where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz and ${visible} group by priority order by n desc`,
    ),
    db.execute(
      sql`select type, count(*)::int as n from tickets where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz and ${visible} group by type order by n desc`,
    ),
    db.execute(
      sql`select status as key, count(*)::int as n from tickets where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz and ${visible} group by status order by n desc`,
    ),
    db.execute(sql`
select coalesce(d.name, 'Unassigned') as key, count(*)::int as n
from tickets
left join departments d on d.id = tickets.department_id
where tickets.tenant_id = ${tenantId} and tickets.created_at >= ${sinceIso}::timestamptz and ${visible}
group by 1 order by n desc
`),
    db.execute(sql`
select u.id, u.name, u.title, u.availability,
count(tickets.id)::int as assigned,
count(tickets.id) filter (where tickets.status in ('resolved','closed'))::int as resolved,
coalesce(avg(extract(epoch from (tickets.resolved_at - tickets.created_at))/60) filter (where tickets.resolved_at is not null), 0)::float as avg_res,
coalesce(avg(extract(epoch from (tickets.first_response_at - tickets.created_at))/60) filter (where tickets.first_response_at is not null), 0)::float as avg_fr,
coalesce(avg(tickets.satisfaction_score), 0)::float as csat,
count(tickets.satisfaction_score)::int as csat_count
${
  showChat
    ? sql`, (select count(*)::int from chat_conversations where chat_conversations.assignee_id = u.id and chat_conversations.tenant_id = u.tenant_id and chat_conversations.created_at >= ${sinceIso}::timestamptz and ${chatVisible}) as chats`
    : sql`, 0::int as chats`
}
${
  showCalls
    ? sql`, (select count(*)::int from call_log where call_log.handled_by = u.id and call_log.tenant_id = u.tenant_id and call_log.created_at >= ${sinceIso}::timestamptz) as calls`
    : sql`, 0::int as calls`
}
from users u
left join tickets on tickets.assignee_id = u.id and tickets.tenant_id = u.tenant_id and tickets.created_at >= ${sinceIso}::timestamptz and ${visible}
where u.tenant_id = ${tenantId} and u.role in ('owner','admin','agent') and u.is_active = true
group by u.id, u.name, u.title, u.availability
order by resolved desc, assigned desc
`),
    db.execute(
      sql`select satisfaction_score as score, count(*)::int as n from tickets where tenant_id = ${tenantId} and satisfaction_score is not null and created_at >= ${sinceIso}::timestamptz and ${visible} group by satisfaction_score order by satisfaction_score`,
    ),
  ]);

  // ------------------------------------------------------------------ chat
  const [
    chatSummaryRows,
    chatPrevRows,
    chatQualityRows,
    chatTrendRows,
    chatMsgRows,
    chatCsatRows,
    routingRows,
    routingStatsRows,
    visitorRows,
    visitorGeoRows,
    engagementRows,
  ] = showChat
    ? await Promise.all([
        db.execute(sql`
select
count(*)::int as total,
count(*) filter (where status in ('resolved','closed'))::int as resolved,
count(*) filter (where status = 'open')::int as open,
count(*) filter (where ticket_id is not null)::int as converted,
count(*) filter (where offline = true)::int as offline
from chat_conversations
where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz and ${chatVisible}
`),
        db.execute(sql`
select count(*)::int as total
from chat_conversations
where tenant_id = ${tenantId} and created_at >= ${prevSinceIso}::timestamptz and created_at < ${sinceIso}::timestamptz and ${chatVisible}
`),
        db.execute(sql`
select
coalesce(avg(extract(epoch from (fr.first_agent_at - chat_conversations.created_at))/60) filter (where fr.first_agent_at is not null), 0)::float as avg_fr,
count(*) filter (where fr.first_agent_at is not null)::int as responded,
coalesce(avg(extract(epoch from (chat_conversations.last_message_at - chat_conversations.created_at))/60) filter (where chat_conversations.status in ('resolved','closed') and chat_conversations.last_message_at is not null), 0)::float as avg_handle,
coalesce(avg(chat_conversations.csat_rating), 0)::float as csat_avg,
count(chat_conversations.csat_rating)::int as csat_count
from chat_conversations
left join lateral (
  select min(chat_messages.created_at) as first_agent_at
  from chat_messages
  where chat_messages.conversation_id = chat_conversations.id
    and chat_messages.author_type = 'agent'
    and chat_messages.is_internal = false
) fr on true
where chat_conversations.tenant_id = ${tenantId}
  and chat_conversations.created_at >= ${sinceIso}::timestamptz
  and ${chatVisible}
`),
        db.execute(sql`
select to_char(d.day, 'YYYY-MM-DD') as day,
(select count(*)::int from chat_conversations where chat_conversations.tenant_id = ${tenantId} and date_trunc('day', chat_conversations.created_at) = d.day and ${chatVisible}) as created,
(select count(*)::int from chat_conversations where chat_conversations.tenant_id = ${tenantId} and chat_conversations.status in ('resolved','closed') and date_trunc('day', chat_conversations.updated_at) = d.day and ${chatVisible}) as closed
from generate_series(date_trunc('day', ${sinceIso}::timestamptz), date_trunc('day', now()), interval '1 day') as d(day)
order by d.day
`),
        db.execute(sql`
select chat_messages.author_type::text as author, count(*)::int as n
from chat_messages
join chat_conversations on chat_conversations.id = chat_messages.conversation_id
where chat_conversations.tenant_id = ${tenantId}
  and chat_messages.created_at >= ${sinceIso}::timestamptz
  and ${chatVisible}
group by chat_messages.author_type
order by n desc
`),
        db.execute(sql`
select csat_rating as score, count(*)::int as n
from chat_conversations
where tenant_id = ${tenantId} and csat_rating is not null
  and created_at >= ${sinceIso}::timestamptz and ${chatVisible}
group by csat_rating order by csat_rating
`),
        db.execute(sql`
select coalesce(r.name, d.reason) as key, count(*)::int as n
from chat_routing_decisions d
left join chat_routing_rules r on r.id = d.rule_id
where d.tenant_id = ${tenantId} and d.created_at >= ${sinceIso}::timestamptz
group by 1 order by n desc limit 6
`),
        db.execute(sql`
select count(*)::int as total,
count(*) filter (where assignee_id is null)::int as unrouted,
count(*) filter (where rule_id is not null)::int as matched
from chat_routing_decisions
where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz
`),
        db.execute(sql`
select count(*)::int as total,
count(*) filter (where last_seen_at >= ${sinceIso}::timestamptz)::int as active,
count(*) filter (where email is not null)::int as identified,
count(*) filter (where created_at >= ${sinceIso}::timestamptz)::int as new_visitors
from chat_visitors
where chat_visitors.tenant_id = ${tenantId} and ${visitorVisible}
`),
        db.execute(sql`
select coalesce(nullif(country, ''), 'Unknown') as key, count(*)::int as n
from chat_visitors
where chat_visitors.tenant_id = ${tenantId} and chat_visitors.country is not null and ${visitorVisible}
group by 1 order by n desc limit 5
`),
        db.execute(sql`
select t.name as key, count(f.id)::int as n
from chat_engagement_triggers t
left join chat_engagement_fires f on f.trigger_id = t.id and f.created_at >= ${sinceIso}::timestamptz
where t.tenant_id = ${tenantId}
group by t.name order by n desc limit 5
`),
      ])
    : [[], [], [], [], [], [], [], [], [], [], []];

  // ----------------------------------------------------------------- calls
  const [
    callSummaryRows,
    callPrevRows,
    callTrendRows,
    dispositionRows,
    ivrRows,
    callInfraRows,
    voicemailRows,
  ] = showCalls
    ? await Promise.all([
        db.execute(sql`
select
count(*)::int as total,
count(*) filter (where direction = 'inbound')::int as inbound,
count(*) filter (where direction = 'outbound')::int as outbound,
count(*) filter (where status in ('answered','completed','in-progress'))::int as answered,
count(*) filter (where status in ('busy','failed','no-answer','canceled'))::int as missed,
coalesce(avg(duration_seconds), 0)::float as avg_seconds,
coalesce(sum(duration_seconds), 0)::bigint as talk_seconds,
count(*) filter (where ticket_id is not null)::int as linked_tickets,
count(*) filter (where conversation_id is not null)::int as linked_chats
from call_log where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz
`),
        db.execute(sql`
select count(*)::int as total
from call_log where tenant_id = ${tenantId} and created_at >= ${prevSinceIso}::timestamptz and created_at < ${sinceIso}::timestamptz
`),
        db.execute(sql`
select to_char(d.day, 'YYYY-MM-DD') as day,
(select count(*)::int from call_log where call_log.tenant_id = ${tenantId} and date_trunc('day', call_log.created_at) = d.day) as calls
from generate_series(date_trunc('day', ${sinceIso}::timestamptz), date_trunc('day', now()), interval '1 day') as d(day)
order by d.day
`),
        db.execute(sql`
select coalesce(nullif(disposition, ''), 'Not set') as key, count(*)::int as n
from call_log where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz
group by 1 order by n desc limit 6
`),
        db.execute(sql`
select coalesce(m.name, 'No menu') as key, count(*)::int as n
from call_log c
left join ivr_menus m on m.id = c.ivr_menu_id
where c.tenant_id = ${tenantId} and c.created_at >= ${sinceIso}::timestamptz and c.ivr_menu_id is not null
group by 1 order by n desc limit 5
`),
        db.execute(sql`
select
(select count(*)::int from phone_numbers where tenant_id = ${tenantId}) as numbers,
(select count(*)::int from phone_numbers where tenant_id = ${tenantId} and status = 'active') as active_numbers,
(select count(*)::int from ivr_menus where tenant_id = ${tenantId}) as menus,
(select count(*)::int from sip_trunks where tenant_id = ${tenantId}) as trunks
`),
        db.execute(sql`
select count(*)::int as total,
count(*) filter (where status = 'new')::int as fresh,
count(*) filter (where heard_at is not null)::int as heard
from voicemail_messages
where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz
`),
      ])
    : [[], [], [], [], [], [], []];

  // -------------------------------------------------------------- customers
  const [
    customerRows,
    companyRows,
    topCustomerRows,
    chatLinkedRows,
  ] = showCustomers
    ? await Promise.all([
        db.execute(sql`
select count(*)::int as total,
count(*) filter (where created_at >= ${sinceIso}::timestamptz)::int as new_in_period
from customers where tenant_id = ${tenantId}
`),
        db.execute(sql`
select count(*)::int as n from companies where tenant_id = ${tenantId} and is_active = true
`),
        db.execute(sql`
select cu.id, cu.name, cu.email, cu.company,
count(tickets.id)::int as total,
count(tickets.id) filter (where tickets.status in ('open','pending'))::int as open,
max(tickets.created_at) as last_ticket_at
from customers cu
left join tickets on tickets.customer_id = cu.id and tickets.tenant_id = cu.tenant_id and tickets.created_at >= ${sinceIso}::timestamptz and ${visible}
where cu.tenant_id = ${tenantId}
group by cu.id, cu.name, cu.email, cu.company
order by total desc, last_ticket_at desc nulls last
limit 8
`),
        db.execute(sql`
select count(distinct cu.id)::int as n
from customers cu
join chat_visitors v on v.tenant_id = cu.tenant_id and lower(v.email) = lower(cu.email)
where cu.tenant_id = ${tenantId} and cu.email is not null
`),
      ])
    : [[], [], [], []];

  // ------------------------------------------------------- automation / KB
  const [
    automationRows,
    topRuleRows,
    workflowRunRows,
    approvalRows,
    kbRows,
    topArticleRows,
    kbCategoryRows,
  ] = showAutomation || showKb
    ? await Promise.all([
        showAutomation
          ? db.execute(sql`
select
(select count(*)::int from automation_rules where tenant_id = ${tenantId}) as rules,
(select count(*)::int from automation_rules where tenant_id = ${tenantId} and active)::int as active_rules,
(select coalesce(sum(run_count), 0)::int from automation_rules where tenant_id = ${tenantId}) as runs,
(select count(*)::int from workflow_rules where tenant_id = ${tenantId}) as workflows,
(select count(*)::int from workflow_rules where tenant_id = ${tenantId} and active)::int as active_workflows
`)
          : Promise.resolve([]),
        showAutomation
          ? db.execute(sql`
select name as key, coalesce(run_count, 0)::int as n
from automation_rules where tenant_id = ${tenantId}
order by run_count desc nulls last, name asc limit 6
`)
          : Promise.resolve([]),
        showAutomation
          ? db.execute(sql`
select status as key, count(*)::int as n
from workflow_runs
where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz
group by status order by n desc
`)
          : Promise.resolve([]),
        showAutomation
          ? db.execute(sql`
select count(*)::int as total,
count(*) filter (where status = 'pending')::int as pending,
count(*) filter (where status = 'approved')::int as approved,
count(*) filter (where status = 'denied')::int as denied,
count(*) filter (where status = 'expired')::int as expired,
coalesce(avg(extract(epoch from (decided_at - requested_at))/3600) filter (where decided_at is not null), 0)::float as avg_decision_hours
from approval_requests where tenant_id = ${tenantId}
`)
          : Promise.resolve([]),
        showKb
          ? db.execute(sql`
select count(*)::int as total,
count(*) filter (where published)::int as published,
count(*) filter (where created_at >= ${sinceIso}::timestamptz)::int as new_in_period,
coalesce(sum(view_count), 0)::int as views,
coalesce(avg(view_count), 0)::float as avg_views
from kb_articles where tenant_id = ${tenantId}
`)
          : Promise.resolve([]),
        showKb
          ? db.execute(sql`
select title as key, coalesce(view_count, 0)::int as n, published
from kb_articles where tenant_id = ${tenantId}
order by view_count desc nulls last, updated_at desc limit 6
`)
          : Promise.resolve([]),
        showKb
          ? db.execute(sql`
select c.name as key, count(a.id)::int as n
from kb_categories c
left join kb_articles a on a.category_id = c.id and a.tenant_id = c.tenant_id
where c.tenant_id = ${tenantId}
group by c.name order by n desc limit 6
`)
          : Promise.resolve([]),
      ])
    : [[], [], [], [], [], [], []];

  // --------------------------------------------------------------- billing
  const [subscriptionRows, invoiceRows, paymentRows] = showBilling
    ? await Promise.all([
        db.execute(sql`
select plan, status, price_ngn, billing_cycle, cancel_at_period_end, current_period_end
from billing_subscriptions
where tenant_id = ${tenantId}
order by created_at desc limit 1
`),
        db.execute(sql`
select status as key, count(*)::int as n, coalesce(sum(total), 0)::bigint as amount
from billing_invoices
where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz
group by status order by n desc
`),
        db.execute(sql`
select status as key, count(*)::int as n, coalesce(sum(amount), 0)::bigint as amount
from billing_payments
where tenant_id = ${tenantId} and created_at >= ${sinceIso}::timestamptz
group by status order by n desc
`),
      ])
    : [[], [], []];

  // ------------------------------------------------------------------- SLA
  const [slaPolicyRows, slaSummaryRows] = showSla
    ? await Promise.all([
        db.execute(sql`
select p.name as key,
count(tickets.id)::int as total,
count(tickets.id) filter (where tickets.resolved_at is not null and (tickets.due_at is null or tickets.resolved_at <= tickets.due_at))::int as met
from sla_policies p
left join tickets on tickets.sla_policy_id = p.id and tickets.tenant_id = p.tenant_id and tickets.created_at >= ${sinceIso}::timestamptz and ${visible}
where p.tenant_id = ${tenantId}
group by p.name order by total desc limit 6
`),
        db.execute(sql`
select
(select count(*)::int from sla_policies where tenant_id = ${tenantId}) as policies,
(select count(*)::int from sla_alerts where tenant_id = ${tenantId} and sent_at >= ${sinceIso}::timestamptz) as alerts
`),
      ])
    : [[], []];

  // ------------------------------------------------------------ projections
  const s = asRow(summaryRows);
  const prev = asRow(prevRows);
  const total = num(s.total);
  const resolved = num(s.resolved);
  const prevTotal = num(prev.total);
  const trend = asRows(trendRows).map((r) => ({
    day: String(r.day),
    created: num(r.created),
    resolved: num(r.resolved),
  }));
  const channels = asRows(channelRows).map((r) => ({
    key: String(r.channel),
    n: num(r.n),
  }));
  const priorities = asRows(priorityRows).map((r) => ({
    key: String(r.priority),
    n: num(r.n),
  }));
  const types = asRows(typeRows).map((r) => ({
    key: String(r.type),
    n: num(r.n),
  }));
  const statuses = asRows(statusRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));
  const departments = asRows(departmentRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));
  const agents = asRows(agentRows).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    title: r.title as string | null,
    availability: String(r.availability),
    assigned: num(r.assigned),
    resolved: num(r.resolved),
    avgRes: num(r.avg_res),
    avgFr: num(r.avg_fr),
    csat: num(r.csat),
    csatCount: num(r.csat_count),
    chats: num(r.chats),
    calls: num(r.calls),
  }));
  const csatDist = asRows(csatRows).map((r) => ({
    score: num(r.score),
    n: num(r.n),
  }));
  const csatCount = num(s.csat_count);
  const csatAvg = num(s.csat_avg);
  const csatPositive = csatDist
    .filter((c) => c.score >= 4)
    .reduce((a, c) => a + c.n, 0);
  const csatPositivePct = pctOf(csatPositive, csatCount);

  const closedOrResolved = resolved + num(s.active);
  const slaCompliance = closedOrResolved
    ? pctOf(num(s.resolved_on_time), closedOrResolved)
    : 100;
  const growth = growthLabel(total, prevTotal);

  // chat projections
  const chat = asRow(chatSummaryRows);
  const chatQuality = asRow(chatQualityRows);
  const chatTotal = num(chat.total);
  const chatResolved = num(chat.resolved);
  const chatGrowth = growthLabel(chatTotal, num(asRow(chatPrevRows).total));
  const chatTrend = asRows(chatTrendRows).map((r) => ({
    day: String(r.day),
    created: num(r.created),
    closed: num(r.closed),
  }));
  const chatCsatDist = asRows(chatCsatRows).map((r) => ({
    score: num(r.score),
    n: num(r.n),
  }));
  const chatCsatAvg = num(chatQuality.csat_avg);
  const chatCsatCount = num(chatQuality.csat_count);
  const chatMsgs = asRows(chatMsgRows).map((r) => ({
    key: String(r.author),
    n: num(r.n),
  }));
  const chatMsgTotal = chatMsgs.reduce((a, r) => a + r.n, 0);
  const routing = asRows(routingRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));
  const routingStats = asRow(routingStatsRows);
  const visitors = asRow(visitorRows);
  const visitorGeo = asRows(visitorGeoRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));
  const engagement = asRows(engagementRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));

  // call projections
  const call = asRow(callSummaryRows);
  const callTotal = num(call.total);
  const callGrowth = growthLabel(callTotal, num(asRow(callPrevRows).total));
  const callTrend = asRows(callTrendRows).map((r) => ({
    day: String(r.day),
    calls: num(r.calls),
  }));
  const dispositions = asRows(dispositionRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));
  const ivrUsage = asRows(ivrRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));
  const callInfra = asRow(callInfraRows);
  const voicemail = asRow(voicemailRows);

  // customer projections
  const customer = asRow(customerRows);
  const customerTotal = num(customer.total);
  const customerNew = num(customer.new_in_period);
  const companies = num(asRow(companyRows).n);
  const topCustomers = asRows(topCustomerRows).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    email: r.email as string | null,
    company: r.company as string | null,
    total: num(r.total),
    open: num(r.open),
    lastTicketAt: r.last_ticket_at ? String(r.last_ticket_at) : null,
  }));
  const chatLinked = num(asRow(chatLinkedRows).n);

  // automation / KB projections
  const automation = asRow(automationRows);
  const topRules = asRows(topRuleRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));
  const workflowRuns = asRows(workflowRunRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));
  const workflowRunTotal = workflowRuns.reduce((a, r) => a + r.n, 0);
  const approvals = asRow(approvalRows);
  const kb = asRow(kbRows);
  const topArticles = asRows(topArticleRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
    published: Boolean(r.published),
  }));
  const kbCategories = asRows(kbCategoryRows).map((r) => ({
    key: String(r.key),
    n: num(r.n),
  }));

  // billing projections
  const subscription = asRows(subscriptionRows)[0];
  const invoices = asRows(invoiceRows);
  const invoiceTotal = invoices.reduce((a, r) => a + num(r.n), 0);
  const invoiceCollected = invoices
    .filter((r) => r.key === "paid")
    .reduce((a, r) => a + num(r.amount), 0);
  const invoiceOutstanding = invoices
    .filter((r) => r.key === "open")
    .reduce((a, r) => a + num(r.amount), 0);
  const payments = asRows(paymentRows);
  const paymentsSucceeded = payments
    .filter((r) => r.key === "succeeded")
    .reduce((a, r) => a + num(r.amount), 0);
  const paymentsFailed = payments
    .filter((r) => r.key === "failed")
    .reduce((a, r) => a + num(r.n), 0);

  // SLA projections
  const slaPolicies = asRows(slaPolicyRows).map((r) => ({
    key: String(r.key),
    total: num(r.total),
    met: num(r.met),
  }));
  const slaSummary = asRow(slaSummaryRows);

  const maxTrend = Math.max(
    1,
    ...trend.map((t) => Math.max(t.created, t.resolved)),
  );
  const maxAgent = Math.max(
    1,
    ...agents.map((a) => Math.max(a.assigned, a.resolved)),
  );

  const channelKpis: KpiItem[] = [];
  if (showChat) {
    channelKpis.push(
      {
        label: "Chat conversations",
        value: fmtInt(chatTotal),
        sub: chatGrowth
          ? `${chatGrowth} vs previous ${days} days · ${chatResolved} closed`
          : `${chatResolved} closed in period`,
        icon: <MessagesSquare className="h-3.5 w-3.5" />,
      },
      {
        label: "Chat CSAT",
        value: chatCsatAvg ? chatCsatAvg.toFixed(1) : "-",
        sub: chatCsatCount
          ? `${chatCsatCount} rating${chatCsatCount === 1 ? "" : "s"}`
          : "No ratings yet",
        icon: <Star className="h-3.5 w-3.5" />,
      },
    );
  }
  if (showCalls) {
    channelKpis.push(
      {
        label: "Calls handled",
        value: fmtInt(callTotal),
        sub: callGrowth
          ? `${callGrowth} vs previous ${days} days · ${num(call.answered)} answered`
          : `${num(call.answered)} answered`,
        icon: <PhoneCall className="h-3.5 w-3.5" />,
      },
      {
        label: "Avg call length",
        value: formatSeconds(num(call.avg_seconds)),
        sub: `${formatSeconds(num(call.talk_seconds))} total talk time`,
        icon: <Timer className="h-3.5 w-3.5" />,
      },
    );
  }
  if (showCustomers) {
    channelKpis.push({
      label: "Customers",
      value: fmtInt(customerTotal),
      sub: `${fmtInt(customerNew)} new in this period`,
      icon: <UserPlus className="h-3.5 w-3.5" />,
    });
  }
  if (showAutomation) {
    channelKpis.push({
      label: "Automation runs",
      value: fmtInt(num(automation.runs)),
      sub: `${num(automation.active_rules)} of ${num(automation.rules)} rules active`,
      icon: <Lightning className="h-3.5 w-3.5" />,
    });
  }
  if (showKb) {
    channelKpis.push({
      label: "KB views",
      value: fmtInt(num(kb.views)),
      sub: `${num(kb.published)} of ${num(kb.total)} articles published`,
      icon: <Eye className="h-3.5 w-3.5" />,
    });
  }
  if (showBilling) {
    channelKpis.push({
      label: "Revenue collected",
      value: formatNaira(paymentsSucceeded || invoiceCollected),
      sub: `${fmtInt(invoiceTotal)} invoices · ${formatNaira(invoiceOutstanding)} outstanding`,
      icon: <CreditCard className="h-3.5 w-3.5" />,
    });
  }

  const coverage: string[] = ["Tickets"];
  if (showChat) coverage.push("Live chat");
  if (showCalls) coverage.push("Call center");
  if (showCustomers) coverage.push("Customers");
  if (showAutomation) coverage.push("Automation");
  if (showKb) coverage.push("Knowledge base");
  if (showBilling) coverage.push("Billing");
  if (showSla) coverage.push("SLA");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        subtitle={`Cross-module business intelligence across ${coverage.length} ${coverage.length === 1 ? "area" : "areas"}: ${coverage.join(", ")}.`}
        icon={<ChartBar className="h-5 w-5" />}
        action={
          <div
            className="inline-flex gap-1 rounded-xl border border-border bg-card p-1"
            role="group"
            aria-label="Date range"
          >
            {RANGES.map((r) => (
              <Link
                key={r.value}
                href={`/dashboard/analytics?range=${r.value}`}
                aria-current={String(days) === r.value ? "true" : undefined}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  String(days) === r.value
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {r.label}
              </Link>
            ))}
          </div>
        }
      />

      {/* ---------------------------------------------------- core KPIs */}
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-divider sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            label: "Tickets created",
            value: fmtInt(total),
            sub:
              growth === null
                ? "No prior period data"
                : `${growth} vs previous ${days} days`,
            icon: <Tray className="h-3.5 w-3.5" />,
          },
          {
            label: "Resolved",
            value: fmtInt(resolved),
            sub: `${pctOf(resolved, total)}% of tickets created`,
            icon: <CheckCircle className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg first response",
            value: formatDuration(num(s.avg_fr)),
            sub: "Across tickets with a reply",
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            label: "Avg resolution time",
            value: formatDuration(num(s.avg_res)),
            sub: `${num(s.reopened)} reopenings in period`,
            icon: <TrendUp className="h-3.5 w-3.5" />,
          },
        ].map((c) => (
          <div key={c.label} className="min-w-0 bg-card px-5 py-5 sm:px-6">
            <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground [&_svg]:text-brass-text">
              {c.icon}
              {c.label}
            </p>
            <p className="mt-2.5 whitespace-nowrap font-display text-[2rem] font-normal leading-none tracking-[-0.02em] tabular-nums">
              {c.value}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {c.sub}
            </p>
          </div>
        ))}
      </div>

      {channelKpis.length > 0 && (
        <KpiGrid items={channelKpis} />
      )}

      {/* ------------------------------------- ticket trend, SLA and CSAT */}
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
              points={trend.map((t) => ({
                day: t.day,
                created: t.created,
                resolved: t.resolved,
              }))}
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
              <CardTitle className="flex items-center gap-2">
                <ChartBar className="h-4 w-4 text-brass-text" /> SLA compliance
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-end justify-between">
                <span className="font-display text-4xl font-normal tracking-[-0.02em] tabular-nums">
                  {slaCompliance}%
                </span>
                <span className="mb-1 text-xs text-muted-foreground">
                  {num(s.resolved_on_time)} met of {closedOrResolved} tickets
                </span>
              </div>
              <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full",
                    slaCompliance >= 70 ? "bg-primary" : "bg-status-breached",
                  )}
                  style={{ width: `${slaCompliance}%` }}
                />
              </div>
              <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                <Warning className="h-3.5 w-3.5 text-destructive" />{" "}
                {num(s.breached)} breach{num(s.breached) === 1 ? "" : "es"} in
                this period
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Star className="h-4 w-4 text-brass-text" /> Customer
                satisfaction
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-end justify-between">
                <span className="text-4xl font-bold">
                  {csatAvg ? csatAvg.toFixed(1) : "-"}
                  <span className="text-base font-normal text-muted-foreground">
                    /5
                  </span>
                </span>
                <span className="mb-1 text-xs text-muted-foreground">
                  {csatCount} response{csatCount === 1 ? "" : "s"} ·{" "}
                  {csatPositivePct}% positive
                </span>
              </div>
              <ScoreDistribution dist={csatDist} count={csatCount} />
            </CardContent>
          </Card>
        </div>
      </div>

      {/* ------------------------------------------------------ breakdowns */}
      <div className="grid gap-6 lg:grid-cols-3">
        <BreakdownCard
          title="By channel"
          rows={channels}
          labels={CHANNEL_LABELS}
          colors={CHART_COLORS}
          total={total}
          emptyText="No tickets in this period."
        />
        <BreakdownCard
          title="By priority"
          rows={priorities}
          labels={PRIORITY_LABELS}
          colors={["bg-primary", "bg-chart-5", "bg-chart-2", "bg-muted-foreground/50"]}
          total={total}
          emptyText="No tickets in this period."
        />
        <BreakdownCard
          title="By type"
          rows={types}
          labels={TICKET_TYPE_LABELS}
          colors={["bg-primary", "bg-chart-4", "bg-chart-2", "bg-brass"]}
          total={total}
          emptyText="No tickets in this period."
        />
        <BreakdownCard
          title="By status"
          rows={statuses}
          labels={STATUS_LABELS}
          colors={["bg-primary", "bg-chart-2", "bg-success", "bg-chart-4"]}
          total={total}
          emptyText="No tickets in this period."
        />
        <BreakdownCard
          title="By department"
          rows={departments}
          colors={CHART_COLORS}
          total={total}
          emptyText="No tickets in this period."
        />
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Workspace mix</CardTitle>
            <CardDescription>
              Where this period&apos;s work is coming from.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <MixRow
              icon={<Tray className="h-3.5 w-3.5" />}
              label="Tickets"
              value={fmtInt(total)}
              hint={`${fmtInt(num(s.active))} open or pending`}
            />
            {showChat && (
              <MixRow
                icon={<MessagesSquare className="h-3.5 w-3.5" />}
                label="Chat conversations"
                value={fmtInt(chatTotal)}
                hint={`${fmtInt(num(chat.converted))} converted to tickets`}
              />
            )}
            {showCalls && (
              <MixRow
                icon={<Phone className="h-3.5 w-3.5" />}
                label="Calls"
                value={fmtInt(callTotal)}
                hint={`${fmtInt(num(call.linked_tickets))} linked to tickets`}
              />
            )}
            {showCustomers && (
              <MixRow
                icon={<Users className="h-3.5 w-3.5" />}
                label="Customers"
                value={fmtInt(customerTotal)}
                hint={`${fmtInt(companies)} active companies`}
              />
            )}
            {showKb && (
              <MixRow
                icon={<BookOpen className="h-3.5 w-3.5" />}
                label="KB articles"
                value={fmtInt(num(kb.total))}
                hint={`${fmtInt(num(kb.views))} views all-time`}
              />
            )}
            {showAutomation && (
              <MixRow
                icon={<Lightning className="h-3.5 w-3.5" />}
                label="Automation runs"
                value={fmtInt(num(automation.runs))}
                hint={`${fmtInt(num(automation.active_rules))} active rules`}
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* ------------------------------------------------------- live chat */}
      {showChat && (
        <section className="space-y-4">
          <SectionHeading
            icon={<MessagesSquare className="h-4 w-4" />}
            title="Live chat"
            description="Conversations, response quality, routing and visitor intelligence."
          />
          <KpiGrid
            items={[
              {
                label: "Conversations",
                value: fmtInt(chatTotal),
                sub: `${fmtInt(num(chat.open))} open · ${fmtInt(chatResolved)} closed`,
                icon: <MessageSquare className="h-3.5 w-3.5" />,
              },
              {
                label: "Avg first response",
                value: formatDuration(num(chatQuality.avg_fr)),
                sub: `${fmtInt(num(chatQuality.responded))} of ${fmtInt(chatTotal)} conversations got a reply`,
                icon: <Clock className="h-3.5 w-3.5" />,
              },
              {
                label: "Avg handle time",
                value: formatDuration(num(chatQuality.avg_handle)),
                sub: "From first message to closure",
                icon: <Timer className="h-3.5 w-3.5" />,
              },
              {
                label: "Converted to tickets",
                value: fmtInt(num(chat.converted)),
                sub: `${pctOf(num(chat.converted), chatTotal)}% of conversations`,
                icon: <GitBranch className="h-3.5 w-3.5" />,
              },
            ]}
          />

          <div className="grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Conversation volume</CardTitle>
                  <CardDescription>
                    Created vs closed per day
                  </CardDescription>
                </div>
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-primary" />{" "}
                    Created
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-chart-3" />{" "}
                    Closed
                  </span>
                </div>
              </CardHeader>
              <CardContent>
                <TrendChart
                  points={chatTrend.map((t) => ({
                    day: t.day,
                    created: t.created,
                    closed: t.closed,
                  }))}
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
                  <span className="text-4xl font-bold">
                    {chatCsatAvg ? chatCsatAvg.toFixed(1) : "-"}
                    <span className="text-base font-normal text-muted-foreground">
                      /5
                    </span>
                  </span>
                  <span className="mb-1 text-xs text-muted-foreground">
                    {chatCsatCount} rating{chatCsatCount === 1 ? "" : "s"}
                  </span>
                </div>
                <ScoreDistribution dist={chatCsatDist} count={chatCsatCount} />
                <div className="mt-4 space-y-2 border-t border-divider pt-3 text-xs text-muted-foreground">
                  {chatMsgs.map((m) => (
                    <div key={m.key} className="flex justify-between">
                      <span className="capitalize">
                        {m.key === "customer" ? "Visitors" : m.key} messages
                      </span>
                      <span className="tabular-nums">
                        {fmtInt(m.n)} ({pctOf(m.n, chatMsgTotal)}%)
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <GitBranch className="h-4 w-4 text-primary" /> Routing
                </CardTitle>
                <CardDescription>
                  {fmtInt(num(routingStats.total))} routing decisions in this
                  period.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {routing.length === 0 ? (
                  <EmptyNote text="No routing decisions in this period." />
                ) : (
                  routing.map((r, i) => (
                    <MiniBar
                      key={r.key}
                      label={r.key}
                      value={r.n}
                      max={Math.max(1, ...routing.map((x) => x.n))}
                      color={CHART_COLORS[i % CHART_COLORS.length]}
                    />
                  ))
                )}
                <p className="border-t border-divider pt-3 text-xs text-muted-foreground">
                  {fmtInt(num(routingStats.unrouted))} left unassigned ·{" "}
                  {fmtInt(num(routingStats.matched))} matched a rule.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Globe className="h-4 w-4 text-primary" /> Visitor
                  intelligence
                </CardTitle>
                <CardDescription>
                  Who is reaching out through the widget.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <MixRow
                  icon={<Users className="h-3.5 w-3.5" />}
                  label="Visitors"
                  value={fmtInt(num(visitors.total))}
                  hint={`${fmtInt(num(visitors.new_visitors))} new this period`}
                />
                <MixRow
                  icon={<Pulse className="h-3.5 w-3.5" />}
                  label="Active (30d)"
                  value={fmtInt(num(visitors.active))}
                  hint="Seen recently"
                />
                <MixRow
                  icon={<Headset className="h-3.5 w-3.5" />}
                  label="Identified"
                  value={fmtInt(num(visitors.identified))}
                  hint="Shared an email address"
                />
                {visitorGeo.length > 0 && (
                  <div className="space-y-2 border-t border-divider pt-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Top locations
                    </p>
                    {visitorGeo.map((g, i) => (
                      <MiniBar
                        key={g.key}
                        label={g.key}
                        value={g.n}
                        max={Math.max(1, ...visitorGeo.map((x) => x.n))}
                        color={CHART_COLORS[i % CHART_COLORS.length]}
                      />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <CursorClick className="h-4 w-4 text-primary" />{" "}
                  Engagement
                </CardTitle>
                <CardDescription>
                  Proactive trigger fires in this period.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {engagement.length === 0 ? (
                  <EmptyNote text="No engagement triggers fired." />
                ) : (
                  engagement.map((e, i) => (
                    <MiniBar
                      key={e.key}
                      label={e.key}
                      value={e.n}
                      max={Math.max(1, ...engagement.map((x) => x.n))}
                      color={CHART_COLORS[i % CHART_COLORS.length]}
                    />
                  ))
                )}
                <p className="border-t border-divider pt-3 text-xs text-muted-foreground">
                  <Devices className="mr-1 inline h-3.5 w-3.5" />
                  Widget sessions are deduplicated per visitor and page.
                </p>
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      {/* ------------------------------------------------------ call center */}
      {showCalls && (
        <section className="space-y-4">
          <SectionHeading
            icon={<PhoneCall className="h-4 w-4" />}
            title="Call center"
            description="Call volume, handling quality, IVR usage and telephony infrastructure."
          />
          <KpiGrid
            items={[
              {
                label: "Calls",
                value: fmtInt(callTotal),
                sub: `${fmtInt(num(call.inbound))} inbound · ${fmtInt(num(call.outbound))} outbound`,
                icon: <Phone className="h-3.5 w-3.5" />,
              },
              {
                label: "Answered",
                value: fmtInt(num(call.answered)),
                sub: `${pctOf(num(call.answered), callTotal)}% answer rate · ${fmtInt(num(call.missed))} missed`,
                icon: <PhoneCall className="h-3.5 w-3.5" />,
              },
              {
                label: "Avg call length",
                value: formatSeconds(num(call.avg_seconds)),
                sub: `${formatSeconds(num(call.talk_seconds))} total talk time`,
                icon: <Timer className="h-3.5 w-3.5" />,
              },
              {
                label: "Voicemails",
                value: fmtInt(num(voicemail.total)),
                sub: `${fmtInt(num(voicemail.fresh))} untouched`,
                icon: <Voicemail className="h-3.5 w-3.5" />,
              },
            ]}
          />

          <div className="grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>Call volume</CardTitle>
                <CardDescription>Calls handled per day</CardDescription>
              </CardHeader>
              <CardContent>
                <TrendChart
                  points={callTrend.map((t) => ({ day: t.day, calls: t.calls }))}
                  series={[
                    { key: "calls", label: "Calls", className: "bg-primary" },
                  ]}
                />
              </CardContent>
            </Card>

            <div className="space-y-6">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Radio className="h-4 w-4 text-primary" /> Infrastructure
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <MixRow
                    icon={<Phone className="h-3.5 w-3.5" />}
                    label="Phone numbers"
                    value={fmtInt(num(callInfra.numbers))}
                    hint={`${fmtInt(num(callInfra.active_numbers))} active`}
                  />
                  <MixRow
                    icon={<Headset className="h-3.5 w-3.5" />}
                    label="IVR menus"
                    value={fmtInt(num(callInfra.menus))}
                  />
                  <MixRow
                    icon={<HardDrives className="h-3.5 w-3.5" />}
                    label="SIP trunks"
                    value={fmtInt(num(callInfra.trunks))}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Pulse className="h-4 w-4 text-primary" /> Outcomes
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <MixRow
                    icon={<CheckCircle className="h-3.5 w-3.5" />}
                    label="Linked to tickets"
                    value={fmtInt(num(call.linked_tickets))}
                  />
                  <MixRow
                    icon={<MessagesSquare className="h-3.5 w-3.5" />}
                    label="Linked to chats"
                    value={fmtInt(num(call.linked_chats))}
                  />
                  <MixRow
                    icon={<PhoneX className="h-3.5 w-3.5" />}
                    label="Missed"
                    value={fmtInt(num(call.missed))}
                  />
                </CardContent>
              </Card>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <BreakdownCard
              title="By disposition"
              rows={dispositions}
              colors={CHART_COLORS}
              total={callTotal}
              emptyText="No calls in this period."
            />
            <BreakdownCard
              title="By IVR menu"
              rows={ivrUsage}
              colors={CHART_COLORS}
              total={callTotal}
              emptyText="No IVR-handled calls in this period."
            />
          </div>
        </section>
      )}

      {/* -------------------------------------------------------- customers */}
      {showCustomers && (
        <section className="space-y-4">
          <SectionHeading
            icon={<Users className="h-4 w-4" />}
            title="Customers"
            description="Growth, company coverage and the most active contacts."
          />
          <KpiGrid
            items={[
              {
                label: "Total customers",
                value: fmtInt(customerTotal),
                sub: `${fmtInt(customerNew)} added this period`,
                icon: <Users className="h-3.5 w-3.5" />,
              },
              {
                label: "Active companies",
                value: fmtInt(companies),
                sub: "Organisations on record",
                icon: <Buildings className="h-3.5 w-3.5" />,
              },
              {
                label: "Chat-matched contacts",
                value: fmtInt(chatLinked),
                sub: "Widget visitors matched by email",
                icon: <MessagesSquare className="h-3.5 w-3.5" />,
              },
              {
                label: "Tickets per customer",
                value: total ? (customerTotal ? (total / customerTotal).toFixed(1) : "-") : "-",
                sub: "Created in this period",
                icon: <Tray className="h-3.5 w-3.5" />,
              },
            ]}
          />

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-primary" /> Top
                customers
              </CardTitle>
              <CardDescription>
                Most active contacts by tickets created in this period.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/60 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      <th className="px-5 py-3 font-medium">Customer</th>
                      <th className="px-4 py-3 font-medium">Company</th>
                      <th className="px-4 py-3 font-medium">Tickets</th>
                      <th className="px-4 py-3 font-medium">Open</th>
                      <th className="px-4 py-3 font-medium">Last activity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider">
                    {topCustomers.map((c) => (
                      <tr key={c.id} className="hover:bg-muted/40">
                        <td className="px-5 py-3">
                          <p className="font-medium">{c.name}</p>
                          {c.email && (
                            <p className="text-xs text-muted-foreground">
                              {c.email}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {c.company ?? "-"}
                        </td>
                        <td className="px-4 py-3 font-medium">{c.total}</td>
                        <td className="px-4 py-3">
                          {c.open > 0 ? (
                            <span className="font-medium text-warning">
                              {c.open}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">0</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {c.lastTicketAt
                            ? formatRelative(c.lastTicketAt)
                            : "No tickets"}
                        </td>
                      </tr>
                    ))}
                    {topCustomers.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-5 py-10 text-center text-muted-foreground"
                        >
                          No customer activity in this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {/* --------------------------------------------- automation & knowledge */}
      {(showAutomation || showKb) && (
        <section className="space-y-4">
          <SectionHeading
            icon={<FlowArrow className="h-4 w-4" />}
            title="Automation & knowledge"
            description="Rule execution, workflow runs, approvals and self-serve content."
          />

          {showAutomation && (
            <KpiGrid
              items={[
                {
                  label: "Automation rules",
                  value: fmtInt(num(automation.rules)),
                  sub: `${fmtInt(num(automation.active_rules))} active`,
                  icon: <Lightning className="h-3.5 w-3.5" />,
                },
                {
                  label: "Automation runs",
                  value: fmtInt(num(automation.runs)),
                  sub: "All-time executions",
                  icon: <Pulse className="h-3.5 w-3.5" />,
                },
                {
                  label: "Workflow runs",
                  value: fmtInt(workflowRunTotal),
                  sub: `${fmtInt(num(automation.workflows))} workflows configured`,
                  icon: <FlowArrow className="h-3.5 w-3.5" />,
                },
                {
                  label: "Approvals pending",
                  value: fmtInt(num(approvals.pending)),
                  sub: `${fmtInt(num(approvals.approved))} approved · ${fmtInt(num(approvals.denied))} denied`,
                  icon: <ShieldCheck className="h-3.5 w-3.5" />,
                },
              ]}
            />
          )}

          {showKb && (
            <KpiGrid
              items={[
                {
                  label: "KB articles",
                  value: fmtInt(num(kb.total)),
                  sub: `${fmtInt(num(kb.published))} published · ${fmtInt(num(kb.new_in_period))} new`,
                  icon: <BookOpen className="h-3.5 w-3.5" />,
                },
                {
                  label: "Article views",
                  value: fmtInt(num(kb.views)),
                  sub: "All-time reads",
                  icon: <Eye className="h-3.5 w-3.5" />,
                },
                {
                  label: "Avg views / article",
                  value: num(kb.avg_views).toFixed(0),
                  sub: "Helps spot stale content",
                  icon: <Gauge className="h-3.5 w-3.5" />,
                },
                {
                  label: "KB categories",
                  value: fmtInt(kbCategories.length),
                  sub: "Content organisation",
                  icon: <FileText className="h-3.5 w-3.5" />,
                },
              ]}
            />
          )}

          <div className="grid gap-6 lg:grid-cols-3">
            {showAutomation && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    Most-run automations
                  </CardTitle>
                  <CardDescription>
                    Rules by execution count.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {topRules.length === 0 ? (
                    <EmptyNote text="No automation rules yet." />
                  ) : (
                    topRules.map((r, i) => (
                      <MiniBar
                        key={r.key}
                        label={r.key}
                        value={r.n}
                        max={Math.max(1, ...topRules.map((x) => x.n))}
                        color={CHART_COLORS[i % CHART_COLORS.length]}
                      />
                    ))
                  )}
                </CardContent>
              </Card>
            )}

            {showAutomation && (
              <BreakdownCard
                title="Workflow runs"
                rows={workflowRuns}
                colors={["bg-success", "bg-status-breached", "bg-chart-2"]}
                total={workflowRunTotal}
                emptyText="No workflow runs in this period."
              />
            )}

            {showKb && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Most-read articles</CardTitle>
                  <CardDescription>
                    Self-serve content driving deflection.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {topArticles.length === 0 ? (
                    <EmptyNote text="No knowledge base articles yet." />
                  ) : (
                    topArticles.map((a, i) => (
                      <MiniBar
                        key={a.key}
                        label={a.key}
                        value={a.n}
                        hint={a.published ? "Published" : "Draft"}
                        max={Math.max(1, ...topArticles.map((x) => x.n))}
                        color={CHART_COLORS[i % CHART_COLORS.length]}
                      />
                    ))
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          {showAutomation && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="h-4 w-4 text-primary" /> Approvals
                </CardTitle>
                <CardDescription>
                  Workflow approval requests and decision latency.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <MixRow
                  icon={<Clock className="h-3.5 w-3.5" />}
                  label="Pending"
                  value={fmtInt(num(approvals.pending))}
                />
                <MixRow
                  icon={<CheckCircle className="h-3.5 w-3.5" />}
                  label="Approved"
                  value={fmtInt(num(approvals.approved))}
                />
                <MixRow
                  icon={<Warning className="h-3.5 w-3.5" />}
                  label="Denied"
                  value={fmtInt(num(approvals.denied))}
                />
                <MixRow
                  icon={<Timer className="h-3.5 w-3.5" />}
                  label="Avg decision time"
                  value={
                    num(approvals.avg_decision_hours)
                      ? `${num(approvals.avg_decision_hours).toFixed(1)}h`
                      : "-"
                  }
                />
              </CardContent>
            </Card>
          )}
        </section>
      )}

      {/* ---------------------------------------------------------- billing */}
      {showBilling && (
        <section className="space-y-4">
          <SectionHeading
            icon={<Receipt className="h-4 w-4" />}
            title="Billing"
            description="Subscriptions, invoicing and payment health."
          />
          <KpiGrid
            items={[
              {
                label: "Plan",
                value: subscription ? String(subscription.plan) : "None",
                sub: subscription
                  ? `${formatNaira(num(subscription.price_ngn))} / ${String(subscription.billing_cycle)} · ${String(subscription.status)}`
                  : "No active subscription",
                icon: <CreditCard className="h-3.5 w-3.5" />,
              },
              {
                label: "Collected",
                value: formatNaira(paymentsSucceeded || invoiceCollected),
                sub: "Successful payments in period",
                icon: <CheckCircle className="h-3.5 w-3.5" />,
              },
              {
                label: "Outstanding",
                value: formatNaira(invoiceOutstanding),
                sub: `${fmtInt(invoices.filter((r) => r.key === "open").reduce((a, r) => a + num(r.n), 0))} open invoices`,
                icon: <Clock className="h-3.5 w-3.5" />,
              },
              {
                label: "Failed payments",
                value: fmtInt(paymentsFailed),
                sub: "Require dunning follow-up",
                icon: <Warning className="h-3.5 w-3.5" />,
              },
            ]}
          />

          <div className="grid gap-6 lg:grid-cols-2">
            <BreakdownCard
              title="Invoices by status"
              rows={invoices.map((r) => ({
                key: String(r.key),
                n: num(r.n),
                sub: formatNaira(num(r.amount)),
              }))}
              colors={CHART_COLORS}
              total={invoiceTotal}
              emptyText="No invoices in this period."
            />
            <BreakdownCard
              title="Payments by status"
              rows={payments.map((r) => ({
                key: String(r.key),
                n: num(r.n),
                sub: formatNaira(num(r.amount)),
              }))}
              colors={CHART_COLORS}
              total={payments.reduce((a, r) => a + num(r.n), 0)}
              emptyText="No payments in this period."
            />
          </div>
        </section>
      )}

      {/* -------------------------------------------------------------- SLA */}
      {showSla && (
        <section className="space-y-4">
          <SectionHeading
            icon={<ShieldCheck className="h-4 w-4" />}
            title="Service levels"
            description="Policy coverage and attainment across the period."
          />
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Gauge className="h-4 w-4 text-primary" /> Attainment by
                  policy
                </CardTitle>
                <CardDescription>
                  Tickets resolved within target, grouped by SLA policy.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {slaPolicies.length === 0 ? (
                  <EmptyNote text="No SLA policies configured." />
                ) : (
                  slaPolicies.map((p, i) => {
                    const rate = pctOf(p.met, p.total);
                    return (
                      <div key={p.key}>
                        <div className="mb-1 flex justify-between text-sm">
                          <span>{p.key}</span>
                          <span className="text-muted-foreground">
                            {p.met}/{p.total} met ({rate}%)
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              "h-full rounded-full",
                              rate >= 70
                                ? CHART_COLORS[i % CHART_COLORS.length]
                                : "bg-status-breached",
                            )}
                            style={{ width: `${rate}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="h-4 w-4 text-primary" /> Coverage
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <MixRow
                  icon={<ShieldCheck className="h-3.5 w-3.5" />}
                  label="Policies"
                  value={fmtInt(num(slaSummary.policies))}
                />
                <MixRow
                  icon={<Warning className="h-3.5 w-3.5" />}
                  label="Alerts sent"
                  value={fmtInt(num(slaSummary.alerts))}
                  hint="This period"
                />
                <MixRow
                  icon={<Fire className="h-3.5 w-3.5" />}
                  label="Breached tickets"
                  value={fmtInt(num(s.breached))}
                />
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      {/* ------------------------------------------------ agent performance */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" /> Agent performance
          </CardTitle>
          <CardDescription>
            Workload and outcomes for tickets created in this period
            {showChat || showCalls
              ? ", plus chat and call handling."
              : "."}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  <th className="px-5 py-3 font-medium">Agent</th>
                  <th className="px-4 py-3 font-medium">Workload</th>
                  <th className="px-4 py-3 font-medium">Assigned</th>
                  <th className="px-4 py-3 font-medium">Resolved</th>
                  <th className="px-4 py-3 font-medium">Avg first response</th>
                  <th className="px-4 py-3 font-medium">Avg resolution</th>
                  {showChat && (
                    <th className="px-4 py-3 font-medium">Chats</th>
                  )}
                  {showCalls && (
                    <th className="px-4 py-3 font-medium">Calls</th>
                  )}
                  <th className="px-4 py-3 font-medium">CSAT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {agents.map((a) => (
                  <tr key={a.id} className="hover:bg-muted/40">
                    <td className="px-5 py-3">
                      <p className="font-medium">{a.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {a.title ?? "Support"} ·{" "}
                        <span className="capitalize">{a.availability}</span>
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex h-2 w-32 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full bg-primary"
                          style={{ width: `${(a.resolved / maxAgent) * 100}%` }}
                        />
                        <div
                          className="h-full bg-chart-4"
                          style={{
                            width: `${((a.assigned - a.resolved) / maxAgent) * 100}%`,
                          }}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        <span className="text-primary">resolved</span> ·{" "}
                        <span className="text-primary">in progress</span>
                      </p>
                    </td>
                    <td className="px-4 py-3 font-medium">{a.assigned}</td>
                    <td className="px-4 py-3 font-medium">{a.resolved}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <span className="whitespace-nowrap">
                        {a.assigned ? formatDuration(a.avgFr) : "-"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <span className="whitespace-nowrap">
                        {a.resolved ? formatDuration(a.avgRes) : "-"}
                      </span>
                    </td>
                    {showChat && (
                      <td className="px-4 py-3 text-muted-foreground">
                        {a.chats || "-"}
                      </td>
                    )}
                    {showCalls && (
                      <td className="px-4 py-3 text-muted-foreground">
                        {a.calls || "-"}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      {a.csatCount ? (
                        <span className="font-medium">
                          {a.csat.toFixed(1)}{" "}
                          <span className="text-xs font-normal text-muted-foreground">
                            ({a.csatCount})
                          </span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                  </tr>
                ))}
                {agents.length === 0 && (
                  <tr>
                    <td
                      colSpan={showChat || showCalls ? 9 : 7}
                      className="px-5 py-10 text-center text-muted-foreground"
                    >
                      No agents yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <ArrowsClockwise className="h-3 w-3" /> Figures refresh on every page load.{" "}
        {num(s.reopened) ? (
          <>
            <Fire className="h-3 w-3 text-warning" /> {num(s.reopened)}{" "}
            reopened ticket{num(s.reopened) === 1 ? "" : "s"} this period.
          </>
        ) : null}
        <Robot className="ml-2 h-3 w-3" /> Covering {coverage.join(", ")}.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------- components */

const CHART_COLORS = [
  "bg-primary",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
  "bg-muted-foreground/50",
];

type KpiItem = {
  label: string;
  value: string | number;
  sub?: string;
  icon?: ReactNode;
};

function KpiGrid({ items }: { items: KpiItem[] }) {
  return (
    <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-divider sm:grid-cols-2 xl:grid-cols-4">
      {items.map((c) => (
        <div key={c.label} className="min-w-0 bg-card px-5 py-5 sm:px-6">
          <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground [&_svg]:text-brass-text">
            {c.icon}
            {c.label}
          </p>
          <p className="mt-2.5 whitespace-nowrap font-display text-[2rem] font-normal leading-none tracking-[-0.02em] tabular-nums">
            {c.value}
          </p>
          {c.sub ? (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {c.sub}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function SectionHeading({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-brass/35 bg-background text-brass-text">
        {icon}
      </span>
      <div>
        <h2 className="font-display text-[1.25rem] font-normal leading-tight tracking-[-0.01em]">
          {title}
        </h2>
        {description ? (
          <p className="text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
    </div>
  );
}

type TrendPoint = { day: string } & Record<string, number | string>;

function TrendChart({
  points,
  series,
}: {
  points: TrendPoint[];
  series: { key: string; label: string; className: string }[];
}) {
  const max = Math.max(
    1,
    ...points.flatMap((p) => series.map((s) => num(p[s.key]))),
  );
  return (
    <div>
      <div className="relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex flex-col justify-between pb-0"
        >
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="border-t border-dashed border-border/60"
            />
          ))}
        </div>
        <div className="relative flex h-48 items-end gap-[3px]">
          {points.map((p) => (
            <div
              key={p.day}
              className="group relative flex h-full flex-1 items-end justify-center gap-[2px]"
              title={`${p.day}: ${series
                .map((s) => `${s.label} ${num(p[s.key])}`)
                .join(", ")}`}
            >
              {series.map((s) => {
                const v = num(p[s.key]);
                return (
                  <div
                    key={s.key}
                    className={cn(
                      "w-full max-w-[10px] rounded-t-[3px] transition-colors",
                      s.className,
                    )}
                    style={{
                      height: `${Math.max(v ? 4 : 0, (v / max) * 100)}%`,
                    }}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2.5 flex justify-between text-[11px] text-muted-foreground">
        <span>{points[0]?.day}</span>
        <span>{points[Math.floor(points.length / 2)]?.day}</span>
        <span>{points[points.length - 1]?.day}</span>
      </div>
    </div>
  );
}

function ScoreDistribution({
  dist,
  count,
}: {
  dist: { score: number; n: number }[];
  count: number;
}) {
  return (
    <div className="mt-3 space-y-1.5">
      {[5, 4, 3, 2, 1].map((score) => {
        const n = dist.find((c) => c.score === score)?.n ?? 0;
        const pct = count ? Math.round((n / count) * 100) : 0;
        return (
          <div key={score} className="flex items-center gap-2 text-xs">
            <span className="w-6 text-muted-foreground">{score}★</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full",
                  score >= 4 ? "bg-primary" : "bg-chart-2",
                )}
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="w-6 text-right text-muted-foreground">{n}</span>
          </div>
        );
      })}
    </div>
  );
}

function BreakdownCard({
  title,
  rows,
  labels,
  colors,
  total,
  emptyText,
}: {
  title: string;
  rows: { key: string; n: number; sub?: string }[];
  labels?: Record<string, string>;
  colors: string[];
  total: number;
  emptyText: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length === 0 && <EmptyNote text={emptyText} />}
        {rows.map((r, i) => {
          const pct = total ? Math.round((r.n / total) * 100) : 0;
          return (
            <div key={r.key}>
              <div className="mb-1 flex justify-between text-sm">
                <span>{labels?.[r.key] ?? r.key}</span>
                <span className="text-muted-foreground">
                  {r.sub ? `${r.sub} · ` : ""}
                  {r.n} ({pct}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full",
                    colors[i % colors.length],
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function MiniBar({
  label,
  value,
  max,
  color,
  hint,
}: {
  label: string;
  value: number;
  max: number;
  color: string;
  hint?: string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-sm">
        <span className="truncate">{label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {fmtInt(value)}
          {hint ? ` · ${hint}` : ""}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full", color)}
          style={{ width: `${Math.min(100, (value / max) * 100)}%` }}
        />
      </div>
    </div>
  );
}

function MixRow({
  icon,
  label,
  value,
  hint,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="font-medium tabular-nums">{value}</span>
        {hint ? (
          <span className="block text-[11px] text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </span>
    </div>
  );
}

function EmptyNote({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}
