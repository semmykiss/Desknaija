import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { getBiFilterOptions } from "@/lib/services/reports-bi";
import {
  EXECUTIVE_PERIODS,
  getExecutiveReport,
  parseExecutiveParams,
  type ExecKpi,
  type ExecBreakdown,
  type ExecSeries,
  type ExecSection,
} from "@/lib/services/executive-report";
import {
  formatExecGrowth,
  formatExecKpiValue,
} from "@/lib/executive-format";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable } from "@/components/reports/report-ui";
import { cn } from "@/lib/utils";
import {
  ArrowLeft,
  CalendarBlank,
  ChartBar,
  FilePdf,
  FileXls,
  PresentationChart,
  SlidersHorizontal,
  Target,
  TrendDown,
  TrendUp,
  WarningCircle,
  Lightbulb,
  Checks,
} from "@phosphor-icons/react/ssr";

export const dynamic = "force-dynamic";

const inputClass =
  "h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const labelClass =
  "mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground";

function buildQuery(params: {
  period: string;
  date: string;
  departmentId?: string;
  agentId?: string;
}): string {
  const p = new URLSearchParams();
  p.set("period", params.period);
  if (params.date) p.set("date", params.date);
  if (params.departmentId) p.set("department", params.departmentId);
  if (params.agentId) p.set("agent", params.agentId);
  return p.toString();
}

function safeLogoSrc(url: string): string | null {
  const trimmed = (url ?? "").trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/")) return trimmed;
  return null;
}

function isSafeAccent(hex: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : "#315D79";
}

function KpiCards({
  kpis,
  accent,
  compact = false,
}: {
  kpis: ExecKpi[];
  accent: string;
  compact?: boolean;
}) {
  if (!kpis.length) return null;
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-divider md:grid-cols-3 xl:grid-cols-4">
      {kpis.map((k) => {
        const growth = k.growth;
        const favorable =
          growth !== null &&
          k.goodDirection !== "neutral" &&
          ((k.goodDirection === "up" && growth >= 0) ||
            (k.goodDirection === "down" && growth <= 0));
        const tone =
          growth === null || k.goodDirection === "neutral"
            ? "text-muted-foreground"
            : favorable
              ? "text-emerald-700"
              : "text-rose-700";
        return (
          <div key={k.key} className="min-w-0 bg-card px-4 py-4 sm:px-5">
            <p
              className={cn(
                "truncate text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground",
                compact && "text-[9.5px] tracking-[0.1em]",
              )}
              title={k.label}
            >
              {k.label}
            </p>
            <p
              className={cn(
                "mt-2 whitespace-nowrap font-display font-normal leading-none tracking-[-0.02em] tabular-nums",
                compact ? "text-[1.5rem]" : "text-[1.75rem]",
              )}
            >
              {formatExecKpiValue(k.value, k.format)}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
              {growth !== null ? (
                <span className={cn("inline-flex items-center gap-1 font-medium tabular-nums", tone)}>
                  {growth > 0 ? (
                    <TrendUp className="h-3 w-3" />
                  ) : growth < 0 ? (
                    <TrendDown className="h-3 w-3" />
                  ) : null}
                  {formatExecGrowth(growth)} vs previous
                </span>
              ) : null}
              {k.sub ? (
                <span className="truncate text-muted-foreground" title={k.sub}>
                  {k.sub}
                </span>
              ) : null}
            </div>
            <div
              aria-hidden="true"
              className="mt-3 h-[3px] w-8 rounded-full"
              style={{ backgroundColor: accent }}
            />
          </div>
        );
      })}
    </div>
  );
}

