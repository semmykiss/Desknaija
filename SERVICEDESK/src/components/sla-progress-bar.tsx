"use client";

import { cn } from "@/lib/utils";

interface SlaProgressBarProps {
  compliance: number;
}

export function SlaProgressBar({ compliance }: SlaProgressBarProps) {
  const compliantPercentage = Math.min(Math.max(compliance, 0), 100);
  const breached = compliantPercentage < 50;

  return (
    <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground">
      <span>{compliantPercentage}% compliant</span>
      <div className="h-2 w-32 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-700",
            breached ? "bg-status-breached" : "bg-primary",
          )}
          style={{ width: `${compliantPercentage}%` }}
        />
      </div>
    </div>
  );
}
