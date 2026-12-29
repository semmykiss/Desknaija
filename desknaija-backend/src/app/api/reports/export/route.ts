/**
 * CSV export for the DeskNaija BI reports workspace.
 *
 * `GET /api/reports/export?module=tickets&range=30&...`
 *
 * Uses the exact same filter parsing and scoped query service as the
 * `/dashboard/reports` page, so the exported CSV always matches what the
 * signed-in user can see on screen.
 */
import { guardPermission } from "@/lib/authz/http";
import {
  getBiReport,
  parseBiFilters,
  BI_MODULES,
  type BiModule,
  type BiReport,
} from "@/lib/services/reports-bi";

type CsvCell = string | number | boolean | null | undefined;
type CsvSection = {
  title: string;
  columns: string[];
  rows: CsvCell[][];
};

function csvEscape(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  // Neutralise spreadsheet formula injection from customer-authored fields.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function kvRows(entries: [string, CsvCell][]): CsvCell[][] {
  return entries.map(([k, v]) => [k, v]);
}

function section(
  title: string,
  columns: string[],
  rows: CsvCell[][],
): CsvSection | null {
  if (!rows.length) return null;
  return { title, columns, rows };
}

function renderCsv(sections: CsvSection[]): string {
  const lines: string[] = [];
  for (const s of sections) {
    lines.push(`"${s.title.replace(/"/g, '""')}"`);
    lines.push(s.columns.map(csvEscape).join(","));
    for (const row of s.rows) lines.push(row.map(csvEscape).join(","));
    lines.push("");
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

function ticketsSections(t: NonNullable<BiReport["tickets"]>): CsvSection[] {
  const s = t.summary;
  const out: (CsvSection | null)[] = [
    section("Summary", ["Metric", "Value"], kvRows([
      ["Total tickets created", s.total],
      ["Open", s.open],
      ["Pending", s.pending],
      ["Resolved", s.resolved],
      ["Closed", s.closed],
      ["Resolved in period", s.resolvedInPeriod],
      ["Unassigned (open/pending)", s.unassigned],
      ["Reopened tickets", s.reopened],
      ["Reopen events", s.reopenEvents],
      ["Avg first response (minutes)", Math.round(s.avgFr)],
      ["Avg resolution time (minutes)", Math.round(s.avgRes)],
      ["SLA compliance (%)", s.slaCompliance],
      ["SLA first response (%)", s.slaFirstResponseRate],
      ["SLA resolution (%)", s.slaResolutionRate],
      ["SLA breached", s.slaBreached],
      ["CSAT average", s.csatAvg.toFixed(2)],
      ["CSAT responses", s.csatCount],
      ["CSAT positive", s.csatPositive],
      ["Overdue open tickets", s.overdueOpen],
      ["At-risk open tickets", s.atRiskOpen],
      ["Previous period total", s.prevTotal],
      ["Created growth (%)", s.totalGrowth ?? "n/a"],
      ["Previous period resolved", s.prevResolved],
      ["Resolved growth (%)", s.resolvedGrowth ?? "n/a"],
    ])),
    section("Volume trend", ["Date", "Created", "Resolved"], t.trend.map((p) => [p.day, p.created, p.resolved])),
    section("Status breakdown", ["Status", "Tickets"], t.status.map((r) => [r.key, r.n])),
    section("Priority breakdown", ["Priority", "Tickets"], t.priority.map((r) => [r.key, r.n])),
    section("Channel breakdown", ["Channel", "Tickets"], t.channel.map((r) => [r.key, r.n])),
    section("Type breakdown", ["Type", "Tickets"], t.type.map((r) => [r.key, r.n])),
    section("Department breakdown", ["Department", "Tickets"], t.department.map((r) => [r.key, r.n])),
    section("Category breakdown", ["Category", "Tickets"], t.category.map((r) => [r.key, r.n])),
    section("Tag breakdown", ["Tag", "Tickets"], t.tags.map((r) => [r.key, r.n])),
    section("First response buckets", ["Bucket", "Tickets"], t.buckets.firstResponse.map((r) => [r.key, r.n])),
    section("Resolution buckets", ["Bucket", "Tickets"], t.buckets.resolution.map((r) => [r.key, r.n])),
    section("Backlog ageing", ["Age bucket", "Open tickets"], t.aging.map((r) => [r.key, r.n])),
    section("Backlog summary", ["Metric", "Value"], kvRows([
      ["Open/pending backlog", t.backlog.count],
      ["Unassigned", t.backlog.unassigned],
      ["Overdue", t.backlog.overdue],
      ["Reopened", t.backlog.reopened],
    ])),
    section(
      "Ageing open tickets",
      ["Number", "Subject", "Status", "Priority", "Channel", "Assignee", "Created", "Due", "Age (hours)"],
      t.oldestTickets.map((r) => [
        `#${r.number}`, r.subject, r.status, r.priority, r.channel, r.assignee,
        r.createdAt, r.dueAt, Math.round(r.ageHours),
      ]),
    ),
    section(
      "At-risk tickets",
      ["Number", "Subject", "Status", "Priority", "Assignee", "Due", "First response due", "Hours to due"],
      t.atRiskTickets.map((r) => [
        `#${r.number}`, r.subject, r.status, r.priority, r.assignee,
        r.dueAt, r.firstResponseDueAt, r.hoursToDue.toFixed(1),
      ]),
    ),
    section(
      "Reopened tickets",
      ["Number", "Subject", "Status", "Priority", "Reopened count", "Assignee", "Created"],
      t.reopenedTickets.map((r) => [
        `#${r.number}`, r.subject, r.status, r.priority, r.reopenedCount, r.assignee, r.createdAt,
      ]),
    ),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function agentSections(a: NonNullable<BiReport["agents"]>): CsvSection[] {
  const out: (CsvSection | null)[] = [
    section(
      "Agent performance",
      [
        "Agent", "Title", "Availability", "Assigned", "Resolved", "Open",
        "Avg first response (min)", "Avg resolution (min)", "CSAT", "CSAT responses",
        "Reopened", "SLA met", "SLA breached", "Chats", "Calls",
        "Open now", "Tracked minutes", "Billable minutes",
      ],
      a.agents.map((r) => [
        r.name, r.title, r.availability, r.assigned, r.resolved, r.open,
        Math.round(r.avgFr), Math.round(r.avgRes), r.csat ? r.csat.toFixed(2) : "",
        r.csatCount, r.reopened, r.slaMet, r.slaBreached, r.chats, r.calls,
        r.openNow, r.trackedMinutes, r.billableMinutes,
      ]),
    ),
    section("Availability", ["Availability", "Agents"], a.availability.map((r) => [r.key, r.n])),
    section("Team volume", ["Team", "Tickets", "Resolved"], a.teams.map((r) => [r.key, r.n, r.sub ?? ""])),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function channelSections(c: NonNullable<BiReport["channels"]>): CsvSection[] {
  const out: (CsvSection | null)[] = [
    section(
      "Channel performance",
      [
        "Channel", "Total tickets", "Open", "Resolved", "Avg first response (min)",
        "Avg resolution (min)", "CSAT", "CSAT responses", "CSAT positive (%)", "SLA compliance (%)",
      ],
      c.channels.map((r) => [
        r.channel, r.total, r.open, r.resolved, Math.round(r.avgFr), Math.round(r.avgRes),
        r.csat ? r.csat.toFixed(2) : "", r.csatCount, r.csatPositivePct, r.slaCompliance,
      ]),
    ),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function chatSections(c: NonNullable<BiReport["chat"]>): CsvSection[] {
  const out: (CsvSection | null)[] = [
    section("Chat summary", ["Metric", "Value"], kvRows([
      ["Total conversations", c.summary.total],
      ["Open", c.summary.open],
      ["Pending", c.summary.pending],
      ["Resolved/closed", c.summary.closed],
      ["Converted to ticket", c.summary.converted],
      ["Offline messages", c.summary.offline],
      ["Unassigned", c.summary.unassigned],
      ["CSAT average", c.summary.csatAvg.toFixed(2)],
      ["CSAT responses", c.summary.csatCount],
      ["Avg first response (min)", Math.round(c.quality.avgFr)],
      ["Avg handle time (min)", Math.round(c.quality.avgHandle)],
      ["Previous period", c.summary.prevTotal],
      ["Growth (%)", c.summary.growth ?? "n/a"],
    ])),
    section("Chat trend", ["Date", "Created", "Closed"], c.trend.map((p) => [p.day, p.created, p.closed])),
    section("Chat status", ["Status", "Conversations"], c.status.map((r) => [r.key, r.n])),
    section("Chat priority", ["Priority", "Conversations"], c.priority.map((r) => [r.key, r.n])),
    section("Chat messages by author", ["Author", "Messages"], c.messages.map((r) => [r.key, r.n])),
    section("Chat response buckets", ["Bucket", "Conversations"], c.quality.buckets.map((r) => [r.key, r.n])),
    section("Chat CSAT distribution", ["Rating", "Responses"], c.csatDistribution.map((r) => [r.score, r.n])),
    section(
      "Chat agent performance",
      ["Agent", "Conversations", "Closed", "CSAT", "CSAT responses"],
      c.agents.map((r) => [r.name, r.conversations, r.closed, r.csat ? r.csat.toFixed(2) : "", r.csatCount]),
    ),
    section("Visitors", ["Metric", "Value"], kvRows([
      ["Total visitors", c.visitors.total],
      ["New in period", c.visitors.newVisitors],
      ["Active", c.visitors.active],
      ["Identified", c.visitors.identified],
    ])),
    section("Visitor geography", ["Country", "Visitors"], c.visitors.geo.map((r) => [r.key, r.n])),
    section("Routing", ["Metric", "Value"], kvRows([
      ["Routing decisions", c.routing.total],
      ["Matched a rule", c.routing.matched],
      ["Unrouted", c.routing.unrouted],
    ])),
    section("Routing rules", ["Rule", "Routed"], c.routing.rules.map((r) => [r.key, r.n])),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function callSections(c: NonNullable<BiReport["calls"]>): CsvSection[] {
  const out: (CsvSection | null)[] = [
    section("Call summary", ["Metric", "Value"], kvRows([
      ["Total calls", c.summary.total],
      ["Inbound", c.summary.inbound],
      ["Outbound", c.summary.outbound],
      ["Answered", c.summary.answered],
      ["Missed", c.summary.missed],
      ["Answer rate (%)", c.summary.answerRate],
      ["Avg talk time (seconds)", Math.round(c.summary.avgSeconds)],
      ["Total talk time (seconds)", c.summary.talkSeconds],
      ["Linked tickets", c.summary.linkedTickets],
      ["Linked chats", c.summary.linkedChats],
      ["Previous period", c.summary.prevTotal],
      ["Growth (%)", c.summary.growth ?? "n/a"],
    ])),
    section("Call trend", ["Date", "Calls", "Answered"], c.trend.map((p) => [p.day, p.calls, p.answered])),
    section("Call status", ["Status", "Calls"], c.status.map((r) => [r.key, r.n])),
    section("Call direction", ["Direction", "Calls"], c.direction.map((r) => [r.key, r.n])),
    section("Dispositions", ["Disposition", "Calls"], c.dispositions.map((r) => [r.key, r.n])),
    section("IVR menus", ["Menu", "Calls"], c.ivr.map((r) => [r.key, r.n])),
    section(
      "Call agent performance",
      ["Agent", "Calls", "Answered", "Talk time (seconds)", "Avg talk (seconds)"],
      c.agents.map((r) => [r.name, r.calls, r.answered, r.talkSeconds, Math.round(r.avgSeconds)]),
    ),
    section("Voicemail", ["Metric", "Value"], kvRows([
      ["Total", c.voicemail.total],
      ["New", c.voicemail.fresh],
      ["Heard", c.voicemail.heard],
    ])),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function csatSections(c: NonNullable<BiReport["csat"]>): CsvSection[] {
  const s = c.summary;
  const out: (CsvSection | null)[] = [
    section("CSAT summary", ["Metric", "Value"], kvRows([
      ["Combined average", s.combinedAvg],
      ["Total responses", s.totalResponses],
      ["Ticket CSAT average", s.ticket.avg.toFixed(2)],
      ["Ticket responses", s.ticket.responses],
      ["Ticket response rate (%)", s.ticket.responseRate],
      ["Ticket positive (%)", s.ticket.positivePct],
      ["Ticket surveys sent", s.ticket.sent],
      ["Chat CSAT average", s.chat.avg.toFixed(2)],
      ["Chat responses", s.chat.responses],
      ["Chat positive (%)", s.chat.positivePct],
    ])),
    section("CSAT trend", ["Date", "Label", "Average score", "Responses"], c.trend.map((p) => [p.day, p.label, p.avgScore, p.responses])),
    section("Ticket score distribution", ["Rating", "Responses"], c.ticketDistribution.map((r) => [r.score, r.n])),
    section("Chat score distribution", ["Rating", "Responses"], c.chatDistribution.map((r) => [r.score, r.n])),
    section(
      "Ticket feedback",
      ["Reference", "Subject", "Rating", "Comment", "Customer", "Assignee", "At"],
      c.feedback.map((r) => [r.reference, r.subject, r.rating, r.comment, r.customer, r.assignee, r.at]),
    ),
    section(
      "Chat feedback",
      ["Reference", "Subject", "Rating", "Comment", "Customer", "Assignee", "At"],
      c.chatFeedback.map((r) => [r.reference, r.subject, r.rating, r.comment, r.customer, r.assignee, r.at]),
    ),
    section("Agent CSAT", ["Agent", "Responses", "CSAT"], c.agents.map((r) => [r.name, r.responses, r.csat.toFixed(2)])),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function slaSections(s: NonNullable<BiReport["sla"]>): CsvSection[] {
  const out: (CsvSection | null)[] = [
    section(
      "SLA by policy",
      ["Policy", "Tickets", "First response met", "First response breached", "Resolution met", "Resolution breached", "First response (%)", "Resolution (%)", "Compliance (%)"],
      s.policies.map((r) => [
        r.name, r.total, r.frMet, r.frBreached, r.resMet, r.resBreached,
        r.firstResponseRate, r.resolutionRate, r.compliance,
      ]),
    ),
    section(
      "SLA by priority",
      ["Priority", "Tickets", "Breached", "First response (%)", "Resolution (%)", "Compliance (%)"],
      s.priorities.map((r) => [r.priority, r.total, r.breached, r.firstResponseRate, r.resolutionRate, r.compliance]),
    ),
    section("SLA trend", ["Date", "Label", "Met", "Breached"], s.trend.map((p) => [p.day, p.label, p.met, p.breached])),
    section(
      "Open tickets by due date",
      ["Number", "Subject", "Status", "Priority", "Assignee", "Due", "First response due", "Hours to due"],
      s.riskTickets.map((r) => [
        `#${r.number}`, r.subject, r.status, r.priority, r.assignee,
        r.dueAt, r.firstResponseDueAt, r.hoursToDue.toFixed(1),
      ]),
    ),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function customerSections(c: NonNullable<BiReport["customers"]>): CsvSection[] {
  const out: (CsvSection | null)[] = [
    section("Customer summary", ["Metric", "Value"], kvRows([
      ["Total customers", c.summary.total],
      ["New in period", c.summary.newInPeriod],
      ["Companies", c.summary.companies],
      ["Repeat customers", c.summary.repeat],
      ["One-time customers", c.summary.oneTime],
      ["Repeat rate (%)", c.summary.repeatRate],
      ["Matched to chat visitors", c.summary.chatMatched],
    ])),
    section(
      "Top customers",
      ["Customer", "Email", "Company", "Tickets", "Open", "Resolved", "CSAT", "CSAT responses", "Last ticket"],
      c.topCustomers.map((r) => [
        r.name, r.email, r.company, r.total, r.open, r.resolved,
        r.csat ? r.csat.toFixed(2) : "", r.csatCount, r.lastTicketAt,
      ]),
    ),
    section(
      "Organisations",
      ["Organisation", "Contacts", "Tickets", "Open", "Resolved", "CSAT"],
      c.organisations.map((r) => [r.name, r.contacts, r.total, r.open, r.resolved, r.csat ? r.csat.toFixed(2) : ""]),
    ),
    section("New customers trend", ["Date", "New customers"], c.trend.map((p) => [p.day, p.new_customers])),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function operationsSections(o: NonNullable<BiReport["operations"]>): CsvSection[] {
  const out: (CsvSection | null)[] = [
    section("Knowledge base summary", ["Metric", "Value"], kvRows([
      ["Total articles", o.kb.total],
      ["Published", o.kb.published],
      ["New in period", o.kb.newInPeriod],
      ["Total views", o.kb.views],
      ["Average views", o.kb.avgViews.toFixed(1)],
    ])),
    section(
      "Top articles",
      ["Title", "Category", "Published", "Views", "Updated"],
      o.kb.topArticles.map((r) => [r.title, r.category, r.published, r.views, r.updatedAt]),
    ),
    section("Articles by category", ["Category", "Articles"], o.kb.categories.map((r) => [r.key, r.n])),
    section("Automation summary", ["Metric", "Value"], kvRows([
      ["Automation rules", o.automation.rules],
      ["Active rules", o.automation.activeRules],
      ["Rule runs", o.automation.runs],
      ["Workflows", o.automation.workflows],
      ["Active workflows", o.automation.activeWorkflows],
      ["Approval requests", o.automation.approvals.total],
      ["Pending approvals", o.automation.approvals.pending],
      ["Approved", o.automation.approvals.approved],
      ["Rejected", o.automation.approvals.denied],
      ["Expired", o.automation.approvals.expired],
      ["Avg approval decision (hours)", o.automation.approvals.avgDecisionHours.toFixed(1)],
    ])),
    section("Top automation rules", ["Rule", "Runs"], o.automation.topRules.map((r) => [r.key, r.n])),
    section("Workflow run outcomes", ["Status", "Runs"], o.automation.workflowRuns.map((r) => [r.key, r.n])),
    section("AI summary", ["Metric", "Value"], kvRows([
      ["AI interactions", o.ai.total],
      ["Succeeded", o.ai.succeeded],
      ["Failed", o.ai.failed],
      ["Avg latency (ms)", Math.round(o.ai.avgLatencyMs)],
      ["Prompt tokens", o.ai.promptTokens],
      ["Completion tokens", o.ai.completionTokens],
    ])),
    section("AI interactions by kind", ["Kind", "Total", "Succeeded"], o.ai.byKind.map((r) => [r.key, r.n, r.succeeded])),
    section("AI interactions by provider", ["Provider", "Total"], o.ai.byProvider.map((r) => [r.key, r.n])),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function billingSections(b: NonNullable<BiReport["billing"]>): CsvSection[] {
  const sub = b.subscription;
  const out: (CsvSection | null)[] = [
    section("Subscription", ["Metric", "Value"], sub
      ? kvRows([
          ["Plan", sub.plan],
          ["Status", sub.status],
          ["Price (NGN)", sub.priceNgn],
          ["Billing cycle", sub.billingCycle],
          ["Cancel at period end", sub.cancelAtPeriodEnd],
          ["Current period end", sub.currentPeriodEnd],
        ])
      : [["Subscription", "None"]]),
    section("Invoices by status", ["Status", "Invoices", "Amount (NGN)"], b.invoices.map((r) => [r.key, r.n, r.amount])),
    section("Payments by status", ["Status", "Payments", "Amount (NGN)"], b.payments.map((r) => [r.key, r.n, r.amount])),
    section("Billing totals", ["Metric", "Value"], kvRows([
      ["Invoices in period", b.invoiceTotal],
      ["Collected (NGN)", b.invoiceCollected],
      ["Outstanding (NGN)", b.invoiceOutstanding],
      ["Payments in period", b.paymentsTotal],
      ["Payments succeeded (NGN)", b.paymentsSucceeded],
      ["Payments failed", b.paymentsFailed],
    ])),
  ];
  return out.filter((x): x is CsvSection => Boolean(x));
}

function buildSections(report: BiReport, module: BiModule): CsvSection[] {
  const sections: CsvSection[] = [];
  const push = (list: CsvSection[]) => sections.push(...list);

  if (module === "overview") {
    // Executive view: ticket summary + agent table + channel table + CSAT.
    if (report.tickets) push(ticketsSections(report.tickets).filter((s) => s.title === "Summary"));
    if (report.agents) push(agentSections(report.agents).filter((s) => s.title === "Agent performance"));
    if (report.channels) push(channelSections(report.channels));
    if (report.csat) push(csatSections(report.csat).filter((s) => s.title === "CSAT summary"));
    if (report.chat) push(chatSections(report.chat).filter((s) => s.title === "Chat summary"));
    if (report.calls) push(callSections(report.calls).filter((s) => s.title === "Call summary"));
    return sections;
  }

  if (!report.meta.available) return sections;
  if (module === "tickets" && report.tickets) push(ticketsSections(report.tickets));
  if (module === "agents" && report.agents) push(agentSections(report.agents));
  if (module === "channels" && report.channels) push(channelSections(report.channels));
  if (module === "chat" && report.chat) push(chatSections(report.chat));
  if (module === "calls" && report.calls) push(callSections(report.calls));
  if (module === "csat" && report.csat) push(csatSections(report.csat));
  if (module === "sla" && report.sla) push(slaSections(report.sla));
  if (module === "customers" && report.customers) push(customerSections(report.customers));
  if (module === "operations" && report.operations) push(operationsSections(report.operations));
  if (module === "billing" && report.billing) push(billingSections(report.billing));
  return sections;
}

export async function GET(request: Request) {
  const guard = await guardPermission("report.view");
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const filters = parseBiFilters(url.searchParams);

  try {
    const report = await getBiReport(guard.actor, filters);
    if (!report.meta.available) {
      return new Response(
        JSON.stringify({
          error: `${report.meta.label} reports are not available for your account.`,
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }

    const sections = buildSections(report, filters.module);
    if (!sections.length) {
      return new Response(
        JSON.stringify({ error: "No data available to export for this report." }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    }

    const moduleLabel =
      BI_MODULES.find((m) => m.key === filters.module)?.label ?? "Report";
    const w = report.meta.window;

    // Header sections identify the report, filters and generation time.
    const metaSection: CsvSection = {
      title: `${moduleLabel} report — DeskNaija`,
      columns: ["Field", "Value"],
      rows: [
        ["Generated at", report.meta.generatedAt],
        ["Period", `${w.from} to ${w.to} (${w.label})`],
        ["Previous comparison period", `${w.prevSinceIso.slice(0, 10)} to ${w.prevUntilIso.slice(0, 10)}`],
        ["Module", moduleLabel],
        ["Filters", describeFilters(filters)],
        ["Generated by", `${guard.actor.name} <${guard.actor.email}>`],
      ],
    };

    const csv = renderCsv([metaSection, ...sections]);
    const safeModule = filters.module.replace(/[^a-z]/gi, "") || "report";
    const filename = `desknaija-${safeModule}-report-${w.from}-to-${w.to}.csv`;

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Report export failed", error);
    return new Response(
      JSON.stringify({ error: "Unable to generate report export" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
}

function describeFilters(filters: ReturnType<typeof parseBiFilters>): string {
  const parts: string[] = [];
  if (filters.agentId) parts.push(`agent=${filters.agentId}`);
  if (filters.departmentId) parts.push(`department=${filters.departmentId}`);
  if (filters.status) parts.push(`status=${filters.status}`);
  if (filters.channel) parts.push(`channel=${filters.channel}`);
  if (filters.priority) parts.push(`priority=${filters.priority}`);
  if (filters.type) parts.push(`type=${filters.type}`);
  if (filters.minRating) parts.push(`minRating=${filters.minRating}`);
  return parts.length ? parts.join("; ") : "None";
}
