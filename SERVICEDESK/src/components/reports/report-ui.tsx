import { type ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** Shared palette for report charts and breakdown bars. */
export const CHART_COLORS = [
  "bg-primary",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
  "bg-muted-foreground/50",
];

const nf = new Intl.NumberFormat("en-NG");
export const fmtInt = (v: number) => nf.format(Math.round(v || 0));
export const pctOf = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : 0;
export const fmtNum = (v: number, digits = 1) =>
  Number.isFinite(v) ? (Math.round(v * 10 ** digits) / 10 ** digits).toFixed(digits) : "-";

export function formatSeconds(total: number): string {
  const s = Math.max(0, Math.round(total || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatNaira(value: number): string {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  }).format(Math.round(value || 0));
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export type KpiItem = {
  label: string;
  value: string | number;
  sub?: string;
  icon?: ReactNode;
};

export function KpiGrid({ items }: { items: KpiItem[] }) {
  if (!items.length) return null;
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

export function SectionHeading({
  icon,
  title,
  description,
  aside,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        {icon ? (
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-brass/35 bg-background text-brass-text">
            {icon}
          </span>
        ) : null}
        <div>
          <h2 className="font-display text-[1.25rem] font-normal leading-tight tracking-[-0.01em]">
            {title}
          </h2>
          {description ? (
            <p className="text-xs text-muted-foreground">{description}</p>
          ) : null}
        </div>
      </div>
      {aside}
    </div>
  );
}

export type TrendPoint = { day: string; label?: string } & Record<string, number | string>;

export function TrendChart({
  points,
  series,
  height = "h-48",
}: {
  points: TrendPoint[];
  series: { key: string; label: string; className: string }[];
  height?: string;
}) {
  if (!points.length) {
    return <EmptyNote text="No activity in this period." />;
  }
  const max = Math.max(
    1,
    ...points.flatMap((p) => series.map((s) => Number(p[s.key] ?? 0))),
  );
  return (
    <div>
      <div className="relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex flex-col justify-between pb-0"
        >
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="border-t border-dashed border-border/60" />
          ))}
        </div>
        <div className={cn("relative flex items-end gap-[3px]", height)}>
          {points.map((p) => (
            <div
              key={p.day}
              className="group relative flex h-full flex-1 items-end justify-center gap-[2px]"
              title={`${p.label ?? p.day}: ${series
                .map((s) => `${s.label} ${Number(p[s.key] ?? 0)}`)
                .join(", ")}`}
            >
              {series.map((s) => {
                const v = Number(p[s.key] ?? 0);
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
        <span>{points[0]?.label ?? points[0]?.day}</span>
        <span>{points[Math.floor(points.length / 2)]?.label ?? points[Math.floor(points.length / 2)]?.day}</span>
        <span>{points[points.length - 1]?.label ?? points[points.length - 1]?.day}</span>
      </div>
    </div>
  );
}

export function ScoreDistribution({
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
            <span className="w-6 text-right tabular-nums text-muted-foreground">{n}</span>
          </div>
        );
      })}
    </div>
  );
}

export function BreakdownCard({
  title,
  description,
  rows,
  labels,
  colors = CHART_COLORS,
  total,
  emptyText,
}: {
  title: string;
  description?: string;
  rows: { key: string; n: number; sub?: string }[];
  labels?: Record<string, string>;
  colors?: string[];
  total: number;
  emptyText: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length === 0 && <EmptyNote text={emptyText} />}
        {rows.map((r, i) => {
          const pct = total ? Math.round((r.n / total) * 100) : 0;
          return (
            <div key={r.key}>
              <div className="mb-1 flex justify-between gap-2 text-sm">
                <span className="truncate">{labels?.[r.key] ?? r.key}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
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

export function MiniBar({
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
          style={{ width: `${Math.min(100, max ? (value / max) * 100 : 0)}%` }}
        />
      </div>
    </div>
  );
}

/** Horizontal 100% stacked bar used for status / priority / channel mixes. */
export function StackedBar({
  rows,
  labels,
  colors = CHART_COLORS,
}: {
  rows: { key: string; n: number }[];
  labels?: Record<string, string>;
  colors?: string[];
}) {
  const total = rows.reduce((a, r) => a + r.n, 0);
  if (!rows.length || !total) return <EmptyNote text="No data in this period." />;
  return (
    <div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
        {rows.map((r, i) => (
          <div
            key={r.key}
            className={cn("h-full", colors[i % colors.length])}
            style={{ width: `${(r.n / total) * 100}%` }}
            title={`${labels?.[r.key] ?? r.key}: ${r.n}`}
          />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
        {rows.map((r, i) => (
          <span key={r.key} className="flex items-center gap-1.5">
            <span className={cn("h-2 w-2 rounded-sm", colors[i % colors.length])} />
            {labels?.[r.key] ?? r.key}
            <span className="tabular-nums text-foreground">{r.n}</span>
            <span className="tabular-nums">({pctOf(r.n, total)}%)</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function MixRow({
  icon,
  label,
  value,
  hint,
}: {
  icon?: ReactNode;
  label: string;
  value: string | number;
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
          <span className="block text-[11px] text-muted-foreground">{hint}</span>
        ) : null}
      </span>
    </div>
  );
}

export function EmptyNote({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}

/** Weekday × hour heatmap for busiest-times staffing reports. */
export function Heatmap({
  cells,
  max,
  unit = "tickets",
}: {
  cells: { dow: number; hour: number; n: number }[];
  max: number;
  unit?: string;
}) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const grid = new Map<string, number>();
  for (const c of cells) grid.set(`${c.dow}-${c.hour}`, c.n);
  // Reorder to Monday-first working week.
  const ordered = [1, 2, 3, 4, 5, 6, 0];
  const peak = Math.max(1, max);
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]">
        <div className="mb-1 flex gap-[3px] pl-10 text-[9px] text-muted-foreground">
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="w-[14px] text-center tabular-nums">
              {h % 3 === 0 ? h : ""}
            </span>
          ))}
        </div>
        <div className="space-y-[3px]">
          {ordered.map((dow) => (
            <div key={dow} className="flex items-center gap-[3px]">
              <span className="w-10 text-[11px] text-muted-foreground">
                {days[dow]}
              </span>
              {Array.from({ length: 24 }, (_, hour) => {
                const n = grid.get(`${dow}-${hour}`) ?? 0;
                const intensity = n ? 0.15 + (n / peak) * 0.85 : 0;
                return (
                  <span
                    key={hour}
                    className={cn(
                      "h-[14px] w-[14px] rounded-[2px]",
                      n ? "bg-primary" : "bg-muted",
                    )}
                    style={n ? { opacity: intensity } : undefined}
                    title={`${days[dow]} ${String(hour).padStart(2, "0")}:00 — ${n} ${unit}`}
                  />
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-1.5 pl-10 text-[10px] text-muted-foreground">
          <span>Low</span>
          {[0.15, 0.35, 0.55, 0.75, 1].map((o) => (
            <span
              key={o}
              className="h-[10px] w-[14px] rounded-[2px] bg-primary"
              style={{ opacity: o }}
            />
          ))}
          <span>High</span>
        </div>
      </div>
    </div>
  );
}

/** Hairline editorial table shared by every report section. */
export function DataTable({
  columns,
  rows,
  emptyText = "No data in this period.",
}: {
  columns: { label: string; align?: "left" | "right" | "center"; className?: string }[];
  rows: ReactNode[][];
  emptyText?: string;
}) {
  if (!rows.length) {
    return (
      <div className="rounded-xl border border-border bg-card px-5 py-10 text-center">
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/60 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              {columns.map((c) => (
                <th
                  key={c.label}
                  className={cn(
                    "whitespace-nowrap px-4 py-3 font-medium first:pl-5 last:pr-5",
                    c.align === "right" && "text-right",
                    c.align === "center" && "text-center",
                    c.className,
                  )}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-divider">
            {rows.map((row, i) => (
              <tr key={i} className="hover:bg-muted/40">
                {row.map((cell, j) => (
                  <td
                    key={j}
                    className={cn(
                      "px-4 py-3 align-middle first:pl-5 last:pr-5",
                      columns[j]?.align === "right" && "text-right tabular-nums",
                      columns[j]?.align === "center" && "text-center",
                    )}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Small labelled horizontal progress meter (e.g. SLA attainment). */
export function MeterRow({
  label,
  value,
  max,
  hint,
  tone = "ok",
}: {
  label: string;
  value: number;
  max: number;
  hint?: string;
  tone?: "ok" | "warn";
}) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between gap-2 text-sm">
        <span className="truncate">{label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{hint ?? `${value}/${max}`}</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full",
            tone === "ok" ? "bg-primary" : "bg-status-breached",
          )}
          style={{ width: `${Math.min(100, pct)}%` }}
        />
      </div>
    </div>
  );
}
