"use client";

import { cn } from "@/lib/utils";

interface SlaProgressBarProps {
  compliance: number;
}

export function SlaProgressBar({ compliance }: SlaProgressBarProps) {
  const compliantPercentage = Math.min(Math.max(compliance, 0), 100);

  return (
    <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground">
      <span>{compliantPercentage}% compliant</span>
      <div className="h-2 w-32 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-700",
            compliantPercentage >= 80 ? "bg-success/80" : compliantPercentage >= 50 ? "bg-warning/80" : "bg-destructive/80"
          )}
          style={{ width: `${compliantPercentage}%` }}
        />
      </div>
    </div>
  );
}
