/**
 * self-serve billing & subscription service.
 *
 * Ties the platform license engine (`tenant_licenses` + `tenants.plan` +
 * `tenants.settings.features`) to a full billing lifecycle:
 *   - checkout sessions with a tokenised payment method (provider-agnostic)
 *   - subscription activation, upgrades with proration, downgrades at period end
 *   - invoices + line items (subscription, renewal, proration) and payments
 *   - renewals, dunning retries, grace period, recovery or suspension
 *   - provider webhooks with signature verification + event idempotency
 *   - owner-console billing posture (MRR/ARR, subscriptions, outstanding)
 *
 * Every mutation writes a tenant audit row and mirrors lifecycle events into
 * the platform audit trail. Billing history is never hard-deleted.
 */
import { and, desc, eq, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingCheckoutSessions,
  billingCustomers,
  billingEvents,
  billingInvoiceItems,
  billingInvoices,
  billingPaymentMethods,
  billingPayments,
  billingSubscriptions,
  platformAuditLogs,
  tenantLicenses,
  tenants,
  type BillingCheckoutSession,
  type BillingInvoice,
  type BillingInvoiceItem,
  type BillingPayment,
  type BillingPaymentMethod,
  type BillingSubscription,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import {
  BILLING_CYCLE_LABELS,
  CHECKOUT_TTL_MINUTES,
  DUNNING_RETRY_OFFSETS_DAYS,
  MAX_DUNNING_ATTEMPTS,
  addDays,
  advanceDunning,
  cyclePrice,
  daysLeft,
  formatInvoiceNumber,
  isBillingCycle,
  isPaidPlanKey,
  monthlyRecurringFor,
  nextPeriodEnd,
  paidPlanCatalog,
  quotePlanChange,
  startDunning,
  validateCheckoutInput,
  validatePaymentMethodInput,
  validatePlanChangeInput,
  type BillingCycle,
  type CheckoutStatus,
  type InvoiceKind,
  type PaidPlanKey,
  type PaymentStatus,
  type PlanKey,
  type SubscriptionStatus,
} from "@/lib/billing-engine";
import {
  effectiveSeats,
  isPlanKey,
  licenseStatus,
  planFor,
  type LicenseStatus,
} from "@/lib/platform-engine";
import { getBillingProvider, mockPaymentRef } from "@/lib/billing-provider";
import {
  createLicenseForTenant,
  countActiveStaff,
  getTenantLicense,
  syncTenantPlan,
} from "./licenses";
import { ServiceError } from "./errors";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BillingActor = {
  userId: string;
  name: string;
  email?: string | null;
};

type AuditActor = BillingActor | null;

/* -------------------------------------------------------------------------- */
/* Serialisers                                                                */
/* -------------------------------------------------------------------------- */

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function resolvePlan(value: string | null | undefined): PlanKey {
  return isPlanKey(value) ? value : "free";
}

function resolveCycle(value: string | null | undefined): BillingCycle {
  return isBillingCycle(value) ? value : "monthly";
}

export type PaymentMethodView = {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  cardholder: string | null;
  isDefault: boolean;
  provider: string;
  createdAt: string;
};

export type InvoiceItemView = {
  id: string;
  description: string;
  quantity: number;
  unitAmount: number;
  amount: number;
  kind: string;
  periodStart: string | null;
  periodEnd: string | null;
};

export type PaymentView = {
  id: string;
  invoiceId: string | null;
  amount: number;
  status: PaymentStatus;
  provider: string;
  providerRef: string | null;
  failureReason: string | null;
  attempt: number;
  createdAt: string;
};

export type InvoiceView = {
  id: string;
  tenantId: string;
  subscriptionId: string | null;
  number: string;
  status: "open" | "paid" | "void" | "uncollectible";
  kind: InvoiceKind;
  currency: string;
  subtotal: number;
  total: number;
  amountPaid: number;
  amountDue: number;
  periodStart: string | null;
  periodEnd: string | null;
  dueAt: string | null;
  paidAt: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  items?: InvoiceItemView[];
  payments?: PaymentView[];
};

export type SubscriptionView = {
  id: string;
  tenantId: string;
  plan: PlanKey;
  planName: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  statusLabel: string;
  priceNgn: number;
  monthlyRecurringNgn: number;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  pendingPlan: PlanKey | null;
  pendingPlanName: string | null;
  pendingBillingCycle: BillingCycle | null;
  pendingChange: {
    plan: PlanKey;
    planName: string;
    billingCycle: BillingCycle;
  } | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  dunningAttempts: number;
  dunningStartedAt: string | null;
  dunningNextAttemptAt: string | null;
  graceEndsAt: string | null;
  lastPaymentAt: string | null;
  lastInvoiceId: string | null;
  provider: string;
  createdAt: string;
  updatedAt: string;
};

export type CheckoutSessionView = {
  id: string;
  tenantId: string;
  plan: PaidPlanKey;
  planName: string;
  billingCycle: BillingCycle;
  amount: number;
  status: CheckoutStatus;
  cardBrand: string | null;
  cardLast4: string | null;
  expiresAt: string;
  completedAt: string | null;
  subscriptionId: string | null;
  invoiceId: string | null;
  lastError: string | null;
  checkoutUrl: string;
  createdAt: string;
};

export type DunningView = {
  active: boolean;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  graceEndsAt: string | null;
  openInvoiceId: string | null;
};

export type BillingSummary = {
  tenant: { id: string; name: string; slug: string };
  currency: "NGN";
  provider: string;
  plan: PlanKey;
  planName: string;
  license: {
    status: string;
    effectiveStatus: string;
    blocked: boolean;
    seats: number | null;
    effectiveSeats: number;
    expiresAt: string | null;
    licenseKey: string;
  };
  usage: { staff: number; seats: number };
  subscription: SubscriptionView | null;
  trial: { active: boolean; endsAt: string | null; daysLeft: number | null };
  dunning: DunningView;
  pendingChange: {
    plan: PlanKey;
    planName: string;
    billingCycle: BillingCycle;
  } | null;
  invoices: InvoiceView[];
  paymentMethods: PaymentMethodView[];
  plans: ReturnType<typeof paidPlanCatalog>;
  serverTime: string;
};

function serializePaymentMethod(m: BillingPaymentMethod): PaymentMethodView {
  return {
    id: m.id,
    brand: m.brand,
    last4: m.last4,
    expMonth: m.expMonth,
    expYear: m.expYear,
    cardholder: m.cardholder ?? null,
    isDefault: m.isDefault,
    provider: m.provider,
    createdAt: new Date(m.createdAt).toISOString(),
  };
}

function serializeInvoice(inv: BillingInvoice): InvoiceView {
  return {
    id: inv.id,
    tenantId: inv.tenantId,
    subscriptionId: inv.subscriptionId ?? null,
    number: inv.number,
    status: inv.status as InvoiceView["status"],
    kind: inv.kind as InvoiceKind,
    currency: inv.currency,
    subtotal: inv.subtotal,
    total: inv.total,
    amountPaid: inv.amountPaid,
    amountDue: Math.max(0, inv.total - inv.amountPaid),
    periodStart: iso(inv.periodStart),
    periodEnd: iso(inv.periodEnd),
    dueAt: iso(inv.dueAt),
    paidAt: iso(inv.paidAt),
    description: inv.description ?? null,
    createdAt: new Date(inv.createdAt).toISOString(),
    updatedAt: new Date(inv.updatedAt).toISOString(),
  };
}

function serializeInvoiceItem(i: BillingInvoiceItem): InvoiceItemView {
  return {
    id: i.id,
    description: i.description,
    quantity: i.quantity,
    unitAmount: i.unitAmount,
    amount: i.amount,
    kind: i.kind,
    periodStart: iso(i.periodStart),
    periodEnd: iso(i.periodEnd),
  };
}

function serializePayment(p: BillingPayment): PaymentView {
  return {
    id: p.id,
    invoiceId: p.invoiceId ?? null,
    amount: p.amount,
    status: p.status as PaymentStatus,
    provider: p.provider,
    providerRef: p.providerRef ?? null,
    failureReason: p.failureReason ?? null,
    attempt: p.attempt,
    createdAt: new Date(p.createdAt).toISOString(),
  };
}

function serializeSubscription(sub: BillingSubscription): SubscriptionView {
  const plan = resolvePlan(sub.plan);
  const cycle = resolveCycle(sub.billingCycle);
  const pendingPlan = isPlanKey(sub.pendingPlan) ? sub.pendingPlan : null;
  const pendingCycle = isBillingCycle(sub.pendingBillingCycle)
    ? sub.pendingBillingCycle
    : null;
  return {
    id: sub.id,
    tenantId: sub.tenantId,
    plan,
    planName: planFor(plan).name,
    billingCycle: cycle,
    status: sub.status as SubscriptionStatus,
    statusLabel:
      sub.status === "active"
        ? "Active"
        : sub.status === "past_due"
          ? "Past due"
          : "Cancelled",
    priceNgn: sub.priceNgn,
    monthlyRecurringNgn:
      sub.priceNgn > 0
        ? cycle === "yearly"
          ? Math.round(sub.priceNgn / 12)
          : sub.priceNgn
        : monthlyRecurringFor(plan, cycle),
    currentPeriodStart: new Date(sub.currentPeriodStart).toISOString(),
    currentPeriodEnd: new Date(sub.currentPeriodEnd).toISOString(),
    pendingPlan,
    pendingPlanName: pendingPlan ? planFor(pendingPlan).name : null,
    pendingBillingCycle: pendingCycle,
    pendingChange:
      pendingPlan || pendingCycle
        ? {
            plan: pendingPlan ?? plan,
            planName: pendingPlan
              ? planFor(pendingPlan).name
              : planFor(plan).name,
            billingCycle: pendingCycle ?? cycle,
          }
        : null,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    cancelledAt: iso(sub.cancelledAt),
    dunningAttempts: sub.dunningAttempts,
    dunningStartedAt: iso(sub.dunningStartedAt),
    dunningNextAttemptAt: iso(sub.dunningNextAttemptAt),
    graceEndsAt: iso(sub.graceEndsAt),
    lastPaymentAt: iso(sub.lastPaymentAt),
    lastInvoiceId: sub.lastInvoiceId ?? null,
    provider: sub.provider,
    createdAt: new Date(sub.createdAt).toISOString(),
    updatedAt: new Date(sub.updatedAt).toISOString(),
  };
}

function serializeCheckout(s: BillingCheckoutSession): CheckoutSessionView {
  const plan = resolvePlan(s.plan);
  return {
    id: s.id,
    tenantId: s.tenantId,
    plan: (isPaidPlanKey(plan) ? plan : "starter") as PaidPlanKey,
    planName: planFor(plan).name,
    billingCycle: resolveCycle(s.billingCycle),
    amount: s.amount,
    status: s.status as CheckoutStatus,
    cardBrand: s.cardBrand ?? null,
    cardLast4: s.cardLast4 ?? null,
    expiresAt: new Date(s.expiresAt).toISOString(),
    completedAt: iso(s.completedAt),
    subscriptionId: s.subscriptionId ?? null,
    invoiceId: s.invoiceId ?? null,
    lastError: s.lastError ?? null,
    checkoutUrl: `/dashboard/billing?checkout=${s.id}`,
    createdAt: new Date(s.createdAt).toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* Audit helpers                                                               */
/* -------------------------------------------------------------------------- */

async function writeTenantBillingAudit(
  tenantId: string,
  actor: AuditActor,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown>,
): Promise<void> {
  await writeAudit({
    tenantId,
    actorId: actor?.userId ?? null,
    actorName: actor?.name ?? "Billing",
    action,
    entityType,
    entityId,
    details,
  });
}

async function writePlatformBillingAudit(
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown>,
  actorName = "Billing",
): Promise<void> {
  try {
    await db.insert(platformAuditLogs).values({
      actorOwnerId: null,
      actorName,
      action,
      entityType,
      entityId,
      details,
    });
  } catch (err) {
    console.error("platform billing audit write failed", action, err);
  }
}

/* -------------------------------------------------------------------------- */
/* Lookups & DB helpers                                                       */
/* -------------------------------------------------------------------------- */

async function getSubscriptionRow(
  tenantId: string,
): Promise<BillingSubscription | null> {
  const [row] = await db
    .select()
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.tenantId, tenantId))
    .limit(1);
  return row ?? null;
}

async function getPaymentMethodRows(
  tenantId: string,
  activeOnly = true,
): Promise<BillingPaymentMethod[]> {
  const where = activeOnly
    ? and(
        eq(billingPaymentMethods.tenantId, tenantId),
        eq(billingPaymentMethods.isActive, true),
      )
    : eq(billingPaymentMethods.tenantId, tenantId);
  return db
    .select()
    .from(billingPaymentMethods)
    .where(where)
    .orderBy(
      desc(billingPaymentMethods.isDefault),
      desc(billingPaymentMethods.createdAt),
    );
}

async function getDefaultPaymentMethod(
  tenantId: string,
): Promise<BillingPaymentMethod | null> {
  const rows = await getPaymentMethodRows(tenantId, true);
  return rows.find((r) => r.isDefault) ?? rows[0] ?? null;
}

async function nextInvoiceNumber(now: Date): Promise<string> {
  const year = now.getUTCFullYear();
  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(billingInvoices)
    .where(sql`${billingInvoices.number} like ${`DN-${year}-%`}`);
  let seq = Number(countRow?.count ?? 0);
  for (let i = 0; i < 2000; i++) {
    seq += 1;
    const number = formatInvoiceNumber(year, seq);
    const [exists] = await db
      .select({ id: billingInvoices.id })
      .from(billingInvoices)
      .where(eq(billingInvoices.number, number))
      .limit(1);
    if (!exists) return number;
  }
  return `DN-${year}-${Date.now()}`;
}

async function ensureTenantLicense(tenantId: string, plan: PlanKey, now: Date) {
  const existing = await getTenantLicense(tenantId);
  if (existing) return existing;
  return createLicenseForTenant({
    tenantId,
    plan,
    status: "active",
    expiresAt: null,
    now,
  });
}

async function applyLicensePlan(params: {
  tenantId: string;
  plan: PlanKey;
  status: LicenseStatus;
  expiresAt: Date | null;
  resetSeats?: boolean;
  notes?: string | null;
  now: Date;
}): Promise<void> {
  const license = await ensureTenantLicense(
    params.tenantId,
    params.plan,
    params.now,
  );
  const patch: Record<string, unknown> = {
    plan: params.plan,
    status: params.status,
    expiresAt: params.expiresAt,
    updatedAt: params.now,
  };
  if (params.resetSeats) patch.seats = null;
  if (params.notes !== undefined) patch.notes = params.notes;
  await db
    .update(tenantLicenses)
    .set(patch)
    .where(eq(tenantLicenses.id, license.id));
  await syncTenantPlan(params.tenantId, params.plan);
}

type ChargeAttempt =
  | { ok: true; providerRef: string; paymentId: string | null }
  | {
      ok: false;
      providerRef: string | null;
      failureReason: string;
      paymentId: string | null;
    };

async function chargeWithDefaultMethod(
  tenantId: string,
  input: {
    amount: number;
    reference: string;
    description?: string;
    attempt: number;
    invoiceId?: string | null;
    subscriptionId?: string | null;
    now: Date;
  },
): Promise<ChargeAttempt> {
  const method = await getDefaultPaymentMethod(tenantId);
  const provider = getBillingProvider();
  const result = method
    ? provider.charge({
        amount: input.amount,
        currency: "NGN",
        providerPaymentRef: method.providerRef,
        last4: method.last4,
        reference: input.reference,
        description: input.description,
      })
    : {
        ok: false as const,
        providerRef: null,
        failureReason: "No payment method on file",
      };

  const [payment] = await db
    .insert(billingPayments)
    .values({
      tenantId,
      invoiceId: input.invoiceId ?? null,
      subscriptionId: input.subscriptionId ?? null,
      amount: input.amount,
      status: result.ok ? "succeeded" : "failed",
      provider: provider.key,
      providerRef: result.providerRef,
      failureReason: result.ok ? null : result.failureReason,
      attempt: input.attempt,
    })
    .returning({ id: billingPayments.id });

  if (result.ok) {
    return { ok: true, providerRef: result.providerRef, paymentId: payment.id };
  }
  return {
    ok: false,
    providerRef: result.providerRef,
    failureReason: result.failureReason,
    paymentId: payment.id,
  };
}

async function ensureCustomer(
  tenantId: string,
  name: string,
  email?: string | null,
): Promise<void> {
  const provider = getBillingProvider();
  const [existing] = await db
    .select()
    .from(billingCustomers)
    .where(eq(billingCustomers.tenantId, tenantId))
    .limit(1);
  const now = new Date();
  if (existing) {
    await db
      .update(billingCustomers)
      .set({
        name: name || existing.name,
        email: email || existing.email,
        updatedAt: now,
      })
      .where(eq(billingCustomers.id, existing.id));
    return;
  }
  await db.insert(billingCustomers).values({
    tenantId,
    name,
    email: email ?? null,
    provider: provider.key,
    providerRef: mockPaymentRef("cus"),
  });
}

/* -------------------------------------------------------------------------- */
/* Read: tenant summary, invoices, payment methods                            */
/* -------------------------------------------------------------------------- */

export async function getBillingSummary(
  tenantId: string,
  now: Date = new Date(),
  preloadedTenant?: typeof tenants.$inferSelect,
): Promise<BillingSummary> {
  // Every read below only needs tenantId, so run them as one batch instead of
  // waiting on the tenant row first (saves a full round trip per page view).
  const [tenantRow, license, subscription, methods, invoices, staff] =
    await Promise.all([
      preloadedTenant
        ? Promise.resolve(preloadedTenant)
        : db
            .select()
            .from(tenants)
            .where(eq(tenants.id, tenantId))
            .limit(1)
            .then((rows) => rows[0]),
      getTenantLicense(tenantId),
      getSubscriptionRow(tenantId),
      getPaymentMethodRows(tenantId, true),
      db
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.tenantId, tenantId))
        .orderBy(desc(billingInvoices.createdAt))
        .limit(12),
      countActiveStaff(tenantId),
    ]);
  if (!tenantRow) throw new ServiceError(404, "Workspace not found");

  const plan = resolvePlan(license?.plan ?? tenantRow.plan);
  const state = license
    ? licenseStatus(license, now)
    : licenseStatus({ status: "active", expiresAt: null }, now);
  const effectiveSeatCount = license
    ? effectiveSeats(license)
    : planFor(plan).seats;
  const subView = subscription ? serializeSubscription(subscription) : null;

  let openInvoiceId: string | null = null;
  if (subscription && subscription.status === "past_due") {
    const [open] = await db
      .select({ id: billingInvoices.id })
      .from(billingInvoices)
      .where(
        and(
          eq(billingInvoices.tenantId, tenantId),
          eq(billingInvoices.status, "open"),
        ),
      )
      .orderBy(desc(billingInvoices.createdAt))
      .limit(1);
    openInvoiceId = open?.id ?? null;
  }

  const trialActive =
    !subView &&
    Boolean(
      license &&
      license.status === "trialing" &&
      (!license.expiresAt ||
        new Date(license.expiresAt).getTime() > now.getTime()),
    );

  return {
    tenant: { id: tenantRow.id, name: tenantRow.name, slug: tenantRow.slug },
    currency: "NGN",
    provider: getBillingProvider().key,
    plan,
    planName: planFor(plan).name,
    license: {
      status: license?.status ?? "active",
      effectiveStatus: state.status,
      blocked: state.blocked,
      seats: license?.seats ?? null,
      effectiveSeats: effectiveSeatCount,
      expiresAt: iso(license?.expiresAt),
      licenseKey: license?.licenseKey ?? "",
    },
    usage: { staff, seats: effectiveSeatCount },
    subscription: subView,
    trial: {
      active: trialActive,
      endsAt: trialActive ? iso(license?.expiresAt) : null,
      daysLeft: trialActive ? daysLeft(license?.expiresAt, now) : null,
    },
    dunning: {
      active: subscription?.status === "past_due",
      attempts: subscription?.dunningAttempts ?? 0,
      maxAttempts: MAX_DUNNING_ATTEMPTS,
      nextAttemptAt: iso(subscription?.dunningNextAttemptAt),
      graceEndsAt: iso(subscription?.graceEndsAt),
      openInvoiceId,
    },
    pendingChange: subView?.pendingPlan
      ? {
          plan: subView.pendingPlan,
          planName:
            subView.pendingPlanName ?? planFor(subView.pendingPlan).name,
          billingCycle: subView.pendingBillingCycle ?? subView.billingCycle,
        }
      : null,
    invoices: invoices.map(serializeInvoice),
    paymentMethods: methods.map(serializePaymentMethod),
    plans: paidPlanCatalog(),
    serverTime: now.toISOString(),
  };
}

