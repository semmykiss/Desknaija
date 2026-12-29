"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Warning,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle,
  Clock,
  CreditCard,
  DownloadSimple,
  CircleNotch,
  Plus,
  ArrowCounterClockwise,
  ShieldCheck,
  Trash,
  Users,
  X,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  BILLING_CYCLE_LABELS,
  PAID_PLAN_KEYS,
  cyclePrice,
  formatNaira,
  planRank,
  YEARLY_SAVING_PERCENT,
  type BillingCycle,
  type PlanKey,
} from "@/lib/billing-engine";
import type {
  BillingSummary,
  CheckoutSessionView,
  InvoiceView,
  PlanChangeOutcome,
} from "@/lib/services/billing";

const FEATURE_LABELS: Record<string, string> = {
  rbacV2: "Roles & permissions",
  slaMonitor: "SLA monitoring",
  customFields: "Custom fields",
  attachments: "Attachments",
  ticketLinks: "Ticket links",
  emailGraph: "Email channels (Graph / SMTP)",
  emailInbound: "Inbound email",
  whatsapp: "WhatsApp channel",
  teams: "Microsoft Teams",
  socialChannels: "Social channels (Facebook, Instagram, X)",
  webhooks: "Webhooks",
  restApi: "REST API",
  liveChat: "Live chat",
  chatRouting: "Chat routing",
  billing: "Billing & subscriptions",
  aiCopilot: "Reply suggestions",
  importExport: "Import / export",
  scim: "SCIM provisioning",
  workflowBuilder: "Workflow builder",
};

function fmtDate(value: string | null | undefined): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function fmtDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const STATUS_TONE: Record<string, string> = {
  active:
    "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
  past_due:
    "border-status-pending/25 bg-status-pending-soft text-status-pending",
  cancelled:
    "border-status-breached/25 bg-status-breached-soft text-status-breached",
  paid: "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
  open: "border-status-pending/25 bg-status-pending-soft text-status-pending",
  void: "border-border bg-muted text-muted-foreground",
  uncollectible:
    "border-status-breached/25 bg-status-breached-soft text-status-breached",
  trialing: "border-primary/20 bg-primary-soft text-primary",
};

function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 text-[11px] font-semibold capitalize",
        STATUS_TONE[status] ?? "border-border bg-muted text-muted-foreground",
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label ?? status.replace("_", "")}
    </span>
  );
}

function currentYearRange() {
  const y = new Date().getFullYear();
  return Array.from({ length: 11 }, (_, i) => y + i);
}

function isUpgrade(
  fromPlan: PlanKey,
  fromCycle: BillingCycle,
  toPlan: PlanKey,
  toCycle: BillingCycle,
): boolean {
  if (planRank(toPlan) > planRank(fromPlan)) return true;
  if (planRank(toPlan) < planRank(fromPlan)) return false;
  return cyclePrice(toPlan, toCycle) > cyclePrice(fromPlan, fromCycle);
}

type CardFields = {
  cardholder: string;
  number: string;
  expMonth: string;
  expYear: string;
  cvc: string;
};

const EMPTY_CARD: CardFields = {
  cardholder: "",
  number: "",
  expMonth: "12",
  expYear: String(new Date().getFullYear() + 2),
  cvc: "",
};

