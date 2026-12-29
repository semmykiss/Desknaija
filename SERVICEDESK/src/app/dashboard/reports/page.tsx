import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import {
  BI_MODULES,
  BI_RANGES,
  REPORT_CATALOG,
  getBiFilterOptions,
  getBiReport,
  parseBiFilters,
  type BiFilters,
} from "@/lib/services/reports-bi";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ReportSections } from "@/components/reports/report-sections";
import { CHANNEL_LABELS, PRIORITY_LABELS, cn } from "@/lib/utils";
import {
  ArrowRight,
  ChartBar,
  CalendarBlank,
  DownloadSimple,
  Lock,
  ArrowUUpLeft,
  SlidersHorizontal,
} from "@phosphor-icons/react/ssr";

export const dynamic = "force-dynamic";

const inputClass =
  "h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const labelClass =
  "mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground";

function buildQuery(
  filters: BiFilters,
  overrides: { module?: string; range?: string } = {},
): string {
  const p = new URLSearchParams();
  const module = overrides.module ?? filters.module;
  if (module) p.set("module", module);
  const range = overrides.range ?? filters.range;
  if (range) p.set("range", range);
  if (filters.range === "custom" || range === "custom") {
    if (filters.from) p.set("from", filters.from);
    if (filters.to) p.set("to", filters.to);
  }
  if (filters.agentId) p.set("agent", filters.agentId);
  if (filters.departmentId) p.set("department", filters.departmentId);
  if (filters.status) p.set("status", filters.status);
  if (filters.channel) p.set("channel", filters.channel);
  if (filters.priority) p.set("priority", filters.priority);
  if (filters.type) p.set("type", filters.type);
  if (filters.minRating) p.set("minRating", String(filters.minRating));
  return p.toString();
}

