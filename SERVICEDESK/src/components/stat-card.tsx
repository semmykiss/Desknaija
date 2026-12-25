"use client";

import { cn } from "@/lib/utils";
import { TrendingUp, TrendingDown } from "lucide-react";

interface StatCardProps {
  title: string;
  value: string | number;
  delta?: { value: string; positive: boolean };
  subtitle?: string;
  hint?: string;
  icon?: React.ReactNode;
  variant?: "default" | "success" | "warning" | "info" | "violet";
}

const variantIcon: Record<string, string> = {
  default: "bg-primary/10 text-primary ring-primary/15",
  success: "bg-success/10 text-success ring-success/20",
  warning: "bg-warning/10 text-warning ring-warning/20",
  info: "bg-info/10 text-info ring-info/20",
  violet: "bg-chart-5/10 text-chart-5 ring-chart-5/20",
};

const variantGlow: Record<string, string> = {
  default: "from-primary/10",
  success: "from-success/10",
  warning: "from-warning/10",
  info: "from-info/10",
  violet: "from-chart-5/10",
};

export function StatCard({
  title,
  value,
  delta,
  subtitle,
  hint = "vs prev period",
  icon,
  variant = "default",
}: StatCardProps) {
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-border/70 bg-card p-5 shadow-[var(--shadow-sm)] transition-all duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-[var(--shadow-md)]">
      {/* Subtle corner glow */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-gradient-to-br to-transparent opacity-60 blur-2xl transition-opacity group-hover:opacity-100",
          variantGlow[variant]
        )}
      />

      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-medium tracking-wide text-muted-foreground">{title}</p>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-[32px] font-semibold leading-none tracking-[-0.03em] text-foreground tabular-nums">{value}</span>
            {subtitle && <span className="truncate text-xs text-muted-foreground">{subtitle}</span>}
          </div>
        </div>
        {icon && (
          <div className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset", variantIcon[variant])}>
            {icon}
          </div>
        )}
      </div>

      {delta && (
        <div className="relative mt-4 flex items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
              delta.positive ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"
            )}
          >
            {delta.positive ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
            {delta.value}
          </span>
          {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
        </div>
      )}
    </div>
  );
}
