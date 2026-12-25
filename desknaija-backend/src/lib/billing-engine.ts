/**
 * Self-serve billing & subscription engine - pure helpers (no DB, no network).
 *
 * Reuses the platform plan catalogue (`platform-engine`) for pricing and seats
 * and adds the billing domain: billing cycles, proration quotes, invoice
 * numbering, card validation (never stores PAN/CVC), the dunning schedule and
 * subscription state transitions. All money is whole Nigerian Naira (NGN).
 */
import {
  PLANS,
  PLAN_KEYS,
  formatNaira,
  isPlanKey,
  planFor,
  type PlanKey,
} from "./platform-engine";

export { formatNaira };
export type { PlanKey };

/* -------------------------------------------------------------------------- */
/* Plans, cycles & pricing                                                    */
/* -------------------------------------------------------------------------- */

export type PaidPlanKey = "starter" | "pro" | "enterprise";
export const PAID_PLAN_KEYS: PaidPlanKey[] = ["starter", "pro", "enterprise"];

export function isPaidPlanKey(value: unknown): value is PaidPlanKey {
  return value === "starter" || value === "pro" || value === "enterprise";
}

export const BILLING_CYCLES = ["monthly", "yearly"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export function isBillingCycle(value: unknown): value is BillingCycle {
  return value === "monthly" || value === "yearly";
}

export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: "Monthly",
  yearly: "Yearly",
};

/** Yearly billing charges 10 months for 12 (2 months free). */
export const YEARLY_BILLED_MONTHS = 10;
export const YEARLY_TERM_MONTHS = 12;
export const YEARLY_SAVING_PERCENT = Math.round(
  (1 - YEARLY_BILLED_MONTHS / YEARLY_TERM_MONTHS) * 100,
);

/** Price in NGN for one billing cycle of the plan (0 for the trial). */
export function cyclePrice(plan: PlanKey, cycle: BillingCycle): number {
  const monthly = planFor(plan).priceNgnMonthly;
  if (cycle === "yearly") return monthly * YEARLY_BILLED_MONTHS;
  return monthly;
}

/** Monthly-equivalent value of a subscription price (for MRR reporting). */
export function monthlyRecurringFor(
  plan: PlanKey,
  cycle: BillingCycle,
): number {
  return cycle === "yearly"
    ? Math.round(cyclePrice(plan, cycle) / YEARLY_TERM_MONTHS)
    : cyclePrice(plan, cycle);
}

export function cycleSaving(plan: PlanKey, cycle: BillingCycle): number {
  if (cycle !== "yearly") return 0;
  return (
    planFor(plan).priceNgnMonthly * YEARLY_TERM_MONTHS - cyclePrice(plan, cycle)
  );
}

const PLAN_RANK: Record<PlanKey, number> = {
  free: 0,
  starter: 1,
  pro: 2,
  enterprise: 3,
};

export function planRank(plan: PlanKey): number {
  return PLAN_RANK[plan];
}

/* -------------------------------------------------------------------------- */
/* Dates                                                                      */
/* -------------------------------------------------------------------------- */

const DAY_MS = 24 * 60 * 60 * 1000;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Add calendar months, clamping the day to the target month's last day. */
export function addMonthsClamped(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  const targetMonth = d.getUTCMonth() + months;
  const targetYear = d.getUTCFullYear() + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(
    Date.UTC(targetYear, normalizedMonth + 1, 0),
  ).getUTCDate();
  d.setUTCFullYear(targetYear, normalizedMonth, Math.min(day, lastDay));
  return d;
}

/** End of a billing period that starts at `start`. */
export function nextPeriodEnd(start: Date, cycle: BillingCycle): Date {
  return addMonthsClamped(start, cycle === "yearly" ? YEARLY_TERM_MONTHS : 1);
}

export function daysBetween(from: Date, to: Date): number {
  return Math.ceil((to.getTime() - from.getTime()) / DAY_MS);
}

export function daysLeft(
  until: Date | string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!until) return null;
  const d = until instanceof Date ? until : new Date(until);
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, daysBetween(now, d));
}

/* -------------------------------------------------------------------------- */
/* Subscriptions, invoices & payments                                         */
/* -------------------------------------------------------------------------- */

export const SUBSCRIPTION_STATUSES = [
  "active",
  "past_due",
  "cancelled",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: "Active",
  past_due: "Past due",
  cancelled: "Cancelled",
};

export function isSubscriptionStatus(
  value: unknown,
): value is SubscriptionStatus {
  return (
    typeof value === "string" &&
    (SUBSCRIPTION_STATUSES as readonly string[]).includes(value)
  );
}