function activeFilterCount(filters: BiFilters): number {
  return [
    filters.agentId,
    filters.departmentId,
    filters.status,
    filters.channel,
    filters.priority,
    filters.type,
    filters.minRating,
  ].filter(Boolean).length;
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requirePermission("report.view");
  const sp = await searchParams;
  const filters = parseBiFilters(sp);

  const [report, options] = await Promise.all([
    getBiReport(actor, filters),
    getBiFilterOptions(actor),
  ]);

  const w = report.meta.window;
  const moduleMeta =
    BI_MODULES.find((m) => m.key === filters.module) ?? BI_MODULES[0];
  const availableModules = BI_MODULES.filter(
    (m) => report.availability[m.key],
  );
  const unavailableCount = BI_MODULES.length - availableModules.length;
  const exportHref = `/api/reports/export?${buildQuery(filters)}`;
  const customActive = activeFilterCount(filters);
  const moduleCatalog = REPORT_CATALOG.filter(
    (r) => r.module === filters.module,
  );
  const catalogByModule = BI_MODULES.map((m) => ({
    module: m,
    reports: REPORT_CATALOG.filter((r) => r.module === m.key),
  })).filter((g) => g.reports.length > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        subtitle="Business intelligence across tickets, agents, channels, live chat, calls, CSAT, SLA, customers, operations and billing."
        icon={<ChartBar className="h-5 w-5" />}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
              <CalendarBlank className="h-3.5 w-3.5 text-brass-text" />
              {w.label}
            </span>
            <Link
              href={exportHref}
              prefetch={false}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <DownloadSimple className="h-3.5 w-3.5" />
              Export CSV
            </Link>
          </div>
        }
      />

      {/* ------------------------------------------------- executive report */}
      {hasPermission(actor, "report.executive") ? (
      <Link
        href="/dashboard/reports/executive"
        className="group flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-2xl border border-border bg-card px-5 py-5 shadow-sm transition-colors hover:border-brass/60 sm:px-6"
      >
        <div className="flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <ChartBar className="h-5 w-5" />
          </span>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-brass-text">
              Board-ready · Company branded
            </p>
            <p className="mt-0.5 font-display text-[1.35rem] font-normal leading-tight tracking-[-0.01em]">
              Executive Report
            </p>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Activity across every module in one report — Daily, Weekly, Monthly or Quarterly,
              exported to PDF, formatted Excel or a PowerPoint deck.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground transition-colors group-hover:bg-primary/90">
          Open Executive Report <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </Link>
      ) : null}

      {/* --------------------------------------------------------- filters */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-brass/35 bg-background text-brass-text">
                <SlidersHorizontal className="h-4 w-4" />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <CardTitle className="text-base leading-tight">Report filters</CardTitle>
                  {customActive > 0 && (
                    <span className="rounded-full border border-brass/40 bg-brass/10 px-2 py-0.5 text-[11px] font-medium text-brass-text">
                      {customActive} active
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Applied to every module and the CSV export.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href={`/dashboard/reports?module=${filters.module}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ArrowUUpLeft className="h-3.5 w-3.5" /> Reset
              </Link>
              <button
                type="submit"
                form="bi-filters"
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" /> Apply filters
              </button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form
            id="bi-filters"
            method="GET"
            action="/dashboard/reports"
            className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-5"
          >
            <input type="hidden" name="module" value={filters.module} />

            <div>
              <label htmlFor="bi-range" className={labelClass}>Period</label>
              <select
                id="bi-range"
                name="range"
                defaultValue={filters.range}
                className={inputClass}
              >
                {BI_RANGES.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bi-from" className={labelClass}>From</label>
              <input
                id="bi-from"
                type="date"
                name="from"
                defaultValue={filters.range === "custom" ? filters.from ?? w.from : ""}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="bi-to" className={labelClass}>To</label>
              <input
                id="bi-to"
                type="date"
                name="to"
                defaultValue={filters.range === "custom" ? filters.to ?? w.to : ""}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="bi-agent" className={labelClass}>Agent</label>
              <select id="bi-agent" name="agent" defaultValue={filters.agentId ?? ""} className={inputClass}>
                <option value="">All agents</option>
                {options.agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bi-department" className={labelClass}>Department</label>
              <select id="bi-department" name="department" defaultValue={filters.departmentId ?? ""} className={inputClass}>
                <option value="">All departments</option>
                {options.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bi-status" className={labelClass}>Status</label>
              <select id="bi-status" name="status" defaultValue={filters.status ?? ""} className={inputClass}>
                <option value="">Any status</option>
                {options.statuses.map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bi-channel" className={labelClass}>Channel</label>
              <select id="bi-channel" name="channel" defaultValue={filters.channel ?? ""} className={inputClass}>
                <option value="">Any channel</option>
                {options.channels.map((c) => (
                  <option key={c} value={c}>{CHANNEL_LABELS[c] ?? c}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bi-priority" className={labelClass}>Priority</label>
              <select id="bi-priority" name="priority" defaultValue={filters.priority ?? ""} className={inputClass}>
                <option value="">Any priority</option>
                {options.priorities.map((p) => (
                  <option key={p} value={p}>{PRIORITY_LABELS[p] ?? p}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bi-type" className={labelClass}>Ticket type</label>
              <select id="bi-type" name="type" defaultValue={filters.type ?? ""} className={inputClass}>
                <option value="">Any type</option>
                {options.types.map((t) => (
                  <option key={t.key} value={t.key}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bi-rating" className={labelClass}>Min CSAT rating</label>
              <select id="bi-rating" name="minRating" defaultValue={filters.minRating ? String(filters.minRating) : ""} className={inputClass}>
                <option value="">Any rating</option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>{n}★ and above</option>
                ))}
              </select>
            </div>
          </form>
          <p className="mt-4 border-t border-divider pt-3 text-[11px] leading-relaxed text-muted-foreground">
            From and To only apply when Period is set to “Custom range”. Agent and department apply
            to ticket, chat, call and agent reports; min rating applies to CSAT. Historical
            activity in agents, channels, tickets and CSAT is based on tickets created in the
            period; chat and calls use their own created dates.
          </p>
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------- tabs */}
      <nav aria-label="Report modules" className="-mx-1 overflow-x-auto pb-1">
        <div className="flex min-w-max items-center gap-1 px-1">
          {BI_MODULES.map((m) => {
            const available = report.availability[m.key];
            const active = m.key === filters.module;
            return (
              <Link
                key={m.key}
                href={`/dashboard/reports?${buildQuery(filters, { module: m.key })}`}
                aria-current={active ? "page" : undefined}
                title={available ? m.description : "Not available for your account"}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : available
                      ? "border-border bg-card text-muted-foreground hover:border-brass/50 hover:text-foreground"
                      : "border-dashed border-border bg-transparent text-muted-foreground/60 hover:text-muted-foreground",
                )}
              >
                {!available && <Lock className="h-3 w-3" />}
                {m.label}
              </Link>
            );
          })}
        </div>
      </nav>

      {/* ------------------------------------------------ active report meta */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-brass-text">
            {moduleMeta.label} report
          </p>
          <h2 className="mt-1 font-display text-[1.6rem] font-normal leading-tight tracking-[-0.015em]">
            {moduleMeta.description}
          </h2>
          {moduleCatalog.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {moduleCatalog.map((r) => (
                <span
                  key={r.id}
                  title={r.description}
                  className="inline-flex items-center rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] text-muted-foreground"
                >
                  {r.title}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-right text-xs text-muted-foreground sm:grid-cols-3">
          <div>
            <p className="text-[10px] uppercase tracking-[0.12em]">Comparison</p>
            <p className="mt-0.5 font-medium text-foreground">Previous {w.days} days</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.12em]">Modules available</p>
            <p className="mt-0.5 font-medium text-foreground">
              {availableModules.length} of {BI_MODULES.length}
              {unavailableCount > 0 ? ` (${unavailableCount} locked)` : ""}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.12em]">Data</p>
            <p className="mt-0.5 font-medium text-foreground">Live</p>
          </div>
        </div>
      </div>

      {!report.meta.available ? (
        <div className="rounded-xl border border-border bg-card px-5 py-12 text-center">
          <Lock className="mx-auto mb-3 h-5 w-5 text-brass-text" />
          <p className="font-display text-xl">{moduleMeta.label} reports are not available</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            This module is either disabled for your workspace or your role does not include
            permission to view it. The rest of your reports remain available.
          </p>
        </div>
      ) : (
        <ReportSections report={report} module={filters.module} />
      )}

      {/* --------------------------------------------------- report library */}
      <section className="space-y-4 border-t border-border pt-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-brass-text">
              Report library
            </p>
            <h2 className="mt-1 font-display text-[1.4rem] font-normal leading-tight tracking-[-0.01em]">
              Pre-built reports across every module
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Pick a report to open its module, then narrow it with the filters above. Every
              module supports CSV export.
            </p>
          </div>
          <span className="text-xs text-muted-foreground">
            {REPORT_CATALOG.length} reports · {BI_MODULES.length} modules
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {catalogByModule.map(({ module, reports }) => {
            const available = report.availability[module.key];
            const active = module.key === filters.module;
            return (
              <Card
                key={module.key}
                className={cn(
                  "transition-colors",
                  active && "border-brass/60 ring-1 ring-brass/30",
                  !available && "opacity-70",
                )}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base">{module.label}</CardTitle>
                    <Link
                      href={`/dashboard/reports?${buildQuery(filters, { module: module.key })}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      Open <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                  <CardDescription>{module.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    {reports.map((r) => (
                      <li key={r.id} className="flex gap-2 text-sm">
                        <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-brass" />
                        <span>
                          <span className="font-medium">{r.title}</span>
                          <span className="block text-xs leading-relaxed text-muted-foreground">
                            {r.description}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  {!available && (
                    <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Lock className="h-3 w-3" /> Requires module access for your role
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <p className="text-xs text-muted-foreground">
        Generated {new Date(report.meta.generatedAt).toLocaleString("en-NG")} for{" "}
        {actor.name} · Period {w.from} to {w.to} · Compared with{" "}
        {w.prevSinceIso.slice(0, 10)} to {w.prevUntilIso.slice(0, 10)}.
      </p>
    </div>
  );
}