export async function listInvoices(
  tenantId: string,
  limit = 50,
): Promise<InvoiceView[]> {
  const bounded = Math.min(Math.max(Math.floor(limit), 1), 200);
  const rows = await db
    .select()
    .from(billingInvoices)
    .where(eq(billingInvoices.tenantId, tenantId))
    .orderBy(desc(billingInvoices.createdAt))
    .limit(bounded);
  return rows.map(serializeInvoice);
}

export async function getInvoiceDetail(
  tenantId: string,
  invoiceId: string,
): Promise<InvoiceView> {
  if (!UUID_RE.test(invoiceId))
    throw new ServiceError(404, "Invoice not found");
  const [invoice] = await db
    .select()
    .from(billingInvoices)
    .where(
      and(
        eq(billingInvoices.id, invoiceId),
        eq(billingInvoices.tenantId, tenantId),
      ),
    )
    .limit(1);
  if (!invoice) throw new ServiceError(404, "Invoice not found");
  const [items, payments] = await Promise.all([
    db
      .select()
      .from(billingInvoiceItems)
      .where(eq(billingInvoiceItems.invoiceId, invoice.id))
      .orderBy(billingInvoiceItems.createdAt),
    db
      .select()
      .from(billingPayments)
      .where(eq(billingPayments.invoiceId, invoice.id))
      .orderBy(desc(billingPayments.createdAt)),
  ]);
  return {
    ...serializeInvoice(invoice),
    items: items.map(serializeInvoiceItem),
    payments: payments.map(serializePayment),
  };
}

