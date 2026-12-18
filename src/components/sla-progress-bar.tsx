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
      <div className="w-32 h-2 rounded-full bg-secondary overflow-hidden">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-700",
            compliantPercentage >= 80 ? "bg-success" : compliantPercentage >= 50 ? "bg-warning" : "bg-destructive",
            "bg-opacity-80"
          )}
          style={{ width: `${compliantPercentage}%` }}
        />
      </div>
    </div>
  );
}