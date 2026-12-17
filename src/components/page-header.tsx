"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: React.ReactNode;
  subtitle?: string;
  action?: React.ReactNode;
  breadcrumb?: { label: string; href?: string }[];
}

export function PageHeader({ title, subtitle, action, breadcrumb }: PageHeaderProps) {
  return (
    <section className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
      <div className="flex flex-col gap-1">
        {breadcrumb && breadcrumb.length > 0 && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {breadcrumb.map((b, i) => (
              <React.Fragment key={b.label}>
                {i > 0 && <span className="text-muted-foreground">/</span>}
                {b.href ? (
                  <a href={b.href} className="text-primary hover:text-primary/80 transition-colors">
                    {b.label}
                  </a>
                ) : (
                  <span>{b.label}</span>
                )}
              </React.Fragment>
            ))}
          </div>
        )}
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {action && (
        <div className="ml-auto flex items-center gap-2 sm:ml-0">{action}</div>
      )}
    </section>
  );
}