export async function addPaymentMethod(
  actor: BillingActor,
  tenantId: string,
  body: unknown,
  now: Date = new Date(),
): Promise<PaymentMethodView[]> {
  const parsed = validatePaymentMethodInput(body, now);
  if (!parsed.ok) throw new ServiceError(400, parsed.error);
  const provider = getBillingProvider();
  const tokenized = provider.tokenizeCard(parsed.value.card);
  const existing = await getPaymentMethodRows(tenantId, true);
  const makeDefault = parsed.value.makeDefault || existing.length === 0;

  if (makeDefault) {
    await db
      .update(billingPaymentMethods)
      .set({ isDefault: false, updatedAt: now })
      .where(
        and(
          eq(billingPaymentMethods.tenantId, tenantId),
          eq(billingPaymentMethods.isDefault, true),
        ),
      );
  }

  await db.insert(billingPaymentMethods).values({
    tenantId,
    brand: tokenized.brand,
    last4: tokenized.last4,
    expMonth: tokenized.expMonth,
    expYear: tokenized.expYear,
    cardholder: parsed.value.card.cardholder ?? null,
    provider: provider.key,
    providerRef: tokenized.providerRef,
    isDefault: makeDefault,
    isActive: true,
  });

  await writeTenantBillingAudit(
    tenantId,
    actor,
    "billing.payment_method.added",
    "billing_payment_method",
    null,
    {
      brand: tokenized.brand,
      last4: tokenized.last4,
      makeDefault,
    },
  );

  return (await getPaymentMethodRows(tenantId, true)).map(
    serializePaymentMethod,
  );
}

export async function removePaymentMethod(
  actor: BillingActor,
  tenantId: string,
  methodId: string,
  now: Date = new Date(),
): Promise<PaymentMethodView[]> {
  if (!UUID_RE.test(methodId))
    throw new ServiceError(404, "Payment method not found");
  const [method] = await db
    .select()
    .from(billingPaymentMethods)
    .where(
      and(
        eq(billingPaymentMethods.id, methodId),
        eq(billingPaymentMethods.tenantId, tenantId),
        eq(billingPaymentMethods.isActive, true),
      ),
    )
    .limit(1);
  if (!method) throw new ServiceError(404, "Payment method not found");

  await db
    .update(billingPaymentMethods)
    .set({ isActive: false, isDefault: false, updatedAt: now })
    .where(eq(billingPaymentMethods.id, method.id));

  if (method.isDefault) {
    const remaining = await getPaymentMethodRows(tenantId, true);
    if (remaining[0]) {
      await db
        .update(billingPaymentMethods)
        .set({ isDefault: true, updatedAt: now })
        .where(eq(billingPaymentMethods.id, remaining[0].id));
    }
  }

  await writeTenantBillingAudit(
    tenantId,
    actor,
    "billing.payment_method.removed",
    "billing_payment_method",
    method.id,
    {
      brand: method.brand,
      last4: method.last4,
    },
  );
  return (await getPaymentMethodRows(tenantId, true)).map(
    serializePaymentMethod,
  );
}

/* -------------------------------------------------------------------------- */
/* Checkout                                                                   */
/* -------------------------------------------------------------------------- */

export async function createCheckout(
  actor: BillingActor,
  tenantId: string,
  body: unknown,
  now: Date = new Date(),
): Promise<CheckoutSessionView> {
  const parsed = validateCheckoutInput(body, now);
  if (!parsed.ok) throw new ServiceError(400, parsed.error);
  const v = parsed.value;

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");

  const existingSub = await getSubscriptionRow(tenantId);
  if (existingSub && existingSub.status !== "cancelled") {
    throw new ServiceError(
      409,
      "A subscription already exists for this workspace - change plan or manage billing instead",
    );
  }

  const provider = getBillingProvider();
  const tokenized = provider.tokenizeCard(v.card);
  const amount = cyclePrice(v.plan, v.billingCycle);
  const expiresAt = new Date(now.getTime() + CHECKOUT_TTL_MINUTES * 60_000);

  const [session] = await db
    .insert(billingCheckoutSessions)
    .values({
      tenantId,
      plan: v.plan,
      billingCycle: v.billingCycle,
      amount,
      status: "pending",
      provider: provider.key,
      providerRef: mockPaymentRef("cs"),
      providerPaymentRef: tokenized.providerRef,
      cardBrand: tokenized.brand,
      cardLast4: tokenized.last4,
      cardExpMonth: tokenized.expMonth,
      cardExpYear: tokenized.expYear,
      cardholder: v.cardholder ?? null,
      expiresAt,
    })
    .returning();

  await writeTenantBillingAudit(
    tenantId,
    actor,
    "billing.checkout.created",
    "billing_checkout",
    session.id,
    {
      plan: v.plan,
      billingCycle: v.billingCycle,
      amount,
      cardBrand: tokenized.brand,
      cardLast4: tokenized.last4,
    },
  );
  return serializeCheckout(session);
}

export async function getCheckoutSession(
  tenantId: string,
  sessionId: string,
): Promise<CheckoutSessionView> {
  if (!UUID_RE.test(sessionId))
    throw new ServiceError(404, "Checkout session not found");
  const [session] = await db
    .select()
    .from(billingCheckoutSessions)
    .where(
      and(
        eq(billingCheckoutSessions.id, sessionId),
        eq(billingCheckoutSessions.tenantId, tenantId),
      ),
    )
    .limit(1);
  if (!session) throw new ServiceError(404, "Checkout session not found");
  return serializeCheckout(session);
}

