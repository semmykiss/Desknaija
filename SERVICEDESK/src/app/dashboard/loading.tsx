export default function DashboardLoading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading page">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-6 w-44 animate-pulse rounded-md bg-muted" />
          <div className="h-3.5 w-64 max-w-[60vw] animate-pulse rounded bg-muted/70" />
        </div>
        <div className="h-9 w-28 shrink-0 animate-pulse rounded-lg bg-muted" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-border/70 bg-card p-5"
          >
            <div className="h-3 w-24 animate-pulse rounded bg-muted" />
            <div className="mt-3 h-7 w-16 animate-pulse rounded bg-muted" />
            <div className="mt-2 h-3 w-32 animate-pulse rounded bg-muted/70" />
          </div>
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="hidden space-y-2 rounded-xl border border-border/70 bg-card p-4 xl:block">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-7 animate-pulse rounded-lg bg-muted/70" />
          ))}
        </div>
        <div className="space-y-4">
          <div className="h-12 animate-pulse rounded-xl border border-border/70 bg-card" />
          <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="flex items-center gap-4 border-b border-border/60 px-4 py-3.5 last:border-b-0"
              >
                <div className="h-4 w-4 shrink-0 animate-pulse rounded bg-muted" />
                <div className="h-4 flex-1 animate-pulse rounded bg-muted/70" />
                <div className="h-5 w-16 shrink-0 animate-pulse rounded-full bg-muted/70" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
