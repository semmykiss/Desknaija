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
        "relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-dashed border-border bg-card/65 px-6 py-14 text-center",
        className,
      )}
    >
      {icon && (
        <div className="relative mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-brass/35 bg-background text-primary shadow-xs [&_svg]:h-5 [&_svg]:w-5">
          {icon}
        </div>
      )}
      <h3 className="relative font-display text-xl font-normal leading-snug tracking-[-0.01em]">
        {title}
      </h3>
      {description && (
        <p className="relative max-w-md text-sm leading-relaxed text-muted-foreground">
          {description}
        </p>
      )}
      {action && <div className="relative mt-3">{action}</div>}
    </div>
  );
}
