"use client";

import { cn } from "@/lib/utils";

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-dashed border-border bg-muted/40 px-6 py-12 text-center",
        className,
      )}
    >
      {icon && (
        <div className="relative mb-2 flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-card text-primary">
          {icon}
        </div>
      )}
      <h3 className="relative text-base font-semibold tracking-tight">
        {title}
      </h3>
      {description && (
        <p className="relative max-w-sm text-sm leading-relaxed text-muted-foreground">
          {description}
        </p>
      )}
      {action && <div className="relative mt-3">{action}</div>}
    </div>
  );
}
