import Link from "next/link";
import {
  Pulse,
  ArrowUpRight,
  Buildings,
  CurrencyCircleDollar,
  Lifebuoy,
  ShieldWarning,
  Ticket,
  TrendUp,
  Users,
} from "@phosphor-icons/react/ssr";
import {
  listPlatformTenants,
  listPlatformAudit,
  platformOverview,
} from "@/lib/services/platform";
import { PLANS, PLAN_KEYS, formatNaira, planFor } from "@/lib/platform-engine";
import {
  OwnerCard,
  OwnerPageHeader,
  PLAN_ACCENTS,
  PlanBadge,
  StatusPill,
  actionLabel,
  timeAgo,
} from "@/components/owner/owner-ui";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function OwnerOverviewPage() {
  const [overview, tenants, audit] = await Promise.all([
    platformOverview(),
    listPlatformTenants(),
    listPlatformAudit(10),
  ]);

  const trialRollup = tenants
    .filter((t) => !t.license.blocked && t.license.status === "trialing")
    .reduce((sum, t) => sum + planFor(t.license.plan).priceNgnMonthly, 0);
  const maxPlanCount = Math.max(
    1,
    ...PLAN_KEYS.map((k) => overview.plans[k] ?? 0),
  );

  const stats = [
    {
      label: "Workspaces",
      value: overview.tenants.total,
      hint: `${overview.tenants.active} active, ${overview.tenants.trialing} trialing`,
      icon: Buildings,
    },
    {
      label: "Blocked licenses",
      value: overview.tenants.blocked,
      hint: overview.tenants.blocked
        ? "Login, portal and widget suspended"
        : "All workspaces are serving",
      icon: ShieldWarning,
      danger: overview.tenants.blocked > 0,
    },
    {
      label: "Team members",
      value: overview.members,
      hint: "Active staff across all workspaces",
      icon: Users,
    },
    {
      label: "Tickets handled",
      value: overview.tickets,
      hint: "Lifetime across all workspaces",
      icon: Ticket,
    },
  ];

  return (
    <div>
      <OwnerPageHeader
        eyebrow="Platform"
        title="Command center"
        description="Workspaces, plans, licenses and recent operator activity."
        actions={
          <>
            <Link
              href="/owner/tenants"
              className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground shadow-xs transition-colors hover:border-foreground/20 hover:bg-accent"
            >
              <Buildings className="h-4 w-4" /> All workspaces
            </Link>
            <Link
              href="/owner/tenants?new=1"
              className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-strong"
            >
              Provision workspace
            </Link>
          </>
        }
      />

      {/* Revenue and plan mix */}
      <div className="mb-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <OwnerCard className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <CurrencyCircleDollar className="h-3.5 w-3.5 text-brass-text" /> Subscription MRR
              </p>
              <p className="mt-3 font-display text-[2.4rem] font-normal leading-none tracking-[-0.02em] text-foreground tabular-nums">
                {formatNaira(overview.billing.mrrNgn)}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {formatNaira(overview.billing.arrNgn)} ARR from{" "}
                {overview.billing.subscriptions.active} active self-serve
                subscriptions
                {overview.billing.invoices.outstandingNgn > 0
                  ? `, ${formatNaira(overview.billing.invoices.outstandingNgn)} outstanding`
                  : ", nothing outstanding"}
                .
              </p>
              <Link
                href="/owner/billing"
                className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-foreground hover:text-primary"
              >
                Open billing console <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="rounded-lg border border-border bg-background/70 px-4 py-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Trialing
              </p>
              <p className="mt-1.5 font-display text-[1.8rem] font-normal leading-none text-foreground tabular-nums">
                {overview.tenants.trialing}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {formatNaira(trialRollup)}/mo list value
              </p>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {PLAN_KEYS.map((key) => (
              <span
                key={key}
                className={cn(
                  "inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium",
                  PLAN_ACCENTS[key].chip,
                )}
              >
                <span className="font-semibold">{PLANS[key].name}</span>
                <span className="opacity-70">
                  {formatNaira(PLANS[key].priceNgnMonthly)}/mo
                </span>
              </span>
            ))}
          </div>
        </OwnerCard>

        <OwnerCard className="p-6">
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <TrendUp className="h-3.5 w-3.5 text-brass-text" /> Plan mix
            </p>
            <Link
              href="/owner/tenants"
              className="text-xs font-medium text-foreground hover:text-primary"
            >
              Manage
            </Link>
          </div>
          <div className="mt-4 space-y-3">
            {PLAN_KEYS.map((key) => {
              const count = overview.plans[key] ?? 0;
              return (
                <div key={key}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">
                      {PLANS[key].name}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted/60">
                    <div
                      className={cn(
                        "h-full rounded-full",
                        PLAN_ACCENTS[key].bar,
                      )}
                      style={{
                        width: `${Math.max(count > 0 ? 6 : 0, (count / maxPlanCount) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </OwnerCard>
      </div>

      {/* Stat cards */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <OwnerCard key={s.label} className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {s.label}
                  </p>
                  <p className="mt-2.5 font-display text-[2rem] font-normal leading-none tracking-[-0.02em] text-foreground tabular-nums">
                    {s.value}
                  </p>
                </div>
                <span
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-lg border",
                    s.danger
                      ? "border-status-breached/25 bg-status-breached-soft text-status-breached"
                      : "border-brass/30 bg-background text-brass-text",
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">{s.hint}</p>
            </OwnerCard>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        {/* Workspaces snapshot */}
        <OwnerCard className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-5 py-4 sm:px-6">
            <div>
              <h2 className="font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
                Workspaces
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Latest tenants and license status
              </p>
            </div>
            <Link
              href="/owner/tenants"
              className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:text-primary"
            >
              View all <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {tenants.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              No workspaces yet. Provision the first one.
            </div>
          ) : (
            <div className="divide-y divide-divider">
              {tenants.slice(0, 6).map((t) => (
                <Link
                  key={t.id}
                  href={`/owner/tenants/${t.id}`}
                  className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-accent sm:px-6"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/60 text-xs font-semibold text-foreground">
                    {t.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {t.name}
                    </p>
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      {t.subdomain ?? t.slug}
                    </p>
                  </div>
                  <div className="hidden items-center gap-2 sm:flex">
                    <PlanBadge plan={t.plan} name={t.license.planName} />
                    <StatusPill
                      status={t.license.effectiveStatus}
                      label={t.license.statusLabel}
                    />
                  </div>
                  <div className="hidden w-24 text-right md:block">
                    <p className="text-xs tabular-nums text-foreground">
                      {t.staffCount}/{t.license.effectiveSeats}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      seats used
                    </p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground/70" />
                </Link>
              ))}
            </div>
          )}
        </OwnerCard>

        {/* Recent platform activity */}
        <OwnerCard className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-5 py-4 sm:px-6">
            <div>
              <h2 className="flex items-center gap-2 font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
                <Pulse className="h-4 w-4 text-brass-text" /> Recent
                activity
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Platform audit events
              </p>
            </div>
            <Link
              href="/owner/activity"
              className="text-xs font-medium text-foreground hover:text-primary"
            >
              Full trail
            </Link>
          </div>
          {audit.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
              <Lifebuoy className="h-5 w-5 text-muted-foreground/70" />
              No operator actions recorded yet.
            </div>
          ) : (
            <ol className="space-y-0 px-5 py-4 sm:px-6">
              {audit.map((a) => (
                <li key={a.id} className="relative flex gap-3 pb-4 last:pb-0">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium capitalize text-foreground">
                      {actionLabel(a.action)}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                      {String(
                        a.details.name ??
                          a.details.tenantName ??
                          a.details.email ??
                          a.details.slug ??
                          a.entityType,
                      )}
                    </p>
                    <p className="mt-1 text-[10px] text-muted-foreground/70">
                      {a.actorName ?? "System"} &middot; {timeAgo(a.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </OwnerCard>
      </div>
    </div>
  );
}