async function completeCheckoutInternal(
  actor: AuditActor,
  tenantId: string,
  sessionId: string,
  now: Date,
): Promise<BillingSummary> {
  if (!UUID_RE.test(sessionId))
    throw new ServiceError(404, "Checkout session not found");
  const [session] = await db
    .select()
    .from(billingCheckoutSessions)
    .where(
      and(
        eq(billingCheckoutSessions.id, sessionId),
        eq(billingCheckoutSessions.tenantId, tenantId),
      ),
    )
    .limit(1);
  if (!session) throw new ServiceError(404, "Checkout session not found");
  if (session.status === "completed") return getBillingSummary(tenantId, now);
  if (session.status === "cancelled")
    throw new ServiceError(409, "Checkout session was cancelled");
  if (session.status === "failed")
    throw new ServiceError(
      409,
      "Checkout failed - start a new checkout with another card",
    );
  const expiresAt = new Date(session.expiresAt);
  if (now.getTime() > expiresAt.getTime()) {
    await db
      .update(billingCheckoutSessions)
      .set({ status: "expired", updatedAt: now })
      .where(eq(billingCheckoutSessions.id, session.id));
    throw new ServiceError(
      410,
      "Checkout session expired - start a new checkout",
    );
  }

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");

  const existingSub = await getSubscriptionRow(tenantId);
  if (existingSub && existingSub.status !== "cancelled") {
    throw new ServiceError(
      409,
      "A subscription already exists for this workspace",
    );
  }

  const plan = resolvePlan(session.plan);
  if (!isPaidPlanKey(plan))
    throw new ServiceError(400, "Checkout session has an invalid plan");
  const cycle = resolveCycle(session.billingCycle);
  const provider = getBillingProvider();
  const price = session.amount;
  const charge = provider.charge({
    amount: price,
    currency: "NGN",
    providerPaymentRef: session.providerPaymentRef ?? "",
    last4: session.cardLast4 ?? "",
    reference: `checkout:${session.id}`,
    description: `${planFor(plan).name} plan - ${BILLING_CYCLE_LABELS[cycle]} subscription`,
  });

  if (!charge.ok) {
    await db
      .update(billingCheckoutSessions)
      .set({
        status: "failed",
        lastError: charge.failureReason,
        updatedAt: now,
      })
      .where(eq(billingCheckoutSessions.id, session.id));
    await db.insert(billingPayments).values({
      tenantId,
      invoiceId: null,
      subscriptionId: null,
      amount: price,
      status: "failed",
      provider: provider.key,
      providerRef: charge.providerRef,
      failureReason: charge.failureReason,
      attempt: 1,
    });
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.checkout.failed",
      "billing_checkout",
      session.id,
      {
        plan,
        billingCycle: cycle,
        amount: price,
        failureReason: charge.failureReason,
        cardLast4: session.cardLast4,
      },
    );
    await writePlatformBillingAudit(
      "platform.billing.checkout_failed",
      "tenant",
      tenantId,
      {
        tenantName: tenant.name,
        plan,
        billingCycle: cycle,
        failureReason: charge.failureReason,
      },
      actor?.name ?? "Billing",
    );
    throw new ServiceError(402, `Payment failed: ${charge.failureReason}`);
  }

  const periodStart = now;
  const periodEnd = nextPeriodEnd(periodStart, cycle);
  const providerRef = existingSub?.providerRef || mockPaymentRef("sub");
  let sub: BillingSubscription;
  if (existingSub) {
    const [updated] = await db
      .update(billingSubscriptions)
      .set({
        plan,
        billingCycle: cycle,
        status: "active",
        priceNgn: price,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        pendingPlan: null,
        pendingBillingCycle: null,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        dunningAttempts: 0,
        dunningStartedAt: null,
        dunningNextAttemptAt: null,
        graceEndsAt: null,
        lastPaymentAt: now,
        provider: provider.key,
        providerRef,
        updatedAt: now,
      })
      .where(eq(billingSubscriptions.id, existingSub.id))
      .returning();
    sub = updated;
  } else {
    const [created] = await db
      .insert(billingSubscriptions)
      .values({
        tenantId,
        plan,
        billingCycle: cycle,
        status: "active",
        priceNgn: price,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        lastPaymentAt: now,
        provider: provider.key,
        providerRef,
      })
      .returning();
    sub = created;
  }

  const number = await nextInvoiceNumber(now);
  const [invoice] = await db
    .insert(billingInvoices)
    .values({
      tenantId,
      subscriptionId: sub.id,
      number,
      status: "paid",
      kind: "subscription",
      currency: "NGN",
      subtotal: price,
      total: price,
      amountPaid: price,
      periodStart,
      periodEnd,
      dueAt: now,
      paidAt: now,
      description: `${planFor(plan).name} plan - ${BILLING_CYCLE_LABELS[cycle]} subscription`,
      provider: provider.key,
      providerRef: charge.providerRef,
    })
    .returning();
  await db.insert(billingInvoiceItems).values({
    invoiceId: invoice.id,
    tenantId,
    description: `${planFor(plan).name} plan - ${BILLING_CYCLE_LABELS[cycle].toLowerCase()} billing cycle`,
    quantity: 1,
    unitAmount: price,
    amount: price,
    kind: "plan",
    periodStart,
    periodEnd,
  });
  await db.insert(billingPayments).values({
    tenantId,
    invoiceId: invoice.id,
    subscriptionId: sub.id,
    amount: price,
    status: "succeeded",
    provider: provider.key,
    providerRef: charge.providerRef,
    attempt: 1,
  });
  await db
    .update(billingSubscriptions)
    .set({ lastInvoiceId: invoice.id, updatedAt: now })
    .where(eq(billingSubscriptions.id, sub.id));
  await db
    .update(billingCheckoutSessions)
    .set({
      status: "completed",
      completedAt: now,
      subscriptionId: sub.id,
      invoiceId: invoice.id,
      lastError: null,
      updatedAt: now,
    })
    .where(eq(billingCheckoutSessions.id, session.id));

  // Save the tokenised card as the default payment method.
  await db
    .update(billingPaymentMethods)
    .set({ isDefault: false, updatedAt: now })
    .where(
      and(
        eq(billingPaymentMethods.tenantId, tenantId),
        eq(billingPaymentMethods.isDefault, true),
      ),
    );
  await db.insert(billingPaymentMethods).values({
    tenantId,
    brand: session.cardBrand ?? "Card",
    last4: session.cardLast4 ?? "0000",
    expMonth: session.cardExpMonth ?? 12,
    expYear: session.cardExpYear ?? 2099,
    cardholder: session.cardholder ?? null,
    provider: provider.key,
    providerRef: session.providerPaymentRef ?? charge.providerRef,
    isDefault: true,
    isActive: true,
  });

  await ensureCustomer(tenantId, tenant.name, actor?.email ?? null);
  await applyLicensePlan({
    tenantId,
    plan,
    status: "active",
    expiresAt: periodEnd,
    resetSeats: true,
    now,
  });

  await writeTenantBillingAudit(
    tenantId,
    actor,
    "billing.checkout.completed",
    "billing_subscription",
    sub.id,
    {
      plan,
      billingCycle: cycle,
      amount: price,
      invoiceNumber: invoice.number,
      periodEnd: periodEnd.toISOString(),
    },
  );
  await writePlatformBillingAudit(
    "platform.billing.subscription_started",
    "tenant",
    tenantId,
    {
      tenantName: tenant.name,
      plan,
      billingCycle: cycle,
      amount: price,
      mrrNgn: cycle === "yearly" ? Math.round(price / 12) : price,
    },
    actor?.name ?? "Billing",
  );

  return getBillingSummary(tenantId, now);
}

export async function confirmCheckout(
  actor: BillingActor,
  tenantId: string,
  sessionId: string,
  now: Date = new Date(),
): Promise<BillingSummary> {
  return completeCheckoutInternal(actor, tenantId, sessionId, now);
}

/* -------------------------------------------------------------------------- */
/* Subscription lifecycle: change plan, cancel, resume, retry                 */
/* -------------------------------------------------------------------------- */

export type PlanChangeOutcome = {
  outcome: "upgraded" | "scheduled" | "scheduled_cancelled" | "cancelled";
  amountDue: number;
  invoice: InvoiceView | null;
  summary: BillingSummary;
};