function SeriesBars({ series, accent }: { series: ExecSeries; accent: string }) {
  const n = Math.max(1, series.labels.length);
  const max = Math.max(
    1,
    ...series.series.flatMap((s) => s.values),
  );
  const palette = [accent, "#6B8FA8", "#B08D57", "#7FA88B"];
  const step = Math.ceil(n / 10);
  if (!series.labels.length) {
    return <p className="text-sm text-muted-foreground">No activity recorded in this period.</p>;
  }
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.series.map((s, si) => (
          <span key={s.name} className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-sm"
              style={{ backgroundColor: palette[si % palette.length] }}
            />
            {s.name}
          </span>
        ))}
      </div>
      <div className="relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex flex-col justify-between"
        >
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="border-t border-dashed border-border/60" />
          ))}
        </div>
        <div className="relative flex h-44 items-end gap-[3px]">
          {series.labels.map((label, i) => (
            <div
              key={`${label}-${i}`}
              className="group flex h-full flex-1 items-end justify-center gap-[2px]"
              title={`${label}: ${series.series
                .map((s) => `${s.name} ${s.values[i] ?? 0}`)
                .join(", ")}`}
            >
              {series.series.map((s, si) => {
                const v = s.values[i] ?? 0;
                return (
                  <div
                    key={s.name}
                    className="w-full max-w-[11px] rounded-t-[3px] transition-opacity group-hover:opacity-80"
                    style={{
                      height: `${Math.max(v ? 4 : 0, (v / max) * 100)}%`,
                      backgroundColor: palette[si % palette.length],
                    }}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
        <span>{series.labels[0]}</span>
        {n > 2 ? <span>{series.labels[Math.floor(n / 2)]}</span> : null}
        <span>{series.labels[n - 1]}</span>
      </div>
    </div>
  );
}

function BreakdownList({ item, accent }: { item: ExecBreakdown; accent: string }) {
  const total = item.items.reduce((sum, i) => sum + i.value, 0) || 1;
  const max = Math.max(1, ...item.items.map((i) => i.value));
  return (
    <div>
      <p className="text-sm font-medium">{item.title}</p>
      {item.items.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">No records for this period.</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {item.items.slice(0, 8).map((row) => (
            <li key={row.label} className="text-xs">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="truncate text-foreground" title={row.label}>
                  {row.label}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {row.value} ({Math.round((row.value / total) * 100)}%)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.max(2, (row.value / max) * 100)}%`,
                    backgroundColor: accent,
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SectionBlock({
  section,
  accent,
}: {
  section: ExecSection;
  accent: string;
}) {
  if (!section.available) return null;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="max-w-3xl">
          <h2 className="font-display text-[1.5rem] font-normal leading-tight tracking-[-0.015em]">
            {section.title}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{section.summary}</p>
        </div>
      </div>

      {section.kpis.length > 0 ? (
        <KpiCards kpis={section.kpis} accent={accent} compact />
      ) : null}

      {section.insights.length > 0 ? (
        <div className="rounded-xl border border-border bg-card px-5 py-4">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em]" style={{ color: accent }}>
            Key observations
          </p>
          <ul className="mt-2.5 space-y-1.5">
            {section.insights.map((insight) => (
              <li key={insight} className="flex gap-2 text-sm leading-relaxed">
                <span
                  aria-hidden="true"
                  className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: accent }}
                />
                <span>{insight}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {section.series.map((s) => (
        <Card key={s.title}>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{s.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <SeriesBars series={s} accent={accent} />
          </CardContent>
        </Card>
      ))}

      {section.breakdowns.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {section.breakdowns.map((b) => (
            <Card key={b.title}>
              <CardContent className="pt-5">
                <BreakdownList item={b} accent={accent} />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      {section.tables.map((table) => (
        <div key={table.title} className="space-y-2">
          <div>
            <h3 className="text-sm font-semibold">{table.title}</h3>
            {table.description ? (
              <p className="text-xs text-muted-foreground">{table.description}</p>
            ) : null}
          </div>
          <DataTable
            columns={table.columns.map((label, idx) => ({
              label,
              align: table.numericColumns?.includes(idx) ? "right" : "left",
            }))}
            rows={table.rows.map((row) =>
              row.map((cell) =>
                cell === null || cell === undefined
                  ? "—"
                  : typeof cell === "number"
                    ? new Intl.NumberFormat("en-NG", {
                        maximumFractionDigits: Number.isInteger(cell) ? 0 : 1,
                      }).format(cell)
                    : String(cell),
              ),
            )}
            emptyText="No records for this period."
          />
        </div>
      ))}
    </section>
  );
}

export default async function ExecutiveReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requirePermission("report.executive");
  const sp = await searchParams;
  const params = parseExecutiveParams(sp);

  const [report, options] = await Promise.all([
    getExecutiveReport(actor, params),
    getBiFilterOptions(actor),
  ]);

  const accent = isSafeAccent(report.brand.accentColor);
  const logo = safeLogoSrc(report.brand.logoUrl);
  const query = buildQuery(params);
  const exportBase = `/api/reports/executive/export?${query}`;

  const exportLinks = [
    {
      href: `${exportBase}&format=pdf`,
      label: "PDF",
      icon: FilePdf,
      hint: "Board-ready document",
    },
    {
      href: `${exportBase}&format=xlsx`,
      label: "Excel",
      icon: FileXls,
      hint: "Formatted workbook",
    },
    {
      href: `${exportBase}&format=pptx`,
      label: "PowerPoint",
      icon: PresentationChart,
      hint: "Presentation deck",
    },
  ];

  return (
    <div className="space-y-6">
      {hasPermission(actor, "report.view") ? (
        <Link
          href="/dashboard/reports"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Reports
        </Link>
      ) : null}

      <PageHeader
        title="Executive Report"
        subtitle="One board-ready, company-branded view of every module for the selected period — export to PDF, Excel or PowerPoint."
        icon={<ChartBar className="h-5 w-5" />}
        action={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {exportLinks.map((link) => (
              <Link
                key={link.label}
                href={link.href}
                prefetch={false}
                title={link.hint}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
              >
                <link.icon className="h-4 w-4" style={{ color: accent }} />
                {link.label}
              </Link>
            ))}
          </div>
        }
      />

      {/* --------------------------------------------------------- filters */}
      <Card className="print:hidden">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-brass/35 bg-background text-brass-text">
              <SlidersHorizontal className="h-4 w-4" />
            </span>
            <div>
              <CardTitle className="text-base leading-tight">Reporting period</CardTitle>
              <p className="text-xs text-muted-foreground">
                Pick a frequency and any reference date inside the period. Comparisons use the
                previous period automatically.
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {EXECUTIVE_PERIODS.map((p) => {
              const active = p.value === params.period;
              return (
                <Link
                  key={p.value}
                  href={`/dashboard/reports/executive?${buildQuery({ ...params, period: p.value })}`}
                  title={p.description}
                  className={cn(
                    "inline-flex items-center rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-brass/50 hover:text-foreground",
                  )}
                >
                  {p.label}
                </Link>
              );
            })}
          </div>
          <form
            method="GET"
            action="/dashboard/reports/executive"
            className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-5"
          >
            <div>
              <label htmlFor="exec-period" className={labelClass}>
                Frequency
              </label>
              <select
                id="exec-period"
                name="period"
                defaultValue={params.period}
                className={inputClass}
              >
                {EXECUTIVE_PERIODS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="exec-date" className={labelClass}>
                Reference date
              </label>
              <input
                id="exec-date"
                type="date"
                name="date"
                defaultValue={params.date}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="exec-department" className={labelClass}>
                Department
              </label>
              <select
                id="exec-department"
                name="department"
                defaultValue={params.departmentId ?? ""}
                className={inputClass}
              >
                <option value="">All departments</option>
                {options.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="exec-agent" className={labelClass}>
                Agent
              </label>
              <select
                id="exec-agent"
                name="agent"
                defaultValue={params.agentId ?? ""}
                className={inputClass}
              >
                <option value="">All agents</option>
                {options.agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Apply
              </button>
              <Link
                href={`/dashboard/reports/executive?period=${params.period}`}
                className="inline-flex h-9 items-center rounded-md border border-border bg-card px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                Reset
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* ------------------------------------------------------ cover banner */}
      <section
        className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
        style={{ borderTopColor: accent, borderTopWidth: 4 }}
      >
        <div
          className="relative px-6 py-7 text-white sm:px-8 sm:py-9"
          style={{
            background: `linear-gradient(120deg, ${accent} 0%, ${accent} 55%, #202B36 100%)`,
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="min-w-0">
              <div className="flex items-center gap-3">
                {logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={logo}
                    alt={`${report.brand.brandName} logo`}
                    className="h-11 max-w-[150px] rounded-md bg-white/95 object-contain px-2 py-1"
                  />
                ) : null}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold tracking-wide">
                    {report.brand.brandName}
                  </p>
                  {report.brand.tagline ? (
                    <p className="truncate text-xs text-white/70">{report.brand.tagline}</p>
                  ) : null}
                </div>
              </div>
              <p className="mt-7 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/65">
                Executive Report
              </p>
              <h2 className="mt-1 font-display text-[2.1rem] font-normal leading-tight tracking-[-0.02em] sm:text-[2.6rem]">
                {report.meta.periodLabel}
              </h2>
              <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-white/85">
                <CalendarBlank className="h-4 w-4" />
                {report.meta.label}
              </p>
            </div>
            <div className="grid gap-1.5 text-xs text-white/80 sm:text-right">
              <p>
                <span className="text-white/55">Period</span>{" "}
                {report.meta.from} → {report.meta.to}
              </p>
              <p>
                <span className="text-white/55">Compared with</span>{" "}
                {report.meta.previousLabel}
              </p>
              <p>
                <span className="text-white/55">Scope</span>{" "}
                {report.meta.filters.departmentName ?? "All departments"} ·{" "}
                {report.meta.filters.agentName ?? "All agents"}
              </p>
              <p>
                <span className="text-white/55">Prepared by</span>{" "}
                {report.meta.generatedBy.name}
              </p>
              <p>
                <span className="text-white/55">Generated</span>{" "}
                {new Date(report.meta.generatedAt).toLocaleString("en-NG")}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* --------------------------------------------------- executive summary */}
      <section className="space-y-4">
        <div className="flex items-start gap-3">
          <span
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
            style={{ borderColor: `${accent}55`, color: accent }}
          >
            <Target className="h-4 w-4" />
          </span>
          <div>
            <p
              className="text-[10.5px] font-semibold uppercase tracking-[0.14em]"
              style={{ color: accent }}
            >
              {report.headline.eyebrow}
            </p>
            <p className="mt-1 max-w-4xl text-sm leading-relaxed text-muted-foreground">
              {report.headline.summary}
            </p>
          </div>
        </div>

        <KpiCards kpis={report.kpis} accent={accent} />

        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <TrendUp className="h-4 w-4 text-emerald-700" />
                Highlights
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2.5">
                {report.headline.highlights.map((item) => (
                  <li key={item} className="flex gap-2 text-sm leading-relaxed">
                    <Checks className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <WarningCircle className="h-4 w-4 text-rose-700" />
                Risks &amp; watch items
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2.5">
                {report.headline.concerns.map((item) => (
                  <li key={item} className="flex gap-2 text-sm leading-relaxed">
                    <WarningCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Lightbulb className="h-4 w-4" style={{ color: accent }} />
                Recommended actions
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2.5">
                {report.headline.recommendations.map((item) => (
                  <li key={item} className="flex gap-2 text-sm leading-relaxed">
                    <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" style={{ color: accent }} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* --------------------------------------------------------- sections */}
      <div className="space-y-10 border-t border-border pt-6">
        {report.sections.map((section) => (
          <SectionBlock key={section.key} section={section} accent={accent} />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs text-muted-foreground">
        <p>
          {report.brand.footer} · {report.brand.brandName}
          {report.brand.supportEmail ? ` · ${report.brand.supportEmail}` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {exportLinks.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              prefetch={false}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 font-medium text-foreground transition-colors hover:bg-accent"
            >
              <link.icon className="h-3.5 w-3.5" style={{ color: accent }} />
              Download {link.label}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
