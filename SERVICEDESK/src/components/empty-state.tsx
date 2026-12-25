"use client";

import { cn } from "@/lib/utils";

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ title, description, icon, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-dashed border-border bg-muted/30 px-6 py-12 text-center",
        className
      )}
    >
      <span aria-hidden="true" className="bg-dots pointer-events-none absolute inset-0 opacity-[0.35]" />
      {icon && (
        <div className="relative mb-2 flex h-14 w-14 items-center justify-center rounded-2xl border border-border/70 bg-card text-primary shadow-[var(--shadow-sm)]">
          {icon}
        </div>
      )}
      <h3 className="relative text-base font-semibold tracking-tight">{title}</h3>
      {description && <p className="relative max-w-sm text-sm leading-relaxed text-muted-foreground">{description}</p>}
      {action && <div className="relative mt-3">{action}</div>}
    </div>
  );
}