export const INVOICE_STATUSES = [
  "open",
  "paid",
  "void",
  "uncollectible",
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  open: "Open",
  paid: "Paid",
  void: "Void",
  uncollectible: "Uncollectible",
};

export function isInvoiceStatus(value: unknown): value is InvoiceStatus {
  return (
    typeof value === "string" &&
    (INVOICE_STATUSES as readonly string[]).includes(value)
  );
}

export const INVOICE_KINDS = ["subscription", "renewal", "proration"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = {
  subscription: "Subscription",
  renewal: "Renewal",
  proration: "Plan change",
};

export const PAYMENT_STATUSES = ["pending", "succeeded", "failed"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const CHECKOUT_STATUSES = [
  "pending",
  "completed",
  "expired",
  "failed",
  "cancelled",
] as const;
export type CheckoutStatus = (typeof CHECKOUT_STATUSES)[number];

export function isCheckoutStatus(value: unknown): value is CheckoutStatus {
  return (
    typeof value === "string" &&
    (CHECKOUT_STATUSES as readonly string[]).includes(value)
  );
}

export const CHECKOUT_TTL_MINUTES = 30;

/** Human invoice number `DN-YYYY-NNNNNN`. */
export function formatInvoiceNumber(year: number, sequence: number): string {
  return `DN-${year}-${String(Math.max(1, Math.floor(sequence))).padStart(6, "0")}`;
}

/* -------------------------------------------------------------------------- */
/* Proration & plan changes                                                   */
/* -------------------------------------------------------------------------- */

export type QuoteLine = {
  kind: "proration_credit" | "proration_charge";
  description: string;
  amount: number;
  periodStart: string;
  periodEnd: string;
};

export type PlanChangeQuote = {
  direction: "upgrade" | "downgrade" | "same";
  effectiveAt: "immediate" | "period_end";
  currentPlan: PlanKey;
  currentCycle: BillingCycle;
  newPlan: PlanKey;
  newCycle: BillingCycle;
  amountDue: number;
  lines: QuoteLine[];
};

export type PlanChangeInput = {
  currentPlan: PlanKey;
  currentCycle: BillingCycle;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  newPlan: PlanKey;
  newCycle: BillingCycle;
  at: Date;
};

function roundNaira(value: number): number {
  return Math.round(value);
}

/**
 * Quote a plan / billing-cycle change at `at`.
 *
 * Upgrades take effect immediately: the unused remainder of the current period
 * is credited and the new plan is charged for the same remaining period, with
 * the period end unchanged. Downgrades (and cycle shortenings such as yearly to
 * monthly) are scheduled for the end of the current period and cost nothing now.
 */
export function quotePlanChange(input: PlanChangeInput): PlanChangeQuote {
  const {
    currentPlan,
    currentCycle,
    currentPeriodStart,
    currentPeriodEnd,
    newPlan,
    newCycle,
    at,
  } = input;
  const base = {
    currentPlan,
    currentCycle,
    newPlan,
    newCycle,
    amountDue: 0,
    lines: [] as QuoteLine[],
  };
  if (currentPlan === newPlan && currentCycle === newCycle) {
    return { ...base, direction: "same", effectiveAt: "period_end" };
  }

  const newList = cyclePrice(newPlan, newCycle);
  const oldList = cyclePrice(currentPlan, currentCycle);
  const upgrade =
    planRank(newPlan) > planRank(currentPlan) ||
    (planRank(newPlan) === planRank(currentPlan) && newList > oldList);

  if (!upgrade) {
    return { ...base, direction: "downgrade", effectiveAt: "period_end" };
  }

  const totalMs = currentPeriodEnd.getTime() - currentPeriodStart.getTime();
  const remainingMs = Math.max(0, currentPeriodEnd.getTime() - at.getTime());
  const fraction = totalMs > 0 ? Math.min(1, remainingMs / totalMs) : 0;
  const periodStart = at.toISOString();
  const periodEnd = currentPeriodEnd.toISOString();

  const oldRemaining = roundNaira(
    cyclePrice(currentPlan, currentCycle) * fraction,
  );
  const newRemaining = roundNaira(newList * fraction);
  const net = newRemaining - oldRemaining;

  const lines: QuoteLine[] = [];
  if (net > 0) {
    if (oldRemaining > 0) {
      lines.push({
        kind: "proration_credit",
        description: `Unused ${planFor(currentPlan).name} time (${BILLING_CYCLE_LABELS[currentCycle].toLowerCase()})`,
        amount: -oldRemaining,
        periodStart,
        periodEnd,
      });
    }
    if (newRemaining > 0) {
      lines.push({
        kind: "proration_charge",
        description: `${planFor(newPlan).name} plan (${BILLING_CYCLE_LABELS[newCycle].toLowerCase()}) - remainder of current period`,
        amount: newRemaining,
        periodStart,
        periodEnd,
      });
    }
  }

  return {
    ...base,
    direction: "upgrade",
    effectiveAt: "immediate",
    amountDue: Math.max(0, net),
    lines,
  };
}

/* -------------------------------------------------------------------------- */
/* Dunning schedule                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Retry offsets in days after the initial failed renewal charge (day 0):
 * retry once on day 2, day 5 and day 8. After the third retry fails the
 * subscription is cancelled and the license suspended (grace ends day 10).
 */
export const DUNNING_RETRY_OFFSETS_DAYS = [2, 5, 8] as const;
export const DUNNING_GRACE_DAYS = 10;
export const MAX_DUNNING_ATTEMPTS = DUNNING_RETRY_OFFSETS_DAYS.length;

export type DunningState = {
  attempts: number;
  startedAt: Date;
  nextAttemptAt: Date | null;
  graceEndsAt: Date;
  exhausted: boolean;
};

/** State right after a renewal / invoice charge fails. */
export function startDunning(failedAt: Date): DunningState {
  return {
    attempts: 0,
    startedAt: failedAt,
    nextAttemptAt: nextDunningAttemptAt(failedAt, 0),
    graceEndsAt: addDays(failedAt, DUNNING_GRACE_DAYS),
    exhausted: false,
  };
}

/** When the next retry is due after `attempts` failed retries, or null when exhausted. */
export function nextDunningAttemptAt(
  startedAt: Date,
  attempts: number,
): Date | null {
  if (attempts >= DUNNING_RETRY_OFFSETS_DAYS.length) return null;
  return addDays(startedAt, DUNNING_RETRY_OFFSETS_DAYS[attempts]);
}

export function isDunningExhausted(attempts: number): boolean {
  return attempts >= DUNNING_RETRY_OFFSETS_DAYS.length;
}

/** Advance the dunning state after one more retry failed. */
export function advanceDunning(
  state: Pick<DunningState, "attempts" | "startedAt">,
): DunningState {
  const attempts = state.attempts + 1;
  const exhausted = isDunningExhausted(attempts);
  return {
    attempts,
    startedAt: state.startedAt,
    nextAttemptAt: exhausted
      ? null
      : nextDunningAttemptAt(state.startedAt, attempts),
    graceEndsAt: addDays(state.startedAt, DUNNING_GRACE_DAYS),
    exhausted,
  };
}

/** Whether a dunning retry should run now for a past-due subscription. */
export function isDunningDue(
  subscription: { dunningNextAttemptAt: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (!subscription.dunningNextAttemptAt) return false;
  const due =
    subscription.dunningNextAttemptAt instanceof Date
      ? subscription.dunningNextAttemptAt
      : new Date(subscription.dunningNextAttemptAt);
  return !Number.isNaN(due.getTime()) && due.getTime() <= now.getTime();
}

/* -------------------------------------------------------------------------- */
/* Cards (PCI: never persist PAN or CVC)                                      */
/* -------------------------------------------------------------------------- */

export type CardInput = {
  number: string;
  expMonth: number;
  expYear: number;
  cvc: string;
  cardholder?: string;
};

export function digitsOnly(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

export function luhnValid(digits: string): boolean {
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

export function cardBrandFor(number: string): string {
  const d = digitsOnly(number);
  if (/^4/.test(d)) return "Visa";
  if (/^(506|507|650)/.test(d)) return "Verve";
  if (/^(5[1-5]|2(2[2-9]|[3-6]|7[01]|720))/.test(d)) return "Mastercard";
  if (/^3[47]/.test(d)) return "Amex";
  return "Card";
}

/** Test card ending 0002 is declined by the mock provider (Stripe-style). */
export const MOCK_DECLINE_LAST4 = "0002";

export type Validation<T> =
  { ok: true; value: T } | { ok: false; error: string };

export function validateCardInput(
  raw: unknown,
  now: Date = new Date(),
): Validation<CardInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Card details are required" };
  }
  const input = raw as Record<string, unknown>;
  const number = digitsOnly(input.number);
  if (!number) return { ok: false, error: "Card number is required" };
  if (!luhnValid(number))
    return { ok: false, error: "Enter a valid card number" };

  const expMonthRaw = input.expMonth;
  const expYearRaw = input.expYear;
  const expMonth =
    typeof expMonthRaw === "number" ? expMonthRaw : Number(expMonthRaw);
  let expYear =
    typeof expYearRaw === "number" ? expYearRaw : Number(expYearRaw);
  if (!Number.isInteger(expMonth) || expMonth < 1 || expMonth > 12) {
    return { ok: false, error: "Expiry month must be 1-12" };
  }
  if (!Number.isInteger(expYear))
    return { ok: false, error: "Expiry year must be a four-digit year" };
  if (expYear < 100) expYear += 2000;
  if (expYear < 2000 || expYear > 2100)
    return { ok: false, error: "Expiry year must be a four-digit year" };
  const expiryEnd = new Date(Date.UTC(expYear, expMonth, 1)); // first instant after the expiry month
  if (expiryEnd.getTime() <= now.getTime()) {
    return { ok: false, error: "That card has expired" };
  }

  const cvc =
    typeof input.cvc === "string" || typeof input.cvc === "number"
      ? String(input.cvc)
      : "";
  if (!/^\d{3,4}$/.test(cvc))
    return { ok: false, error: "CVC must be 3 or 4 digits" };

  const cardholder =
    typeof input.cardholder === "string" && input.cardholder.trim()
      ? input.cardholder.trim().slice(0, 200)
      : undefined;
  return { ok: true, value: { number, expMonth, expYear, cvc, cardholder } };
}

export type CheckoutInput = {
  plan: PaidPlanKey;
  billingCycle: BillingCycle;
  card: CardInput;
  cardholder?: string;
};

export function validateCheckoutInput(
  raw: unknown,
  now: Date = new Date(),
): Validation<CheckoutInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid input" };
  }
  const input = raw as Record<string, unknown>;
  if (!isPaidPlanKey(input.plan)) {
    return {
      ok: false,
      error: "Choose a paid plan: starter, pro or enterprise",
    };
  }
  const billingCycle =
    input.billingCycle === undefined ? "monthly" : input.billingCycle;
  if (!isBillingCycle(billingCycle)) {
    return { ok: false, error: "Billing cycle must be monthly or yearly" };
  }
  const cardRaw = input.card ?? input.paymentMethod ?? input;
  const parsedCard = validateCardInput(cardRaw, now);
  if (!parsedCard.ok) return parsedCard;
  return {
    ok: true,
    value: {
      plan: input.plan,
      billingCycle,
      card: parsedCard.value,
      cardholder: parsedCard.value.cardholder,
    },
  };
}

export type PaymentMethodInput = {
  card: CardInput;
  makeDefault: boolean;
};

export function validatePaymentMethodInput(
  raw: unknown,
  now: Date = new Date(),
): Validation<PaymentMethodInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid input" };
  }
  const input = raw as Record<string, unknown>;
  const cardRaw = input.card ?? input;
  const parsedCard = validateCardInput(cardRaw, now);
  if (!parsedCard.ok) return parsedCard;
  return {
    ok: true,
    value: { card: parsedCard.value, makeDefault: input.makeDefault === true },
  };
}

