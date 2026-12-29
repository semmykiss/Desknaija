"use client";

import * as React from "react";
import Link from "next/link";
import {
  CaretRight,
} from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: React.ReactNode;
  subtitle?: string;
  action?: React.ReactNode;
  breadcrumb?: { label: string; href?: string }[];
  icon?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  action,
  breadcrumb,
  icon,
  className,
}: PageHeaderProps) {
  return (
    <section
      className={cn(
        "flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b border-divider pb-5",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 basis-[280px] items-start gap-4">
        {icon && (
          <span className="mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-brass/35 bg-card text-primary shadow-xs [&_svg]:h-[18px] [&_svg]:w-[18px]">
            {icon}
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-1.5">
          {breadcrumb && breadcrumb.length > 0 && (
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-center gap-1 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground"
            >
              {breadcrumb.map((b, i) => (
                <React.Fragment key={`${b.label}-${i}`}>
                  {i > 0 && (
                    <CaretRight
                      className="h-3 w-3 text-muted-foreground/50"
                      aria-hidden="true"
                    />
                  )}
                  {b.href ? (
                    <Link
                      href={b.href}
                      className="rounded-sm transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                    >
                      {b.label}
                    </Link>
                  ) : (
                    <span className="text-foreground/70">{b.label}</span>
                  )}
                </React.Fragment>
              ))}
            </nav>
          )}
          <h1 className="break-words font-display text-[clamp(1.75rem,1.35rem_+_1.1vw,2.25rem)] font-normal leading-[1.1] tracking-[-0.015em] text-foreground">
            {title}
          </h1>
          {subtitle && (
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {action && (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {action}
        </div>
      )}
    </section>
  );
}
