import Link from "next/link";
import {
  Warning,
  ArrowUpRight,
  Buildings,
  CheckCircle,
  CurrencyCircleDollar,
  Clock,
  CreditCard,
  Receipt,
  ArrowCounterClockwise,
  TrendUp,
} from "@phosphor-icons/react/ssr";
import { requireOwnerPage } from "@/lib/owner-page";
import { getPlatformBillingOverview } from "@/lib/services/billing";
import { formatNaira } from "@/lib/billing-engine";
import {
  OwnerCard,
  OwnerPageHeader,
  PlanBadge,
  StatusPill,
  formatDate,
  formatDateTime,
} from "@/components/owner/owner-ui";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const INVOICE_PILL: Record<string, { pill: string; dot: string }> = {
  paid: {
    pill: "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
    dot: "bg-status-resolved",
  },
  open: {
    pill: "border-status-pending/25 bg-status-pending-soft text-status-pending",
    dot: "bg-status-pending",
  },
  void: {
    pill: "border-border bg-muted-foreground text-foreground",
    dot: "bg-muted-foreground",
  },
  uncollectible: {
    pill: "border-status-breached/25 bg-status-breached-soft text-status-breached",
    dot: "bg-status-breached",
  },
};

function InvoicePill({ status }: { status: string }) {
  const s = INVOICE_PILL[status] ?? INVOICE_PILL.void;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 text-[11px] font-semibold capitalize",
        s.pill,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", s.dot)} />
      {status}
    </span>
  );
}

const SUB_STATUS_TO_PILL: Record<string, string> = {
  active: "active",
  past_due: "past_due",
  cancelled: "cancelled",
};