export async function changePlan(
  actor: BillingActor,
  tenantId: string,
  body: unknown,
  now: Date = new Date(),
): Promise<PlanChangeOutcome> {
  const parsed = validatePlanChangeInput(body);
  if (!parsed.ok) throw new ServiceError(400, parsed.error);
  const { plan: newPlan, billingCycle: newCycle } = parsed.value;

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");

  const sub = await getSubscriptionRow(tenantId);
  if (!sub)
    throw new ServiceError(
      409,
      "No active subscription - choose a plan at checkout",
    );
  if (sub.status === "past_due") {
    throw new ServiceError(
      409,
      "Your subscription is past due - settle the open invoice before changing plans",
    );
  }
  if (sub.status !== "active") {
    throw new ServiceError(
      409,
      "The subscription is cancelled - start a new checkout to reactivate",
    );
  }
  if (sub.cancelAtPeriodEnd) {
    throw new ServiceError(
      409,
      "Resume the subscription before changing plans",
    );
  }

  const currentPlan = resolvePlan(sub.plan);
  const currentCycle = resolveCycle(sub.billingCycle);

  if (newPlan === currentPlan && newCycle === currentCycle) {
    if (sub.pendingPlan || sub.pendingBillingCycle) {
      await db
        .update(billingSubscriptions)
        .set({ pendingPlan: null, pendingBillingCycle: null, updatedAt: now })
        .where(eq(billingSubscriptions.id, sub.id));
      await writeTenantBillingAudit(
        tenantId,
        actor,
        "billing.plan_change.cancelled",
        "billing_subscription",
        sub.id,
        {
          plan: currentPlan,
          billingCycle: currentCycle,
        },
      );
      return {
        outcome: "scheduled_cancelled",
        amountDue: 0,
        invoice: null,
        summary: await getBillingSummary(tenantId, now),
      };
    }
    throw new ServiceError(
      400,
      `Already on the ${planFor(currentPlan).name} plan (${currentCycle})`,
    );
  }

  const periodStart = new Date(sub.currentPeriodStart);
  const periodEnd = new Date(sub.currentPeriodEnd);
  const quote = quotePlanChange({
    currentPlan,
    currentCycle,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    newPlan,
    newCycle,
    at: now,
  });

  if (quote.direction === "downgrade") {
    await db
      .update(billingSubscriptions)
      .set({
        pendingPlan: newPlan,
        pendingBillingCycle: newCycle,
        updatedAt: now,
      })
      .where(eq(billingSubscriptions.id, sub.id));
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.plan_change.scheduled",
      "billing_subscription",
      sub.id,
      {
        fromPlan: currentPlan,
        fromCycle: currentCycle,
        toPlan: newPlan,
        toCycle: newCycle,
        effectiveAt: periodEnd.toISOString(),
      },
    );
    await writePlatformBillingAudit(
      "platform.billing.plan_change_scheduled",
      "tenant",
      tenantId,
      {
        tenantName: tenant.name,
        fromPlan: currentPlan,
        toPlan: newPlan,
        effectiveAt: periodEnd.toISOString(),
      },
      actor.name,
    );
    return {
      outcome: "scheduled",
      amountDue: 0,
      invoice: null,
      summary: await getBillingSummary(tenantId, now),
    };
  }

  // Immediate upgrade (with proration when there is a remaining balance).
  if (quote.amountDue <= 0) {
    const [updated] = await db
      .update(billingSubscriptions)
      .set({
        plan: newPlan,
        billingCycle: newCycle,
        priceNgn: cyclePrice(newPlan, newCycle),
        pendingPlan: null,
        pendingBillingCycle: null,
        updatedAt: now,
      })
      .where(eq(billingSubscriptions.id, sub.id))
      .returning();
    if (updated) {
      await applyLicensePlan({
        tenantId,
        plan: newPlan,
        status: "active",
        expiresAt: periodEnd,
        resetSeats: true,
        now,
      });
    }
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.plan_change.upgraded",
      "billing_subscription",
      sub.id,
      {
        fromPlan: currentPlan,
        fromCycle: currentCycle,
        toPlan: newPlan,
        toCycle: newCycle,
        amountDue: 0,
      },
    );
    return {
      outcome: "upgraded",
      amountDue: 0,
      invoice: null,
      summary: await getBillingSummary(tenantId, now),
    };
  }

  const provider = getBillingProvider();
  const number = await nextInvoiceNumber(now);
  const [invoice] = await db
    .insert(billingInvoices)
    .values({
      tenantId,
      subscriptionId: sub.id,
      number,
      status: "open",
      kind: "proration",
      currency: "NGN",
      subtotal: quote.amountDue,
      total: quote.amountDue,
      amountPaid: 0,
      periodStart,
      periodEnd,
      dueAt: now,
      description: `Upgrade to ${planFor(newPlan).name} (${BILLING_CYCLE_LABELS[newCycle]}) - prorated remainder of the current period`,
      provider: provider.key,
    })
    .returning();
  if (quote.lines.length) {
    await db.insert(billingInvoiceItems).values(
      quote.lines.map((line) => ({
        invoiceId: invoice.id,
        tenantId,
        description: line.description,
        quantity: 1,
        unitAmount: line.amount,
        amount: line.amount,
        kind: line.kind,
        periodStart: new Date(line.periodStart),
        periodEnd: new Date(line.periodEnd),
      })),
    );
  }

  const charge = await chargeWithDefaultMethod(tenantId, {
    amount: quote.amountDue,
    reference: `invoice:${invoice.number}`,
    description: `Upgrade to ${planFor(newPlan).name}`,
    attempt: 1,
    invoiceId: invoice.id,
    subscriptionId: sub.id,
    now,
  });

  if (!charge.ok) {
    await db
      .update(billingInvoices)
      .set({ status: "void", updatedAt: now })
      .where(eq(billingInvoices.id, invoice.id));
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.plan_change.failed",
      "billing_subscription",
      sub.id,
      {
        fromPlan: currentPlan,
        toPlan: newPlan,
        amountDue: quote.amountDue,
        failureReason: charge.failureReason,
      },
    );
    throw new ServiceError(402, `Payment failed: ${charge.failureReason}`);
  }

  await db
    .update(billingInvoices)
    .set({
      status: "paid",
      amountPaid: quote.amountDue,
      paidAt: now,
      providerRef: charge.providerRef,
      updatedAt: now,
    })
    .where(eq(billingInvoices.id, invoice.id));
  const [updated] = await db
    .update(billingSubscriptions)
    .set({
      plan: newPlan,
      billingCycle: newCycle,
      priceNgn: cyclePrice(newPlan, newCycle),
      pendingPlan: null,
      pendingBillingCycle: null,
      lastPaymentAt: now,
      lastInvoiceId: invoice.id,
      updatedAt: now,
    })
    .where(eq(billingSubscriptions.id, sub.id))
    .returning();
  if (updated) {
    await applyLicensePlan({
      tenantId,
      plan: newPlan,
      status: "active",
      expiresAt: periodEnd,
      resetSeats: true,
      now,
    });
  }
  await writeTenantBillingAudit(
    tenantId,
    actor,
    "billing.invoice.paid",
    "billing_invoice",
    invoice.id,
    {
      number: invoice.number,
      kind: "proration",
      amount: quote.amountDue,
    },
  );
  await writeTenantBillingAudit(
    tenantId,
    actor,
    "billing.plan_change.upgraded",
    "billing_subscription",
    sub.id,
    {
      fromPlan: currentPlan,
      fromCycle: currentCycle,
      toPlan: newPlan,
      toCycle: newCycle,
      amountDue: quote.amountDue,
      invoiceNumber: invoice.number,
    },
  );
  await writePlatformBillingAudit(
    "platform.billing.plan_change_upgraded",
    "tenant",
    tenantId,
    {
      tenantName: tenant.name,
      fromPlan: currentPlan,
      fromCycle: currentCycle,
      toPlan: newPlan,
      toCycle: newCycle,
      amountDue: quote.amountDue,
    },
    actor.name,
  );
  return {
    outcome: "upgraded",
    amountDue: quote.amountDue,
    invoice: await getInvoiceDetail(tenantId, invoice.id),
    summary: await getBillingSummary(tenantId, now),
  };
}

export async function cancelSubscription(
  actor: BillingActor,
  tenantId: string,
  now: Date = new Date(),
): Promise<BillingSummary> {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  const sub = await getSubscriptionRow(tenantId);
  if (!sub || sub.status === "cancelled")
    throw new ServiceError(409, "No active subscription to cancel");

  if (sub.status === "past_due") {
    await db
      .update(billingSubscriptions)
      .set({
        status: "cancelled",
        cancelledAt: now,
        cancelAtPeriodEnd: false,
        pendingPlan: null,
        pendingBillingCycle: null,
        dunningNextAttemptAt: null,
        updatedAt: now,
      })
      .where(eq(billingSubscriptions.id, sub.id));
    await applyLicensePlan({
      tenantId,
      plan: resolvePlan(sub.plan),
      status: "cancelled",
      expiresAt: null,
      notes: "Cancelled after failed payment",
      now,
    });
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.subscription.cancelled",
      "billing_subscription",
      sub.id,
      {
        reason: "past_due",
        plan: sub.plan,
      },
    );
    await writePlatformBillingAudit(
      "platform.billing.subscription_cancelled",
      "tenant",
      tenantId,
      { tenantName: tenant.name, plan: sub.plan, reason: "past_due" },
      actor.name,
    );
    return getBillingSummary(tenantId, now);
  }

  if (!sub.cancelAtPeriodEnd) {
    await db
      .update(billingSubscriptions)
      .set({
        cancelAtPeriodEnd: true,
        pendingPlan: null,
        pendingBillingCycle: null,
        updatedAt: now,
      })
      .where(eq(billingSubscriptions.id, sub.id));
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.subscription.cancel_scheduled",
      "billing_subscription",
      sub.id,
      {
        plan: sub.plan,
        effectiveAt: iso(sub.currentPeriodEnd),
      },
    );
    await writePlatformBillingAudit(
      "platform.billing.subscription_cancel_scheduled",
      "tenant",
      tenantId,
      {
        tenantName: tenant.name,
        plan: sub.plan,
        effectiveAt: iso(sub.currentPeriodEnd),
      },
      actor.name,
    );
  }
  return getBillingSummary(tenantId, now);
}

export async function resumeSubscription(
  actor: BillingActor,
  tenantId: string,
  now: Date = new Date(),
): Promise<BillingSummary> {
  const sub = await getSubscriptionRow(tenantId);
  if (!sub || sub.status !== "active") {
    throw new ServiceError(409, "Only an active subscription can be resumed");
  }
  if (sub.cancelAtPeriodEnd) {
    await db
      .update(billingSubscriptions)
      .set({ cancelAtPeriodEnd: false, updatedAt: now })
      .where(eq(billingSubscriptions.id, sub.id));
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.subscription.resumed",
      "billing_subscription",
      sub.id,
      {
        plan: sub.plan,
      },
    );
  }
  return getBillingSummary(tenantId, now);
}

