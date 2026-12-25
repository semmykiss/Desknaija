import * as React from "react";
import { cn } from "@/lib/utils";

function Shimmer({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      aria-hidden="true"
      style={style}
      className={cn("animate-pulse rounded-md bg-muted", className)}
    />
  );
}

function Root({
  children,
  label = "Loading page",
  className,
}: {
  children: React.ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className={cn("space-y-6", className)}
    >
      {children}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

function DashboardHeaderSkeleton({ action = true }: { action?: boolean }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-start gap-3">
        <Shimmer className="h-10 w-10 shrink-0 rounded-xl" />
        <div className="space-y-2">
          <Shimmer className="h-6 w-40" />
          <Shimmer className="h-3.5 w-64 max-w-[60vw]" />
        </div>
      </div>
      {action && <Shimmer className="h-10 w-28 shrink-0 rounded-md" />}
    </div>
  );
}

/** Tickets list: queue sidebar + filter bar + ticket rows. */
export function TicketsPageSkeleton() {
  return (
    <Root label="Loading tickets" className="space-y-5">
      <DashboardHeaderSkeleton />
      <div className="grid gap-5 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="hidden rounded-xl border border-border bg-card p-3.5 xl:block">
          <div className="space-y-2">
            <Shimmer className="h-3 w-16" />
            {[0, 1, 2, 3].map((i) => (
              <Shimmer key={i} className="h-8 w-full rounded-lg" />
            ))}
          </div>
          <div className="mt-4 space-y-2 border-t border-border/70 pt-4">
            <Shimmer className="h-3 w-14" />
            {[0, 1, 2, 3, 4].map((i) => (
              <Shimmer key={i} className="h-8 w-full rounded-lg" />
            ))}
          </div>
        </div>
        <div className="min-w-0 space-y-4">
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap gap-2">
              <Shimmer className="h-9 min-w-[12rem] flex-1" />
              {[0, 1, 2, 3].map((i) => (
                <Shimmer key={i} className="h-9 w-28" />
              ))}
            </div>
          </div>
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex items-center gap-4 border-b border-border bg-muted/40 px-4 py-3">
              {[0, 1, 2, 3, 4].map((i) => (
                <Shimmer key={i} className="h-3 flex-1" />
              ))}
            </div>
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <div
                key={i}
                className="flex items-center gap-4 border-b border-border/60 px-4 py-3.5 last:border-b-0"
              >
                <Shimmer className="h-4 w-20 shrink-0" />
                <Shimmer className="h-4 flex-1" />
                <Shimmer className="hidden h-5 w-20 shrink-0 rounded sm:block" />
                <Shimmer className="hidden h-5 w-20 shrink-0 rounded md:block" />
                <Shimmer className="h-4 w-14 shrink-0" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </Root>
  );
}

/** Customers directory: header, search/filter bar and card grid. */
export function CustomersPageSkeleton() {
  return (
    <Root label="Loading customers">
      <DashboardHeaderSkeleton />
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center">
        <Shimmer className="h-10 flex-1" />
        <Shimmer className="h-10 w-32" />
        <div className="flex gap-1.5">
          {[0, 1, 2].map((i) => (
            <Shimmer key={i} className="h-9 w-9 rounded-md" />
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="space-y-4 rounded-xl border border-border bg-card p-5"
          >
            <div className="flex items-center gap-3">
              <Shimmer className="h-11 w-11 shrink-0 rounded-xl" />
              <div className="flex-1 space-y-2">
                <Shimmer className="h-4 w-32" />
                <Shimmer className="h-3 w-40 max-w-full" />
              </div>
            </div>
            <div className="space-y-2">
              <Shimmer className="h-3 w-28" />
              <Shimmer className="h-3 w-36" />
            </div>
            <div className="flex gap-1.5">
              <Shimmer className="h-5 w-20 rounded" />
              <Shimmer className="h-5 w-16 rounded" />
            </div>
          </div>
        ))}
      </div>
    </Root>
  );
}

/** Live chat inbox: conversation list + open conversation panel. */
export function ChatPageSkeleton() {
  return (
    <Root label="Loading live chat">
      <DashboardHeaderSkeleton />
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <Shimmer key={i} className="h-8 w-24 rounded-full" />
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div className="flex h-[clamp(24rem,calc(100dvh_-_13rem),64rem)] flex-col overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border bg-secondary/40 px-4 py-3">
            <Shimmer className="h-4 w-32" />
            <Shimmer className="h-5 w-10 rounded-full" />
          </div>
          <div className="space-y-1 p-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-start gap-3 rounded-lg p-3">
                <Shimmer className="h-9 w-9 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Shimmer className="h-4 w-32" />
                  <Shimmer className="h-3 w-full" />
                  <Shimmer className="h-2.5 w-16" />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="flex h-[clamp(24rem,calc(100dvh_-_13rem),64rem)] flex-col overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex items-center gap-3">
              <Shimmer className="h-9 w-9 rounded-full" />
              <div className="space-y-1.5">
                <Shimmer className="h-4 w-36" />
                <Shimmer className="h-3 w-24" />
              </div>
            </div>
            <Shimmer className="h-8 w-24" />
          </div>
          <div className="flex-1 space-y-3 bg-muted/20 p-4">
            <Shimmer className="h-14 w-2/3 rounded-lg" />
            <Shimmer className="ml-auto h-10 w-1/2 rounded-lg" />
            <Shimmer className="h-20 w-3/4 rounded-lg" />
          </div>
          <div className="flex items-center gap-2 border-t border-border p-3">
            <Shimmer className="h-10 flex-1" />
            <Shimmer className="h-10 w-10 shrink-0" />
          </div>
        </div>
      </div>
    </Root>
  );
}

/** Analytics: summary strip + chart cards. */
export function AnalyticsPageSkeleton() {
  return (
    <Root label="Loading analytics" className="space-y-5">
      <DashboardHeaderSkeleton />
      <div className="grid grid-cols-2 divide-x divide-border overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-2 p-5">
            <Shimmer className="h-3 w-24" />
            <Shimmer className="h-7 w-16" />
            <Shimmer className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="space-y-4 rounded-xl border border-border bg-card p-5"
          >
            <Shimmer className="h-4 w-36" />
            <Shimmer className="h-3 w-56 max-w-full" />
            <div className="flex h-56 items-end gap-3 pt-4">
              {[45, 70, 55, 85, 60, 75, 50, 65].map((h, j) => (
                <Shimmer
                  key={j}
                  className="flex-1 rounded-t-sm"
                  style={{ height: `${h}%` } as React.CSSProperties}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="space-y-4 rounded-xl border border-border bg-card p-5"
          >
            <Shimmer className="h-4 w-40" />
            {[0, 1, 2, 3].map((j) => (
              <div key={j} className="flex items-center gap-3">
                <Shimmer className="h-3 w-24" />
                <Shimmer className="h-2.5 flex-1 rounded-full" />
                <Shimmer className="h-3 w-10" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </Root>
  );
}

/** Billing: plan summary cards + invoice table. */
export function BillingPageSkeleton() {
  return (
    <Root label="Loading billing">
      <DashboardHeaderSkeleton action={false} />
      <div className="grid gap-5 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="space-y-3 rounded-xl border border-border bg-card p-5"
          >
            <Shimmer className="h-3 w-24" />
            <Shimmer className="h-7 w-28" />
            <Shimmer className="h-3 w-40 max-w-full" />
            <Shimmer className="mt-2 h-9 w-full" />
          </div>
        ))}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="border-b border-border p-5">
          <Shimmer className="h-4 w-40" />
          <Shimmer className="mt-2 h-3 w-64 max-w-full" />
        </div>
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="flex items-center gap-4 border-b border-border/60 px-5 py-3.5 last:border-b-0"
          >
            <Shimmer className="h-4 w-24 shrink-0" />
            <Shimmer className="h-4 flex-1" />
            <Shimmer className="h-5 w-20 shrink-0 rounded" />
            <Shimmer className="h-4 w-16 shrink-0" />
          </div>
        ))}
      </div>
    </Root>
  );
}

/** Platform owner console (overview, workspaces, billing, owners, activity). */
export function OwnerConsoleSkeleton() {
  return (
    <Root label="Loading platform console">
      <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <Shimmer className="h-3 w-20" />
          <Shimmer className="h-8 w-56" />
          <Shimmer className="h-3.5 w-72 max-w-[60vw]" />
        </div>
        <div className="flex gap-2.5">
          <Shimmer className="h-10 w-36 rounded-md" />
          <Shimmer className="h-10 w-40 rounded-md" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="space-y-2 rounded-xl border border-border bg-card p-5"
          >
            <Shimmer className="h-3 w-24" />
            <Shimmer className="h-8 w-20" />
            <Shimmer className="h-3 w-32 max-w-full" />
          </div>
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <Shimmer className="h-4 w-36" />
            <Shimmer className="h-3 w-20" />
          </div>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="flex items-center gap-4 border-b border-border/60 px-5 py-3.5 last:border-b-0"
            >
              <Shimmer className="h-9 w-9 shrink-0 rounded-lg" />
              <div className="flex-1 space-y-1.5">
                <Shimmer className="h-4 w-40" />
                <Shimmer className="h-3 w-56 max-w-full" />
              </div>
              <Shimmer className="hidden h-5 w-16 shrink-0 rounded sm:block" />
              <Shimmer className="h-4 w-14 shrink-0" />
            </div>
          ))}
        </div>
        <div className="space-y-4 rounded-xl border border-border bg-card p-5">
          <Shimmer className="h-4 w-32" />
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-start gap-3">
              <Shimmer className="h-8 w-8 shrink-0 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Shimmer className="h-3.5 w-32" />
                <Shimmer className="h-3 w-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Root>
  );
}