export type PlanChangeRequestInput = {
  plan: PaidPlanKey;
  billingCycle: BillingCycle;
};

export function validatePlanChangeInput(
  raw: unknown,
): Validation<PlanChangeRequestInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid input" };
  }
  const input = raw as Record<string, unknown>;
  if (!isPaidPlanKey(input.plan)) {
    return { ok: false, error: "Plan must be starter, pro or enterprise" };
  }
  const billingCycle =
    input.billingCycle === undefined ? "monthly" : input.billingCycle;
  if (!isBillingCycle(billingCycle)) {
    return { ok: false, error: "Billing cycle must be monthly or yearly" };
  }
  return { ok: true, value: { plan: input.plan, billingCycle } };
}

/* -------------------------------------------------------------------------- */
/* Catalog helpers for UI                                                     */
/* -------------------------------------------------------------------------- */

/** True when the plan is in the paid catalogue (free is the trial). */
export function isTrialPlan(plan: string | null | undefined): boolean {
  return !isPaidPlanKey(plan);
}

export function paidPlanCatalog(): Array<{
  key: PaidPlanKey;
  name: string;
  tagline: string;
  monthly: number;
  yearly: number;
  seats: number;
  features: string[];
}> {
  return PAID_PLAN_KEYS.map((key) => {
    const def = PLANS[key];
    return {
      key,
      name: def.name,
      tagline: def.tagline,
      monthly: cyclePrice(key, "monthly"),
      yearly: cyclePrice(key, "yearly"),
      seats: def.seats,
      features: [...def.features],
    };
  });
}

export function planDisplayName(plan: string | null | undefined): string {
  return isPlanKey(plan) ? planFor(plan).name : planFor("free").name;
}