export async function cancelScheduledChange(
  actor: BillingActor,
  tenantId: string,
  now: Date = new Date(),
): Promise<BillingSummary> {
  const sub = await getSubscriptionRow(tenantId);
  if (
    !sub ||
    sub.status !== "active" ||
    (!sub.pendingPlan && !sub.pendingBillingCycle)
  ) {
    throw new ServiceError(409, "No scheduled plan change to cancel");
  }
  await db
    .update(billingSubscriptions)
    .set({ pendingPlan: null, pendingBillingCycle: null, updatedAt: now })
    .where(eq(billingSubscriptions.id, sub.id));
  await writeTenantBillingAudit(
    tenantId,
    actor,
    "billing.plan_change.cancelled",
    "billing_subscription",
    sub.id,
    {
      plan: sub.plan,
      pendingPlan: sub.pendingPlan,
    },
  );
  return getBillingSummary(tenantId, now);
}

async function attemptDunningCharge(
  tenantId: string,
  sub: BillingSubscription,
  invoice: BillingInvoice,
  now: Date,
  actor: AuditActor,
): Promise<
  | { status: "recovered"; failureReason?: undefined }
  | { status: "failed"; failureReason: string }
  | { status: "exhausted"; failureReason: string }
> {
  const tenantRef = await db
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const tenantName = tenantRef[0]?.name ?? "Workspace";
  const plan = resolvePlan(sub.plan);
  const cycle = resolveCycle(sub.billingCycle);
  const attemptNumber = sub.dunningAttempts + 2;
  const result = await chargeWithDefaultMethod(tenantId, {
    amount: invoice.total,
    reference: `invoice:${invoice.number}`,
    description: `${planFor(plan).name} plan renewal (${BILLING_CYCLE_LABELS[cycle]})`,
    attempt: attemptNumber,
    invoiceId: invoice.id,
    subscriptionId: sub.id,
    now,
  });

  if (result.ok) {
    await db
      .update(billingInvoices)
      .set({
        status: "paid",
        amountPaid: invoice.total,
        paidAt: now,
        providerRef: result.providerRef,
        updatedAt: now,
      })
      .where(eq(billingInvoices.id, invoice.id));
    await db
      .update(billingSubscriptions)
      .set({
        status: "active",
        dunningAttempts: 0,
        dunningStartedAt: null,
        dunningNextAttemptAt: null,
        graceEndsAt: null,
        lastPaymentAt: now,
        lastInvoiceId: invoice.id,
        updatedAt: now,
      })
      .where(eq(billingSubscriptions.id, sub.id));
    const periodEnd = new Date(sub.currentPeriodEnd);
    await applyLicensePlan({
      tenantId,
      plan,
      status: "active",
      expiresAt: periodEnd,
      now,
    });
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.dunning.recovered",
      "billing_subscription",
      sub.id,
      {
        invoiceNumber: invoice.number,
        amount: invoice.total,
        attemptsUsed: sub.dunningAttempts,
        periodEnd: periodEnd.toISOString(),
      },
    );
    await writePlatformBillingAudit(
      "platform.billing.dunning_recovered",
      "tenant",
      tenantId,
      {
        tenantName,
        plan,
        invoiceNumber: invoice.number,
        amount: invoice.total,
      },
      actor?.name ?? "Billing engine",
    );
    return { status: "recovered" };
  }

  const startedAt = sub.dunningStartedAt ? new Date(sub.dunningStartedAt) : now;
  const next = advanceDunning({ attempts: sub.dunningAttempts, startedAt });
  if (next.exhausted) {
    await db
      .update(billingInvoices)
      .set({ status: "uncollectible", updatedAt: now })
      .where(eq(billingInvoices.id, invoice.id));
    await db
      .update(billingSubscriptions)
      .set({
        status: "cancelled",
        cancelledAt: now,
        cancelAtPeriodEnd: false,
        pendingPlan: null,
        pendingBillingCycle: null,
        dunningAttempts: next.attempts,
        dunningNextAttemptAt: null,
        graceEndsAt: next.graceEndsAt,
        updatedAt: now,
      })
      .where(eq(billingSubscriptions.id, sub.id));
    await applyLicensePlan({
      tenantId,
      plan,
      status: "suspended",
      expiresAt: null,
      notes: "Suspended for non-payment after dunning exhausted",
      now,
    });
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.dunning.exhausted",
      "billing_subscription",
      sub.id,
      {
        invoiceNumber: invoice.number,
        amount: invoice.total,
        failureReason: result.failureReason,
        attempts: next.attempts,
      },
    );
    await writeTenantBillingAudit(
      tenantId,
      actor,
      "billing.subscription.suspended",
      "billing_subscription",
      sub.id,
      {
        reason: "dunning_exhausted",
        plan,
        invoiceNumber: invoice.number,
      },
    );
    await writePlatformBillingAudit(
      "platform.billing.subscription_suspended",
      "tenant",
      tenantId,
      {
        tenantName,
        plan,
        invoiceNumber: invoice.number,
        amount: invoice.total,
        failureReason: result.failureReason,
      },
      actor?.name ?? "Billing engine",
    );
    return { status: "exhausted", failureReason: result.failureReason };
  }

  await db
    .update(billingSubscriptions)
    .set({
      dunningAttempts: next.attempts,
      dunningNextAttemptAt: next.nextAttemptAt,
      graceEndsAt: next.graceEndsAt,
      updatedAt: now,
    })
    .where(eq(billingSubscriptions.id, sub.id));
  await applyLicensePlan({
    tenantId,
    plan,
    status: "active",
    expiresAt: next.graceEndsAt,
    now,
  });
  await writeTenantBillingAudit(
    tenantId,
    actor,
    "billing.payment.failed",
    "billing_subscription",
    sub.id,
    {
      invoiceNumber: invoice.number,
      amount: invoice.total,
      attempt: attemptNumber,
      failureReason: result.failureReason,
      nextAttemptAt: next.nextAttemptAt
        ? next.nextAttemptAt.toISOString()
        : null,
    },
  );
  return { status: "failed", failureReason: result.failureReason };
}

export async function retrySubscriptionPayment(
  actor: BillingActor,
  tenantId: string,
  now: Date = new Date(),
): Promise<BillingSummary> {
  const sub = await getSubscriptionRow(tenantId);
  if (!sub || sub.status !== "past_due") {
    throw new ServiceError(409, "No past-due subscription to retry");
  }
  const [invoice] = await db
    .select()
    .from(billingInvoices)
    .where(
      and(
        eq(billingInvoices.tenantId, tenantId),
        eq(billingInvoices.status, "open"),
      ),
    )
    .orderBy(desc(billingInvoices.createdAt))
    .limit(1);
  if (!invoice) throw new ServiceError(409, "No open invoice to pay");
  const outcome = await attemptDunningCharge(
    tenantId,
    sub,
    invoice,
    now,
    actor,
  );
  if (outcome.status !== "recovered") {
    throw new ServiceError(
      402,
      outcome.status === "exhausted"
        ? `Payment failed: ${outcome.failureReason}. The workspace has been suspended.`
        : `Payment failed: ${outcome.failureReason}`,
    );
  }
  return getBillingSummary(tenantId, now);
}

/* -------------------------------------------------------------------------- */
/* Renewals, dunning runner & trials                                          */
/* -------------------------------------------------------------------------- */

export type BillingRunResult = {
  asOf: string;
  renewals: {
    attempted: number;
    paid: number;
    pastDue: number;
    cancelled: number;
  };
  dunning: {
    attempted: number;
    recovered: number;
    failed: number;
    exhausted: number;
  };
  trialsExpired: number;
};

async function createRenewalInvoice(
  tenantId: string,
  sub: BillingSubscription,
  plan: PlanKey,
  cycle: BillingCycle,
  periodStart: Date,
  periodEnd: Date,
  price: number,
  now: Date,
  description: string,
): Promise<BillingInvoice> {
  const provider = getBillingProvider();
  const number = await nextInvoiceNumber(now);
  const [invoice] = await db
    .insert(billingInvoices)
    .values({
      tenantId,
      subscriptionId: sub.id,
      number,
      status: "open",
      kind: "renewal",
      currency: "NGN",
      subtotal: price,
      total: price,
      amountPaid: 0,
      periodStart,
      periodEnd,
      dueAt: now,
      description,
      provider: provider.key,
    })
    .returning();
  await db.insert(billingInvoiceItems).values({
    invoiceId: invoice.id,
    tenantId,
    description: `${planFor(plan).name} plan - ${BILLING_CYCLE_LABELS[cycle].toLowerCase()} renewal`,
    quantity: 1,
    unitAmount: price,
    amount: price,
    kind: "plan",
    periodStart,
    periodEnd,
  });
  return invoice;
}