export default async function OwnerBillingPage() {
  await requireOwnerPage();
  const overview = await getPlatformBillingOverview();

  const stats = [
    {
      label: "MRR from subscriptions",
      value: formatNaira(overview.mrrNgn),
      hint: "Monthly-equivalent value of live subscriptions",
      icon: CurrencyCircleDollar,
      tone: "text-foreground bg-muted/60 border-border",
    },
    {
      label: "ARR run-rate",
      value: formatNaira(overview.arrNgn),
      hint: "MRR × 12 across active subscriptions",
      icon: TrendUp,
      tone: "text-foreground bg-muted/60 border-border",
    },
    {
      label: "Live subscriptions",
      value: overview.subscriptions.active,
      hint: `${overview.subscriptions.pastDue} past due · ${overview.subscriptions.total} total`,
      icon: CreditCard,
      tone:
        overview.subscriptions.pastDue > 0
          ? "text-status-pending bg-status-pending-soft border-status-pending/25"
          : "text-status-resolved bg-status-resolved-soft border-status-resolved/25",
    },
    {
      label: "Outstanding invoices",
      value: formatNaira(overview.invoices.outstandingNgn),
      hint: `${overview.invoices.open} open · ${overview.invoices.uncollectible} uncollectible`,
      icon: Warning,
      tone:
        overview.invoices.outstandingNgn > 0
          ? "text-status-breached bg-status-breached-soft border-status-breached/25"
          : "text-status-resolved bg-status-resolved-soft border-status-resolved/25",
    },
  ];

  return (
    <div>
      <OwnerPageHeader
        eyebrow="Billing & revenue"
        title="Subscriptions & invoices"
        description="Self-serve billing posture across every workspace - recurring revenue, paid and open invoices, and collections health."
        actions={
          <Link
            href="/owner/tenants"
            className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground shadow-xs transition hover:border-foreground/20 hover:bg-accent"
          >
            <Buildings className="h-4 w-4" /> Workspaces
          </Link>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <OwnerCard key={s.label} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {s.label}
                  </p>
                  <p className="mt-2.5 truncate font-display text-[1.85rem] font-normal leading-none tracking-[-0.02em] text-foreground tabular-nums">
                    {s.value}
                  </p>
                </div>
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                    s.tone,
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

      <div className="mb-6 flex flex-wrap gap-2">
        <span className="inline-flex items-center gap-2 rounded border border-status-resolved/25 bg-status-resolved/[0.06] px-3 py-1 text-[11px] text-status-resolved">
          <CheckCircle className="h-3 w-3" /> {overview.invoices.paid} paid
          invoices
        </span>
        <span className="inline-flex items-center gap-2 rounded border border-border bg-muted/60 px-3 py-1 text-[11px] text-foreground">
          <Receipt className="h-3 w-3" /> Collected{" "}
          {formatNaira(overview.invoices.collectedNgn)}
        </span>
        <span className="inline-flex items-center gap-2 rounded border border-border bg-muted/60 px-3 py-1 text-[11px] text-foreground">
          <Clock className="h-3 w-3" /> {overview.subscriptions.cancelled}{" "}
          cancelled
        </span>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        <OwnerCard className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-5 py-4 sm:px-6">
            <div>
              <h2 className="flex items-center gap-2 font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
                <CreditCard className="h-4 w-4 text-brass-text" /> Subscriptions
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Plan, cycle, renewal and dunning state per workspace
              </p>
            </div>
            <span className="rounded-full bg-muted/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              {overview.subscriptionsList.length}
            </span>
          </div>
          {overview.subscriptionsList.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              No self-serve subscriptions yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-5 py-2.5 font-semibold sm:px-6">
                      Workspace
                    </th>
                    <th className="px-3 py-2.5 font-semibold">Plan</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 font-semibold">Renews</th>
                    <th className="px-3 py-2.5 text-right font-semibold sm:px-6">
                      Price
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {overview.subscriptionsList.map((sub) => (
                    <tr key={sub.id} className="transition hover:bg-accent">
                      <td className="px-5 py-3 sm:px-6">
                        <Link
                          href={`/owner/tenants/${sub.tenantId}`}
                          className="group inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary"
                        >
                          {sub.tenantName}
                          <ArrowUpRight className="h-3 w-3 text-muted-foreground/70 hover:text-primary" />
                        </Link>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {sub.tenantSlug}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <PlanBadge plan={sub.plan} name={sub.planName} />
                        <p className="mt-1 text-[10px] capitalize text-muted-foreground">
                          {sub.billingCycle}
                          {sub.pendingChange
                            ? ` → ${sub.pendingChange.planName}`
                            : ""}
                          {sub.cancelAtPeriodEnd ? " · cancels" : ""}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <StatusPill
                          status={SUB_STATUS_TO_PILL[sub.status] ?? "active"}
                          label={sub.statusLabel}
                        />
                        {sub.status === "past_due" && (
                          <p className="mt-1 flex items-center gap-1 text-[10px] text-status-pending">
                            <ArrowCounterClockwise className="h-2.5 w-2.5" /> retry{" "}
                            {sub.dunningAttempts}/3
                            {sub.dunningNextAttemptAt
                              ? ` · ${formatDate(sub.dunningNextAttemptAt)}`
                              : ""}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-foreground">
                        {formatDate(sub.currentPeriodEnd)}
                        {sub.lastPaymentAt && (
                          <p className="text-[10px] text-muted-foreground">
                            Paid {formatDate(sub.lastPaymentAt)}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-foreground sm:px-6">
                        {formatNaira(sub.priceNgn)}
                        <p className="text-[10px] text-muted-foreground">
                          {sub.billingCycle === "yearly"
                            ? `${formatNaira(sub.monthlyRecurringNgn)}/mo eq.`
                            : "per month"}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </OwnerCard>

        <OwnerCard className="overflow-hidden">
          <div className="border-b border-border px-5 py-4 sm:px-6">
            <h2 className="flex items-center gap-2 font-display text-[1.15rem] font-normal tracking-[-0.01em] text-foreground">
              <Receipt className="h-4 w-4 text-brass-text" /> Recent
              invoices
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Latest charges, renewals and prorations across tenants
            </p>
          </div>
          {overview.recentInvoices.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              No invoices issued yet.
            </p>
          ) : (
            <ul className="divide-y divide-divider">
              {overview.recentInvoices.slice(0, 12).map((inv) => (
                <li
                  key={inv.id}
                  className="flex items-start gap-3 px-5 py-3 sm:px-6"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-foreground">
                      <span className="font-mono">{inv.number}</span>
                      <InvoicePill status={inv.status} />
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {inv.tenantName} · {inv.description ?? inv.kind}
                    </p>
                    <p className="text-[10px] text-muted-foreground/70">
                      {formatDateTime(inv.createdAt)}
                      {inv.paidAt
                        ? ` · paid ${formatDate(inv.paidAt)}`
                        : inv.dueAt
                          ? ` · due ${formatDate(inv.dueAt)}`
                          : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xs font-semibold tabular-nums text-foreground">
                      {formatNaira(inv.total)}
                    </p>
                    {inv.amountDue > 0 && inv.status !== "paid" && (
                      <p className="text-[10px] tabular-nums text-status-pending">
                        {formatNaira(inv.amountDue)} due
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </OwnerCard>
      </div>
    </div>
  );
}