function CardForm({
  value,
  onChange,
  disabled,
}: {
  value: CardFields;
  onChange: (next: CardFields) => void;
  disabled?: boolean;
}) {
  const years = currentYearRange();
  return (
    <div className="space-y-3">
      <div>
        <Label htmlFor="billing-cardholder">Name on card</Label>
        <Input
          id="billing-cardholder"
          value={value.cardholder}
          onChange={(e) => onChange({ ...value, cardholder: e.target.value })}
          placeholder="Ada Obi"
          autoComplete="cc-name"
          disabled={disabled}
        />
      </div>
      <div>
        <Label htmlFor="billing-card-number">Card number</Label>
        <Input
          id="billing-card-number"
          value={value.number}
          onChange={(e) => onChange({ ...value, number: e.target.value })}
          placeholder="4242 4242 4242 4242"
          inputMode="numeric"
          autoComplete="cc-number"
          disabled={disabled}
        />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <Label htmlFor="billing-exp-month">Exp month</Label>
          <Select
            id="billing-exp-month"
            value={value.expMonth}
            onChange={(e) => onChange({ ...value, expMonth: e.target.value })}
            disabled={disabled}
          >
            {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((m) => (
              <option key={m} value={m}>
                {m.padStart(2, "0")}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="billing-exp-year">Exp year</Label>
          <Select
            id="billing-exp-year"
            value={value.expYear}
            onChange={(e) => onChange({ ...value, expYear: e.target.value })}
            disabled={disabled}
          >
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="billing-cvc">CVC</Label>
          <Input
            id="billing-cvc"
            value={value.cvc}
            onChange={(e) => onChange({ ...value, cvc: e.target.value })}
            placeholder="123"
            inputMode="numeric"
            autoComplete="cc-csc"
            disabled={disabled}
          />
        </div>
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Test mode:{" "}
        <code className="rounded bg-muted px-1">4242 4242 4242 4242</code>{" "}
        succeeds; cards ending in{""}
        <code className="rounded bg-muted px-1">0002</code> are declined so you
        can try dunning. Card details are tokenised by the payment provider -
        only the brand, last four digits and expiry are stored.
      </p>
    </div>
  );
}

export function BillingManager({
  initial,
  canManage,
  initialCheckoutId,
}: {
  initial: BillingSummary;
  canManage: boolean;
  initialCheckoutId: string | null;
}) {
  const [summary, setSummary] = useState<BillingSummary>(initial);
  const [cycle, setCycle] = useState<BillingCycle>(
    initial.subscription?.billingCycle ?? "monthly",
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [checkoutPlan, setCheckoutPlan] = useState<{
    plan: PlanKey;
    cycle: BillingCycle;
  } | null>(null);
  const [checkoutSession, setCheckoutSession] =
    useState<CheckoutSessionView | null>(null);
  const [card, setCard] = useState<CardFields>(EMPTY_CARD);
  const [addingCard, setAddingCard] = useState(false);
  const [addCard, setAddCard] = useState<CardFields>(EMPTY_CARD);
  const [expandedInvoice, setExpandedInvoice] = useState<InvoiceView | null>(
    null,
  );

  const refresh = useCallback(async () => {
    const next = await api<BillingSummary>("/api/billing");
    setSummary(next);
    return next;
  }, []);

  // Resume an in-progress checkout when returning via ?checkout=<session id>.
  useEffect(() => {
    if (!initialCheckoutId || checkoutSession) return;
    api<{ session: CheckoutSessionView }>(
      `/api/billing/checkout/${initialCheckoutId}`,
    )
      .then((res) => {
        if (res.session.status === "pending") setCheckoutSession(res.session);
      })
      .catch(() => null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCheckoutId]);

  const sub = summary.subscription;
  const hasActiveSub = Boolean(sub && sub.status !== "cancelled");
  const activePlan: PlanKey = hasActiveSub && sub ? sub.plan : summary.plan;

  function flash(message: string) {
    setNotice(message);
    setError(null);
  }

  async function run<T>(
    key: string,
    fn: () => Promise<T>,
    onDone?: (result: T) => void,
  ) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const result = await fn();
      onDone?.(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  function beginCheckout(plan: PlanKey, billingCycle: BillingCycle) {
    setCheckoutPlan({ plan, cycle: billingCycle });
    setCheckoutSession(null);
    setCard(EMPTY_CARD);
    setError(null);
    setNotice(null);
  }

  async function submitCheckout() {
    if (!checkoutPlan) return;
    await run("create-checkout", async () => {
      const res = await api<{
        session: CheckoutSessionView;
        checkoutUrl: string;
      }>("/api/billing/checkout", {
        method: "POST",
        body: {
          plan: checkoutPlan.plan,
          billingCycle: checkoutPlan.cycle,
          card: {
            cardholder: card.cardholder,
            number: card.number,
            expMonth: Number(card.expMonth),
            expYear: Number(card.expYear),
            cvc: card.cvc,
          },
        },
      });
      setCheckoutSession(res.session);
      setCheckoutPlan(null);
      return res;
    });
  }

  async function confirmCheckout() {
    if (!checkoutSession) return;
    await run("confirm-checkout", async () => {
      const res = await api<{ summary: BillingSummary }>(
        `/api/billing/checkout/${checkoutSession.id}`,
        {
          method: "POST",
          body: {},
        },
      );
      setSummary(res.summary);
      setCycle(res.summary.subscription?.billingCycle ?? cycle);
      setCheckoutSession(null);
      flash(
        "Subscription active - your workspace plan and modules are updated.",
      );
      return res;
    });
    // A failed charge invalidates the checkout session; refresh the session state if needed.
    try {
      if (checkoutSession) {
        const res = await api<{ session: CheckoutSessionView }>(
          `/api/billing/checkout/${checkoutSession.id}`,
        );
        if (res.session.status !== "pending") setCheckoutSession(null);
      }
    } catch {
      /* ignore */
    }
  }

  async function changePlan(plan: PlanKey, billingCycle: BillingCycle) {
    await run("change-plan", async () => {
      const res = await api<PlanChangeOutcome>("/api/billing/subscription", {
        method: "POST",
        body: { action: "change", plan, billingCycle },
      });
      setSummary(res.summary);
      setCycle(res.summary.subscription?.billingCycle ?? cycle);
      if (res.outcome === "upgraded") {
        flash(
          res.amountDue > 0
            ? `Upgraded to ${res.summary.planName} - ${formatNaira(res.amountDue)} prorated charge paid.`
            : `Switched to ${res.summary.planName}.`,
        );
      } else if (res.outcome === "scheduled") {
        flash(
          `${res.summary.pendingChange?.planName ?? plan} will take effect at the end of the current period.`,
        );
      } else {
        flash("Scheduled plan change cancelled.");
      }
      return res;
    });
  }

  async function subscriptionAction(
    action: "cancel" | "resume" | "cancel_change" | "retry_payment",
  ) {
    await run(action, async () => {
      const res = await api<{ summary: BillingSummary }>(
        "/api/billing/subscription",
        {
          method: "POST",
          body: { action },
        },
      );
      setSummary(res.summary);
      flash(
        action === "cancel"
          ? "Subscription will cancel at the end of the current period."
          : action === "resume"
            ? "Subscription resumed - cancellation removed."
            : action === "cancel_change"
              ? "Scheduled plan change cancelled."
              : "Payment recovered - subscription is active again.",
      );
      return res;
    });
    if (action === "retry_payment") {
      await refresh().catch(() => null);
    }
  }

  async function addPaymentMethod() {
    await run("add-card", async () => {
      const res = await api<{
        paymentMethods: BillingSummary["paymentMethods"];
      }>("/api/billing/payment-methods", {
        method: "POST",
        body: {
          makeDefault: true,
          card: {
            cardholder: addCard.cardholder,
            number: addCard.number,
            expMonth: Number(addCard.expMonth),
            expYear: Number(addCard.expYear),
            cvc: addCard.cvc,
          },
        },
      });
      setSummary((s) => ({ ...s, paymentMethods: res.paymentMethods }));
      setAddingCard(false);
      setAddCard(EMPTY_CARD);
      flash("Payment method added.");
      return res;
    });
  }

  async function removePaymentMethod(id: string) {
    await run(`remove-card-${id}`, async () => {
      const res = await api<{
        paymentMethods: BillingSummary["paymentMethods"];
      }>(`/api/billing/payment-methods/${id}`, { method: "DELETE" });
      setSummary((s) => ({ ...s, paymentMethods: res.paymentMethods }));
      flash("Payment method removed.");
      return res;
    });
  }

  async function toggleInvoice(invoice: InvoiceView) {
    if (expandedInvoice?.id === invoice.id) {
      setExpandedInvoice(null);
      return;
    }
    await run(`invoice-${invoice.id}`, async () => {
      const res = await api<{ invoice: InvoiceView }>(
        `/api/billing/invoices/${invoice.id}`,
      );
      setExpandedInvoice(res.invoice);
      return res;
    });
  }

  const usagePct = Math.min(
    100,
    Math.round((summary.usage.staff / Math.max(1, summary.usage.seats)) * 100),
  );
  const expiringTrial =
    summary.trial.active && (summary.trial.daysLeft ?? 99) <= 3;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing & plan"
        subtitle="Manage your subscription, invoices, payment methods and plan changes."
        icon={<CreditCard className="h-5 w-5" />}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => refresh().catch((e) => setError(e.message))}
          >
            <ArrowCounterClockwise className="h-3.5 w-3.5" /> Refresh
          </Button>
        }
      />

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-status-breached/25 bg-status-breached-soft px-4 py-3 text-sm text-status-breached"
        >
          <Warning className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-status-resolved/25 bg-status-resolved-soft px-4 py-3 text-sm text-status-resolved"
        >
          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Dunning warning */}
      {sub?.status === "past_due" && (
        <div
          role="alert"
          className="rounded-xl border border-status-pending/25 bg-status-pending-soft p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Warning className="mt-0.5 h-5 w-5 shrink-0 text-status-pending" />
              <div>
                <p className="text-sm font-semibold text-status-pending">
                  Payment failed - your subscription is past due
                </p>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-status-pending/90">
                  We could not charge your renewal of{" "}
                  {formatNaira(sub.priceNgn)}. Your workspace keeps working
                  during the grace period until{" "}
                  <strong>{fmtDateTime(summary.dunning.graceEndsAt)}</strong>.
                  {summary.dunning.nextAttemptAt
                    ? ` Next automatic retry: ${fmtDateTime(summary.dunning.nextAttemptAt)}.`
                    : " Automatic retries are exhausted."}
                  {""}
                  Update your payment method and retry now to avoid suspension.
                </p>
                <p className="mt-1 text-[11px] text-status-pending/80">
                  Dunning retry{" "}
                  {Math.min(
                    summary.dunning.attempts + 1,
                    summary.dunning.maxAttempts,
                  )}{" "}
                  of{""}
                  {summary.dunning.maxAttempts}.
                </p>
              </div>
            </div>
            {canManage && (
              <Button
                variant="brand"
                size="sm"
                disabled={busy !== null}
                onClick={() => subscriptionAction("retry_payment")}
              >
                {busy === "retry_payment" ? (
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowCounterClockwise className="h-3.5 w-3.5" />
                )}
                Retry payment now
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Trial / cancelled hint */}
      {summary.trial.active && (
        <div
          className={cn(
            "flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm",
            expiringTrial
              ? "border-status-pending/25 bg-status-pending-soft text-status-pending"
              : "border-primary/20 bg-primary-soft text-primary",
          )}
        >
          <Clock className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            You are on the free <strong>Trial</strong> with full access for{""}
            <strong>
              {summary.trial.daysLeft ?? 0} day
              {(summary.trial.daysLeft ?? 0) === 1 ? "" : "s"}
            </strong>
            {""}
            (ends {fmtDate(summary.trial.endsAt)}). Choose a plan below to keep
            every module after the trial.
          </span>
        </div>
      )}
      {sub?.status === "cancelled" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-status-breached/25 bg-status-breached-soft px-4 py-3 text-sm text-status-breached">
          <Warning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            This subscription is cancelled. Choose a plan below to reactivate
            your workspace.
          </span>
        </div>
      )}

      {/* Overview cards */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 border-b border-border/60 px-5 py-4">
            <div>
              <CardDescription className="text-[11px] font-semibold uppercase tracking-wider">
                Current plan
              </CardDescription>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <CardTitle className="text-2xl">
                  {sub && sub.status !== "cancelled"
                    ? sub.planName
                    : summary.planName}
                </CardTitle>
                <StatusBadge
                  status={
                    sub && sub.status !== "cancelled"
                      ? sub.status
                      : summary.trial.active
                        ? "trialing"
                        : summary.license.effectiveStatus
                  }
                  label={
                    sub && sub.status !== "cancelled"
                      ? sub.statusLabel
                      : summary.trial.active
                        ? "Trial"
                        : undefined
                  }
                />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {sub && sub.status !== "cancelled"
                  ? `${formatNaira(sub.priceNgn)} / ${sub.billingCycle === "yearly" ? "year" : "month"} (${BILLING_CYCLE_LABELS[sub.billingCycle]}) - ${sub.billingCycle === "yearly" ? `${formatNaira(sub.monthlyRecurringNgn)} / month equivalent` : ""}`
                  : summary.trial.active
                    ? `Free trial ends ${fmtDate(summary.trial.endsAt)}`
                    : "No active subscription"}
              </p>
            </div>
            {canManage && sub && sub.status === "active" && (
              <div className="flex flex-wrap gap-2">
                {sub.cancelAtPeriodEnd ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => subscriptionAction("resume")}
                  >
                    {busy === "resume" ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ArrowCounterClockwise className="h-3.5 w-3.5" />
                    )}
                    Resume subscription
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => subscriptionAction("cancel")}
                  >
                    Cancel at period end
                  </Button>
                )}
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-4 px-5 py-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Calendar className="h-3.5 w-3.5" />
                  {sub?.cancelAtPeriodEnd ? "Access ends" : "Next renewal"}
                </p>
                <p className="mt-1.5 text-sm font-semibold">
                  {sub && sub.status !== "cancelled"
                    ? fmtDate(sub.currentPeriodEnd)
                    : summary.trial.active
                      ? fmtDate(summary.trial.endsAt)
                      : "-"}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {sub && sub.status !== "cancelled"
                    ? `${fmtDate(sub.currentPeriodStart)} → ${fmtDate(sub.currentPeriodEnd)}`
                    : "Trial period"}
                </p>
              </div>
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Users className="h-3.5 w-3.5" /> Seats used
                </p>
                <p className="mt-1.5 text-sm font-semibold tabular-nums">
                  {summary.usage.staff} / {summary.usage.seats}
                </p>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      usagePct >= 100 ? "bg-status-breached" : "bg-primary",
                    )}
                    style={{ width: `${usagePct}%` }}
                  />
                </div>
              </div>
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <ShieldCheck className="h-3.5 w-3.5" /> License
                </p>
                <p className="mt-1.5 truncate font-mono text-xs font-semibold">
                  {summary.license.licenseKey || "-"}
                </p>
                <p className="mt-1 text-[11px] capitalize text-muted-foreground">
                  {summary.license.effectiveStatus}
                  {summary.license.expiresAt
                    ? ` · ${fmtDate(summary.license.expiresAt)}`
                    : ""}
                </p>
              </div>
            </div>

            {sub?.cancelAtPeriodEnd && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-pending/25 bg-status-pending-soft px-3 py-2.5 text-xs text-status-pending">
                <span>
                  Subscription cancels on{" "}
                  <strong>{fmtDate(sub.currentPeriodEnd)}</strong>. Workspace
                  access remains until then.
                </span>
                {canManage && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => subscriptionAction("resume")}
                  >
                    Keep subscription
                  </Button>
                )}
              </div>
            )}

            {sub?.pendingChange && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/20 bg-primary-soft px-3 py-2.5 text-xs text-primary">
                <span>
                  Scheduled change:{" "}
                  <strong>{sub.pendingChange.planName}</strong> (
                  {BILLING_CYCLE_LABELS[sub.pendingChange.billingCycle]}) takes
                  effect on <strong>{fmtDate(sub.currentPeriodEnd)}</strong>.
                </span>
                {canManage && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => subscriptionAction("cancel_change")}
                  >
                    Cancel scheduled change
                  </Button>
                )}
              </div>
            )}
            {sub?.status === "past_due" && (
              <div className="text-[11px] text-muted-foreground">
                Dunning retries run automatically on days 2, 5 and 8 after the
                failed renewal; access is suspended after retries are exhausted.
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-border/60 px-5 py-4">
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="h-4 w-4 text-primary" /> Payment methods
            </CardTitle>
            <CardDescription>
              Saved cards used for renewals and upgrades.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 px-5 py-4">
            {summary.paymentMethods.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No payment method on file yet.
              </p>
            )}
            {summary.paymentMethods.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/70 px-3 py-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-11 items-center justify-center rounded-md border border-border bg-muted/40 text-[10px] font-bold uppercase">
                    {m.brand.slice(0, 4)}
                  </span>
                  <div>
                    <p className="text-xs font-semibold">
                      •••• {m.last4}
                      {m.isDefault && (
                        <Badge
                          variant="outline"
                          className="ml-2 px-1.5 py-0 text-[9px]"
                        >
                          Default
                        </Badge>
                      )}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Expires {String(m.expMonth).padStart(2, "0")}/{m.expYear}
                      {m.cardholder ? ` · ${m.cardholder}` : ""}
                    </p>
                  </div>
                </div>
                {canManage && (
                  <button
                    type="button"
                    aria-label={`Remove card ending ${m.last4}`}
                    onClick={() => removePaymentMethod(m.id)}
                    disabled={busy !== null}
                    className="rounded-md p-1.5 text-muted-foreground transition hover:bg-status-breached-soft hover:text-status-breached disabled:opacity-50"
                  >
                    {busy === `remove-card-${m.id}` ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
            ))}
            {canManage && !addingCard && (
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => setAddingCard(true)}
                disabled={busy !== null}
              >
                <Plus className="h-3.5 w-3.5" /> Add card
              </Button>
            )}
            {canManage && addingCard && (
              <div className="space-y-3 rounded-xl border border-border/70 p-3">
                <CardForm
                  value={addCard}
                  onChange={setAddCard}
                  disabled={busy !== null}
                />
                <div className="flex gap-2">
                  <Button
                    variant="brand"
                    size="sm"
                    onClick={addPaymentMethod}
                    disabled={busy !== null}
                  >
                    {busy === "add-card" && (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    )}
                    Save card
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setAddingCard(false);
                      setAddCard(EMPTY_CARD);
                    }}
                    disabled={busy !== null}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Checkout panel (mock provider redirect step) */}
      {checkoutSession && (
        <Card className="border-primary/30">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-border/60 px-5 py-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <CreditCard className="h-4 w-4 text-primary" /> Complete payment
              </CardTitle>
              <CardDescription>
                {checkoutSession.planName} plan -{" "}
                {BILLING_CYCLE_LABELS[checkoutSession.billingCycle]} billing
              </CardDescription>
            </div>
            <button
              type="button"
              aria-label="Cancel checkout"
              onClick={() => setCheckoutSession(null)}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="text-sm">
              <p className="font-semibold">
                {formatNaira(checkoutSession.amount)} due today
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Card {checkoutSession.cardBrand ?? "Card"} ••••{" "}
                {checkoutSession.cardLast4 ?? "----"} - simulation of the
                provider checkout page. Session expires{" "}
                {fmtDateTime(checkoutSession.expiresAt)}.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="brand"
                disabled={busy !== null}
                onClick={confirmCheckout}
              >
                {busy === "confirm-checkout" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Pay {formatNaira(checkoutSession.amount)}
              </Button>
              <Button
                variant="ghost"
                disabled={busy !== null}
                onClick={() => setCheckoutSession(null)}
              >
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Inline checkout form */}
      {checkoutPlan && canManage && (
        <Card className="border-primary/30">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-border/60 px-5 py-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <CreditCard className="h-4 w-4 text-primary" /> Checkout -{" "}
                {summary.plans.find((p) => p.key === checkoutPlan.plan)?.name}
              </CardTitle>
              <CardDescription>
                {BILLING_CYCLE_LABELS[checkoutPlan.cycle]} billing ·{""}
                {formatNaira(
                  cyclePrice(checkoutPlan.plan, checkoutPlan.cycle),
                )}{" "}
                due today
              </CardDescription>
            </div>
            <button
              type="button"
              aria-label="Close checkout"
              onClick={() => setCheckoutPlan(null)}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>
          </CardHeader>
          <CardContent className="grid gap-5 px-5 py-4 md:grid-cols-2">
            <CardForm
              value={card}
              onChange={setCard}
              disabled={busy !== null}
            />
            <div className="flex flex-col justify-between gap-4 rounded-xl border border-border/70 bg-muted/20 p-4">
              <div className="space-y-1.5 text-xs">
                <p className="text-sm font-semibold">
                  {summary.plans.find((p) => p.key === checkoutPlan.plan)?.name}{" "}
                  ·{""}
                  {BILLING_CYCLE_LABELS[checkoutPlan.cycle]}
                </p>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Plan charge</span>
                  <span className="font-medium tabular-nums">
                    {formatNaira(
                      cyclePrice(checkoutPlan.plan, checkoutPlan.cycle),
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Seats included</span>
                  <span className="font-medium">
                    {
                      summary.plans.find((p) => p.key === checkoutPlan.plan)
                        ?.seats
                    }
                  </span>
                </div>
                <div className="flex justify-between border-t border-border/70 pt-1.5 text-sm font-semibold">
                  <span>Total due today</span>
                  <span className="tabular-nums">
                    {formatNaira(
                      cyclePrice(checkoutPlan.plan, checkoutPlan.cycle),
                    )}
                  </span>
                </div>
              </div>
              <Button
                variant="brand"
                className="w-full"
                disabled={busy !== null}
                onClick={submitCheckout}
              >
                {busy === "create-checkout" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="h-4 w-4" />
                )}
                Continue to payment
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Plan catalogue */}
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-[1.5rem] font-normal tracking-[-0.01em]">Plans</h2>
            <p className="text-xs text-muted-foreground">
              Upgrade immediately with prorated billing; downgrades take effect
              at the end of the current period.
            </p>
          </div>
          <div
            className="inline-flex rounded-xl border border-border bg-muted/30 p-1"
            role="group"
            aria-label="Billing cycle"
          >
            {(["monthly", "yearly"] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCycle(c)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-semibold transition",
                  cycle === c
                    ? "bg-card text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {BILLING_CYCLE_LABELS[c]}
                {c === "yearly" && (
                  <span className="ml-1.5 rounded-full bg-status-resolved-soft px-1.5 py-0.5 text-[9px] font-bold text-status-resolved">
                    -{YEARLY_SAVING_PERCENT}%
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {PAID_PLAN_KEYS.map((key) => {
            const plan = summary.plans.find((p) => p.key === key);
            if (!plan) return null;
            const price = cyclePrice(key, cycle);
            const isCurrent =
              hasActiveSub && sub?.plan === key && sub.billingCycle === cycle;
            const isCurrentPlanDifferentCycle =
              hasActiveSub && sub?.plan === key && sub.billingCycle !== cycle;
            const pendingMatches =
              sub?.pendingChange?.plan === key &&
              sub?.pendingChange?.billingCycle === cycle;
            const upgrade =
              hasActiveSub && sub
                ? isUpgrade(sub.plan, sub.billingCycle, key, cycle)
                : true;
            return (
              <Card
                key={key}
                className={cn(
                  "relative flex flex-col",
                  isCurrent && "border-primary/50 shadow-md",
                )}
              >
                {isCurrent && (
                  <span className="absolute right-4 top-4 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
                    Current
                  </span>
                )}
                <CardHeader className="pb-3">
                  <CardTitle className="text-[1.15rem]">{plan.name}</CardTitle>
                  <CardDescription className="min-h-[32px] text-xs">
                    {plan.tagline}
                  </CardDescription>
                  <div className="pt-2">
                    <span className="font-display text-[2rem] font-normal leading-none tracking-[-0.02em] tabular-nums">
                      {formatNaira(price)}
                    </span>
                    <span className="ml-1 text-xs text-muted-foreground">
                      /{cycle === "yearly" ? "year" : "month"}
                    </span>
                    {cycle === "yearly" && (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {formatNaira(Math.round(price / 12))}/month · billed
                        yearly
                      </p>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-4 pt-0">
                  <div className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      {plan.seats}
                    </span>{" "}
                    seats included
                  </div>
                  <ul className="flex-1 space-y-1.5 text-xs">
                    {plan.features
                      .filter((f) => f !== "billing")
                      .map((f) => (
                        <li key={f} className="flex items-start gap-1.5">
                          <Check className="mt-0.5 h-3 w-3 shrink-0 text-status-resolved" />
                          <span>{FEATURE_LABELS[f] ?? f}</span>
                        </li>
                      ))}
                  </ul>
                  {canManage ? (
                    isCurrent ? (
                      <Button variant="outline" disabled className="w-full">
                        Current plan
                      </Button>
                    ) : pendingMatches ? (
                      <Button variant="outline" disabled className="w-full">
                        <Clock className="h-3.5 w-3.5" /> Scheduled for period
                        end
                      </Button>
                    ) : isCurrentPlanDifferentCycle ? (
                      <Button
                        variant={upgrade ? "brand" : "outline"}
                        className="w-full"
                        disabled={busy !== null}
                        onClick={() => changePlan(key, cycle)}
                      >
                        {busy === "change-plan" ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        ) : upgrade ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        Switch to {BILLING_CYCLE_LABELS[cycle].toLowerCase()}
                      </Button>
                    ) : !hasActiveSub ? (
                      <Button
                        variant="brand"
                        className="w-full"
                        disabled={busy !== null}
                        onClick={() => beginCheckout(key, cycle)}
                      >
                        <CreditCard className="h-3.5 w-3.5" /> Choose{" "}
                        {plan.name}
                      </Button>
                    ) : upgrade ? (
                      <Button
                        variant="brand"
                        className="w-full"
                        disabled={busy !== null}
                        onClick={() => changePlan(key, cycle)}
                      >
                        {busy === "change-plan" ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        )}
                        Upgrade to {plan.name}
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        className="w-full"
                        disabled={busy !== null}
                        onClick={() => changePlan(key, cycle)}
                      >
                        {busy === "change-plan" ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        Downgrade at period end
                      </Button>
                    )
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Ask a workspace admin to change plans.
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Invoices */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border/60 px-5 py-4">
          <div>
            <CardTitle className="text-base">Invoices</CardTitle>
            <CardDescription>
              Every charge, renewal and prorated plan change on this workspace.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="px-0 py-0">
          {summary.invoices.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted-foreground">
              No invoices yet. Your first invoice appears when you start a paid
              plan.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-5 py-2.5 font-semibold">Invoice</th>
                    <th className="px-3 py-2.5 font-semibold">Date</th>
                    <th className="px-3 py-2.5 font-semibold">Description</th>
                    <th className="px-3 py-2.5 text-right font-semibold">
                      Amount
                    </th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-5 py-2.5 text-right font-semibold">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {summary.invoices.map((inv) => (
                    <InvoiceRow
                      key={inv.id}
                      invoice={inv}
                      expanded={expandedInvoice?.id === inv.id}
                      detail={
                        expandedInvoice?.id === inv.id ? expandedInvoice : null
                      }
                      busy={busy === `invoice-${inv.id}`}
                      onToggle={() => toggleInvoice(inv)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function InvoiceRow({
  invoice,
  expanded,
  detail,
  busy,
  onToggle,
}: {
  invoice: InvoiceView;
  expanded: boolean;
  detail: InvoiceView | null;
  busy: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr className="border-b border-border/40 last:border-0 hover:bg-muted/20">
        <td className="px-5 py-3 font-mono text-xs font-semibold">
          {invoice.number}
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">
          {fmtDate(invoice.createdAt)}
        </td>
        <td className="max-w-[280px] truncate px-3 py-3 text-xs">
          {invoice.description ?? invoice.kind}
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold tabular-nums">
          {formatNaira(invoice.total)}
        </td>
        <td className="px-3 py-3">
          <StatusBadge status={invoice.status} />
        </td>
        <td className="px-5 py-3 text-right">
          <div className="inline-flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={onToggle}
              disabled={busy}
            >
              {busy ? (
                <CircleNotch className="h-3 w-3 animate-spin" />
              ) : expanded ? (
                "Hide"
              ) : (
                "View"
              )}
            </Button>
            <a
              href={`/api/billing/invoices/${invoice.id}/download`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
            >
              <DownloadSimple className="h-3 w-3" /> PDF/HTML
            </a>
          </div>
        </td>
      </tr>
      {expanded && detail && (
        <tr className="border-b border-border/40 bg-muted/20 last:border-0">
          <td colSpan={6} className="px-5 py-4">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  {detail.description ?? invoice.kind} ·{""}
                  {detail.periodStart
                    ? `${fmtDate(detail.periodStart)} → ${fmtDate(detail.periodEnd)}`
                    : ""}
                </span>
                <span className="text-muted-foreground">
                  Paid{" "}
                  {detail.amountPaid > 0
                    ? formatNaira(detail.amountPaid)
                    : formatNaira(0)}{" "}
                  of {formatNaira(detail.total)}
                </span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-border/70 bg-card">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/60 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                      <th className="px-3 py-2">Line item</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Unit</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(detail.items ?? []).map((item) => (
                      <tr
                        key={item.id}
                        className="border-b border-border/40 last:border-0"
                      >
                        <td className="px-3 py-2">{item.description}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {item.quantity}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {formatNaira(item.unitAmount)}
                        </td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          {formatNaira(item.amount)}
                        </td>
                      </tr>
                    ))}
                    {(detail.items ?? []).length === 0 && (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-3 py-3 text-muted-foreground"
                        >
                          No line items recorded.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {(detail.payments ?? []).length > 0 && (
                <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                  {(detail.payments ?? []).map((p) => (
                    <span
                      key={p.id}
                      className="rounded border border-border/70 bg-card px-2.5 py-1"
                    >
                      Attempt {p.attempt}: {p.status}
                      {p.failureReason ? ` - ${p.failureReason}` : ""} ·{" "}
                      {fmtDateTime(p.createdAt)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