export async function runBillingJobs(
  now: Date = new Date(),
): Promise<BillingRunResult> {
  const result: BillingRunResult = {
    asOf: now.toISOString(),
    renewals: { attempted: 0, paid: 0, pastDue: 0, cancelled: 0 },
    dunning: { attempted: 0, recovered: 0, failed: 0, exhausted: 0 },
    trialsExpired: 0,
  };

  // 1. Active subscriptions whose period has ended: cancellation, plan change or renewal.
  const dueRenewals = await db
    .select()
    .from(billingSubscriptions)
    .where(
      and(
        eq(billingSubscriptions.status, "active"),
        lte(billingSubscriptions.currentPeriodEnd, now),
      ),
    );

  for (const sub of dueRenewals) {
    const tenantRef = await db
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, sub.tenantId))
      .limit(1);
    const tenantName = tenantRef[0]?.name ?? "Workspace";

    if (sub.cancelAtPeriodEnd) {
      await db
        .update(billingSubscriptions)
        .set({
          status: "cancelled",
          cancelledAt: now,
          cancelAtPeriodEnd: false,
          pendingPlan: null,
          pendingBillingCycle: null,
          updatedAt: now,
        })
        .where(eq(billingSubscriptions.id, sub.id));
      await applyLicensePlan({
        tenantId: sub.tenantId,
        plan: resolvePlan(sub.plan),
        status: "cancelled",
        expiresAt: null,
        notes: "Cancelled at end of billing period",
        now,
      });
      await writeTenantBillingAudit(
        sub.tenantId,
        null,
        "billing.subscription.cancelled",
        "billing_subscription",
        sub.id,
        {
          reason: "period_end",
          plan: sub.plan,
        },
      );
      await writePlatformBillingAudit(
        "platform.billing.subscription_cancelled",
        "tenant",
        sub.tenantId,
        {
          tenantName,
          plan: sub.plan,
          reason: "period_end",
        },
      );
      result.renewals.cancelled += 1;
      continue;
    }

    result.renewals.attempted += 1;
    const currentPlan = resolvePlan(sub.plan);
    const currentCycle = resolveCycle(sub.billingCycle);
    const pendingPlan = isPlanKey(sub.pendingPlan) ? sub.pendingPlan : null;
    const pendingCycle = isBillingCycle(sub.pendingBillingCycle)
      ? sub.pendingBillingCycle
      : null;
    const plan =
      pendingPlan && isPaidPlanKey(pendingPlan) ? pendingPlan : currentPlan;
    const cycle = pendingCycle ?? currentCycle;
    const pendingApplied =
      (pendingPlan !== null && pendingPlan !== currentPlan) ||
      (pendingCycle !== null && pendingCycle !== currentCycle);

    if (pendingApplied) {
      await writeTenantBillingAudit(
        sub.tenantId,
        null,
        "billing.plan_change.applied",
        "billing_subscription",
        sub.id,
        {
          fromPlan: currentPlan,
          fromCycle: currentCycle,
          toPlan: plan,
          toCycle: cycle,
        },
      );
    }

    const periodStart = new Date(sub.currentPeriodEnd);
    const periodEnd = nextPeriodEnd(periodStart, cycle);
    const price = cyclePrice(plan, cycle);
    const invoice = await createRenewalInvoice(
      sub.tenantId,
      sub,
      plan,
      cycle,
      periodStart,
      periodEnd,
      price,
      now,
      `${planFor(plan).name} plan renewal (${BILLING_CYCLE_LABELS[cycle].toLowerCase()})`,
    );

    await db
      .update(billingSubscriptions)
      .set({
        plan,
        billingCycle: cycle,
        priceNgn: price,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        pendingPlan: null,
        pendingBillingCycle: null,
        lastInvoiceId: invoice.id,
        updatedAt: now,
      })
      .where(eq(billingSubscriptions.id, sub.id));

    const charge = await chargeWithDefaultMethod(sub.tenantId, {
      amount: price,
      reference: `invoice:${invoice.number}`,
      description: `${planFor(plan).name} plan renewal`,
      attempt: 1,
      invoiceId: invoice.id,
      subscriptionId: sub.id,
      now,
    });

    if (charge.ok) {
      await db
        .update(billingInvoices)
        .set({
          status: "paid",
          amountPaid: price,
          paidAt: now,
          providerRef: charge.providerRef,
          updatedAt: now,
        })
        .where(eq(billingInvoices.id, invoice.id));
      await db
        .update(billingSubscriptions)
        .set({
          status: "active",
          dunningAttempts: 0,
          dunningStartedAt: null,
          dunningNextAttemptAt: null,
          graceEndsAt: null,
          lastPaymentAt: now,
          updatedAt: now,
        })
        .where(eq(billingSubscriptions.id, sub.id));
      await applyLicensePlan({
        tenantId: sub.tenantId,
        plan,
        status: "active",
        expiresAt: periodEnd,
        resetSeats: pendingApplied,
        now,
      });
      await writeTenantBillingAudit(
        sub.tenantId,
        null,
        "billing.renewal.paid",
        "billing_invoice",
        invoice.id,
        {
          number: invoice.number,
          plan,
          billingCycle: cycle,
          amount: price,
          periodEnd: periodEnd.toISOString(),
        },
      );
      await writePlatformBillingAudit(
        "platform.billing.renewal_paid",
        "tenant",
        sub.tenantId,
        {
          tenantName,
          plan,
          billingCycle: cycle,
          amount: price,
        },
      );
      result.renewals.paid += 1;
    } else {
      const dunning = startDunning(now);
      await db
        .update(billingSubscriptions)
        .set({
          status: "past_due",
          dunningAttempts: 0,
          dunningStartedAt: now,
          dunningNextAttemptAt: dunning.nextAttemptAt,
          graceEndsAt: dunning.graceEndsAt,
          updatedAt: now,
        })
        .where(eq(billingSubscriptions.id, sub.id));
      await applyLicensePlan({
        tenantId: sub.tenantId,
        plan,
        status: "active",
        expiresAt: dunning.graceEndsAt,
        resetSeats: pendingApplied,
        now,
      });
      await writeTenantBillingAudit(
        sub.tenantId,
        null,
        "billing.renewal.failed",
        "billing_invoice",
        invoice.id,
        {
          number: invoice.number,
          plan,
          billingCycle: cycle,
          amount: price,
          failureReason: charge.failureReason,
          nextAttemptAt: dunning.nextAttemptAt
            ? dunning.nextAttemptAt.toISOString()
            : null,
          graceEndsAt: dunning.graceEndsAt.toISOString(),
        },
      );
      await writePlatformBillingAudit(
        "platform.billing.renewal_failed",
        "tenant",
        sub.tenantId,
        {
          tenantName,
          plan,
          invoiceNumber: invoice.number,
          amount: price,
          failureReason: charge.failureReason,
        },
      );
      result.renewals.pastDue += 1;
    }
  }

  // 2. Past-due subscriptions with a dunning retry due.
  const dueDunning = await db
    .select()
    .from(billingSubscriptions)
    .where(
      and(
        eq(billingSubscriptions.status, "past_due"),
        lte(billingSubscriptions.dunningNextAttemptAt, now),
      ),
    );

  for (const sub of dueDunning) {
    result.dunning.attempted += 1;
    let [invoice] = await db
      .select()
      .from(billingInvoices)
      .where(
        and(
          eq(billingInvoices.tenantId, sub.tenantId),
          eq(billingInvoices.status, "open"),
        ),
      )
      .orderBy(desc(billingInvoices.createdAt))
      .limit(1);
    if (!invoice) {
      const plan = resolvePlan(sub.plan);
      const cycle = resolveCycle(sub.billingCycle);
      const periodStart = new Date(sub.currentPeriodStart);
      const periodEnd = new Date(sub.currentPeriodEnd);
      const price = sub.priceNgn > 0 ? sub.priceNgn : cyclePrice(plan, cycle);
      invoice = await createRenewalInvoice(
        sub.tenantId,
        sub,
        plan,
        cycle,
        periodStart,
        periodEnd,
        price,
        now,
        `${planFor(plan).name} plan renewal (outstanding)`,
      );
    }
    const outcome = await attemptDunningCharge(
      sub.tenantId,
      sub,
      invoice,
      now,
      null,
    );
    if (outcome.status === "recovered") result.dunning.recovered += 1;
    else if (outcome.status === "failed") result.dunning.failed += 1;
    else result.dunning.exhausted += 1;
  }

  // 3. Trial expiry is derived (licenseStatus) but reported for operations.
  const [trialRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(tenantLicenses)
    .where(
      and(
        eq(tenantLicenses.status, "trialing"),
        lte(tenantLicenses.expiresAt, now),
      ),
    );
  result.trialsExpired = Number(trialRow?.count ?? 0);

  return result;
}

/* -------------------------------------------------------------------------- */
/* Provider webhooks                                                          */
/* -------------------------------------------------------------------------- */

export type WebhookResult = {
  ok: true;
  duplicate: boolean;
  eventId: string;
  type: string;
  result?: string;
  duplicateOf?: string;
};

