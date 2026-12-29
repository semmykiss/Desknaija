"use client";

import { cn } from "@/lib/utils";
import {
  TrendUp,
  TrendDown,
} from "@phosphor-icons/react/ssr";

interface StatCardProps {
  title: string;
  value: string | number;
  delta?: { value: string; positive: boolean };
  subtitle?: string;
  hint?: string;
  icon?: React.ReactNode;
  variant?: "default" | "success" | "warning" | "info" | "violet";
}

/**
 * A single cell inside a joined stats strip. Labels are small uppercase,
 * values are large and tabular, and no coloured icon circles are rendered.
 */
export function StatCard({
  title,
  value,
  delta,
  subtitle,
  hint = "vs prev period",
}: StatCardProps) {
  return (
    <div className="min-w-0 bg-card px-5 py-5 sm:px-6">
      <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        {title}
      </p>
      <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="whitespace-nowrap font-display text-[2.1rem] font-normal leading-none tracking-[-0.02em] text-foreground tabular-nums">
          {value}
        </span>
        {subtitle && (
          <span className="text-xs leading-snug text-muted-foreground">
            {subtitle}
          </span>
        )}
      </div>
      {delta && (
        <div className="mt-2.5 flex items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold",
              delta.positive
                ? "bg-status-resolved-soft text-status-resolved"
                : "bg-status-breached-soft text-status-breached",
            )}
          >
            {delta.positive ? (
              <TrendUp className="h-3 w-3" />
            ) : (
              <TrendDown className="h-3 w-3" />
            )}
            {delta.value}
          </span>
          {hint && (
            <span className="text-[11px] text-muted-foreground">{hint}</span>
          )}
        </div>
      )}
    </div>
  );
}