export async function processBillingWebhook(
  rawBody: string,
  signature: string | null,
  now: Date = new Date(),
): Promise<WebhookResult> {
  const provider = getBillingProvider();
  if (!provider.verifyWebhook(rawBody, signature)) {
    throw new ServiceError(401, "Invalid webhook signature");
  }
  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("not an object");
    payload = parsed as Record<string, unknown>;
  } catch {
    throw new ServiceError(400, "Invalid webhook payload");
  }
  const eventId = typeof payload.id === "string" ? payload.id.trim() : "";
  const type = typeof payload.type === "string" ? payload.type.trim() : "";
  if (!eventId || !type)
    throw new ServiceError(400, "Webhook requires id and type");
  if (eventId.length > 160 || type.length > 80)
    throw new ServiceError(400, "Webhook id or type is too long");

  const existing = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.providerEventId, eventId))
    .limit(1);
  if (existing[0]) {
    return {
      ok: true,
      duplicate: true,
      eventId,
      type,
      duplicateOf: existing[0].result ?? undefined,
    };
  }

  const data = (
    payload.data &&
    typeof payload.data === "object" &&
    !Array.isArray(payload.data)
      ? payload.data
      : {}
  ) as Record<string, unknown>;
  let tenantId: string | null = null;
  let resultLabel = "ignored";

  if (type === "checkout.completed") {
    const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
    if (UUID_RE.test(sessionId)) {
      const [session] = await db
        .select()
        .from(billingCheckoutSessions)
        .where(eq(billingCheckoutSessions.id, sessionId))
        .limit(1);
      if (!session) {
        resultLabel = "session_not_found";
      } else {
        tenantId = session.tenantId;
        try {
          await completeCheckoutInternal(
            null,
            session.tenantId,
            session.id,
            now,
          );
          resultLabel = "checkout_completed";
        } catch (err) {
          resultLabel =
            err instanceof ServiceError
              ? `checkout_error:${err.status}`
              : "checkout_error";
        }
      }
    } else {
      resultLabel = "invalid_session";
    }
  } else if (type === "invoice.paid") {
    const invoiceId = typeof data.invoiceId === "string" ? data.invoiceId : "";
    if (UUID_RE.test(invoiceId)) {
      const [invoice] = await db
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.id, invoiceId))
        .limit(1);
      if (!invoice) {
        resultLabel = "invoice_not_found";
      } else {
        tenantId = invoice.tenantId;
        resultLabel = "invoice_already_settled";
        if (invoice.status === "open") {
          await db
            .update(billingInvoices)
            .set({
              status: "paid",
              amountPaid: invoice.total,
              paidAt: now,
              providerRef:
                typeof data.providerRef === "string"
                  ? data.providerRef.slice(0, 120)
                  : invoice.providerRef,
              updatedAt: now,
            })
            .where(eq(billingInvoices.id, invoice.id));
          await db.insert(billingPayments).values({
            tenantId: invoice.tenantId,
            invoiceId: invoice.id,
            subscriptionId: invoice.subscriptionId ?? null,
            amount: invoice.total,
            status: "succeeded",
            provider: provider.key,
            providerRef:
              typeof data.providerRef === "string"
                ? data.providerRef.slice(0, 120)
                : null,
            attempt: invoice.subscriptionId ? 1 : 1,
          });
          if (invoice.subscriptionId) {
            const [sub] = await db
              .select()
              .from(billingSubscriptions)
              .where(eq(billingSubscriptions.id, invoice.subscriptionId))
              .limit(1);
            if (sub) {
              await db
                .update(billingSubscriptions)
                .set({
                  status: "active",
                  dunningAttempts: 0,
                  dunningStartedAt: null,
                  dunningNextAttemptAt: null,
                  graceEndsAt: null,
                  lastPaymentAt: now,
                  lastInvoiceId: invoice.id,
                  updatedAt: now,
                })
                .where(eq(billingSubscriptions.id, sub.id));
              await applyLicensePlan({
                tenantId: invoice.tenantId,
                plan: resolvePlan(sub.plan),
                status: "active",
                expiresAt: new Date(sub.currentPeriodEnd),
                now,
              });
            }
          }
          await writeTenantBillingAudit(
            invoice.tenantId,
            null,
            "billing.invoice.paid",
            "billing_invoice",
            invoice.id,
            {
              number: invoice.number,
              amount: invoice.total,
              source: "webhook",
            },
          );
          resultLabel = "invoice_settled";
        }
      }
    } else {
      resultLabel = "invalid_invoice";
    }
  } else if (type === "invoice.payment_failed") {
    resultLabel = "logged";
  }

  try {
    await db.insert(billingEvents).values({
      tenantId,
      provider: provider.key,
      providerEventId: eventId,
      type,
      payload,
      result: resultLabel,
      processedAt: now,
    });
  } catch (err) {
    // Concurrent duplicate delivery: the unique provider_event_id wins.
    const [dup] = await db
      .select()
      .from(billingEvents)
      .where(eq(billingEvents.providerEventId, eventId))
      .limit(1);
    if (dup)
      return {
        ok: true,
        duplicate: true,
        eventId,
        type,
        duplicateOf: dup.result ?? undefined,
      };
    throw err;
  }

  return { ok: true, duplicate: false, eventId, type, result: resultLabel };
}

/* -------------------------------------------------------------------------- */
/* Platform owner views                                                       */
/* -------------------------------------------------------------------------- */

export type PlatformBillingSubscriptionView = SubscriptionView & {
  tenantName: string;
  tenantSlug: string;
};

export type PlatformBillingOverview = {
  mrrNgn: number;
  arrNgn: number;
  subscriptions: {
    active: number;
    pastDue: number;
    cancelled: number;
    total: number;
  };
  invoices: {
    total: number;
    open: number;
    paid: number;
    voided: number;
    uncollectible: number;
    outstandingNgn: number;
    collectedNgn: number;
  };
  subscriptionsList: PlatformBillingSubscriptionView[];
  recentInvoices: Array<InvoiceView & { tenantName: string }>;
};

function mrrForSubscription(sub: BillingSubscription): number {
  if (sub.status !== "active") return 0;
  const cycle = resolveCycle(sub.billingCycle);
  const plan = resolvePlan(sub.plan);
  if (sub.priceNgn > 0) {
    return cycle === "yearly" ? Math.round(sub.priceNgn / 12) : sub.priceNgn;
  }
  return monthlyRecurringFor(plan, cycle);
}

export async function getPlatformBillingOverview(): Promise<PlatformBillingOverview> {
  const [subRows, invoiceRows, invoiceStats] = await Promise.all([
    db
      .select({
        sub: billingSubscriptions,
        tenantName: tenants.name,
        tenantSlug: tenants.slug,
      })
      .from(billingSubscriptions)
      .leftJoin(tenants, eq(tenants.id, billingSubscriptions.tenantId))
      .orderBy(desc(billingSubscriptions.updatedAt)),
    db
      .select({ invoice: billingInvoices, tenantName: tenants.name })
      .from(billingInvoices)
      .leftJoin(tenants, eq(tenants.id, billingInvoices.tenantId))
      .orderBy(desc(billingInvoices.createdAt))
      .limit(25),
    db
      .select({
        status: billingInvoices.status,
        total: billingInvoices.total,
        amountPaid: billingInvoices.amountPaid,
      })
      .from(billingInvoices),
  ]);

  const subscriptions = { active: 0, pastDue: 0, cancelled: 0, total: 0 };
  let mrrNgn = 0;
  const subscriptionsList: PlatformBillingSubscriptionView[] = subRows.map(
    (row) => {
      const sub = row.sub;
      subscriptions.total += 1;
      if (sub.status === "active") subscriptions.active += 1;
      else if (sub.status === "past_due") subscriptions.pastDue += 1;
      else subscriptions.cancelled += 1;
      mrrNgn += mrrForSubscription(sub);
      return {
        ...serializeSubscription(sub),
        tenantName: row.tenantName ?? "Unknown workspace",
        tenantSlug: row.tenantSlug ?? "",
      };
    },
  );

  const invoices = {
    total: 0,
    open: 0,
    paid: 0,
    voided: 0,
    uncollectible: 0,
    outstandingNgn: 0,
    collectedNgn: 0,
  };
  for (const row of invoiceStats) {
    invoices.total += 1;
    if (row.status === "open") {
      invoices.open += 1;
      invoices.outstandingNgn += Math.max(0, row.total - row.amountPaid);
    } else if (row.status === "paid") {
      invoices.paid += 1;
      invoices.collectedNgn += row.amountPaid;
    } else if (row.status === "void") invoices.voided += 1;
    else if (row.status === "uncollectible") {
      invoices.uncollectible += 1;
      invoices.outstandingNgn += Math.max(0, row.total - row.amountPaid);
    }
  }

  return {
    mrrNgn,
    arrNgn: mrrNgn * 12,
    subscriptions,
    invoices,
    subscriptionsList,
    recentInvoices: invoiceRows.map((row) => ({
      ...serializeInvoice(row.invoice),
      tenantName: row.tenantName ?? "Unknown workspace",
    })),
  };
}

export type TenantBillingSnapshot = {
  subscription: SubscriptionView | null;
  openInvoices: number;
  outstandingNgn: number;
  lifetimePaidNgn: number;
  lastInvoice: InvoiceView | null;
  paymentMethods: number;
  dunning: DunningView;
};

/** Compact billing posture embedded in the owner console's tenant detail. */
export async function getTenantBillingSnapshot(
  tenantId: string,
  now: Date = new Date(),
): Promise<TenantBillingSnapshot> {
  const [sub, invoices] = await Promise.all([
    getSubscriptionRow(tenantId),
    db
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.tenantId, tenantId))
      .orderBy(desc(billingInvoices.createdAt)),
  ]);
  let openInvoices = 0;
  let outstandingNgn = 0;
  let lifetimePaidNgn = 0;
  let openInvoiceId: string | null = null;
  for (const inv of invoices) {
    if (inv.status === "open" || inv.status === "uncollectible") {
      openInvoices += 1;
      outstandingNgn += Math.max(0, inv.total - inv.amountPaid);
      if (!openInvoiceId && inv.status === "open") openInvoiceId = inv.id;
    }
    lifetimePaidNgn += inv.amountPaid;
  }
  const methods = await getPaymentMethodRows(tenantId, true);
  const subView = sub ? serializeSubscription(sub) : null;
  return {
    subscription: subView,
    openInvoices,
    outstandingNgn,
    lifetimePaidNgn,
    lastInvoice: invoices[0] ? serializeInvoice(invoices[0]) : null,
    paymentMethods: methods.length,
    dunning: {
      active: sub?.status === "past_due",
      attempts: sub?.dunningAttempts ?? 0,
      maxAttempts: MAX_DUNNING_ATTEMPTS,
      nextAttemptAt: iso(sub?.dunningNextAttemptAt),
      graceEndsAt: iso(sub?.graceEndsAt),
      openInvoiceId,
    },
  };
}

export const BILLING_DUNNING_RETRY_DAYS = DUNNING_RETRY_OFFSETS_DAYS;
