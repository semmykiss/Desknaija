/**
 * Phase 4 - self-serve billing engine, provider & invoice renderer unit tests.
 * Pure/no DB/no network.
 */
import { describe, expect, it } from "vitest";
import {
  BILLING_CYCLES,
  DUNNING_GRACE_DAYS,
  DUNNING_RETRY_OFFSETS_DAYS,
  MAX_DUNNING_ATTEMPTS,
  YEARLY_BILLED_MONTHS,
  addDays,
  addMonthsClamped,
  advanceDunning,
  cardBrandFor,
  cyclePrice,
  cycleSaving,
  daysBetween,
  daysLeft,
  formatInvoiceNumber,
  isDunningDue,
  isDunningExhausted,
  isPaidPlanKey,
  luhnValid,
  monthlyRecurringFor,
  nextDunningAttemptAt,
  nextPeriodEnd,
  paidPlanCatalog,
  planRank,
  quotePlanChange,
  startDunning,
  validateCardInput,
  validateCheckoutInput,
  validatePaymentMethodInput,
  validatePlanChangeInput,
} from "@/lib/billing-engine";
import {
  billingWebhookSecret,
  getBillingProvider,
  mockProvider,
  signBillingWebhook,
  verifyBillingSignature,
} from "@/lib/billing-provider";
import { renderInvoiceHtml } from "@/lib/billing-invoice-html";
import type { InvoiceView } from "@/lib/services/billing";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const VALID_CARD = { number: "4242424242424242", expMonth: 12, expYear: 2030, cvc: "123", cardholder: "Ada Obi" };
const DECLINE_CARD = { number: "4000000000000002", expMonth: 12, expYear: 2030, cvc: "123" };

describe("billing pricing & catalogue", () => {
  it("prices monthly plans from the platform catalogue", () => {
    expect(cyclePrice("starter", "monthly")).toBe(15000);
    expect(cyclePrice("pro", "monthly")).toBe(45000);
    expect(cyclePrice("enterprise", "monthly")).toBe(150000);
    expect(cyclePrice("free", "monthly")).toBe(0);
  });

  it("prices yearly at 10 months (two months free)", () => {
    expect(YEARLY_BILLED_MONTHS).toBe(10);
    expect(cyclePrice("starter", "yearly")).toBe(150000);
    expect(cyclePrice("pro", "yearly")).toBe(450000);
    expect(cyclePrice("enterprise", "yearly")).toBe(1500000);
    expect(cycleSaving("pro", "yearly")).toBe(90000);
    expect(cycleSaving("pro", "monthly")).toBe(0);
    expect(monthlyRecurringFor("pro", "yearly")).toBe(37500);
    expect(monthlyRecurringFor("pro", "monthly")).toBe(45000);
  });

  it("exposes a paid plan catalogue with only paid plans", () => {
    const catalog = paidPlanCatalog();
    expect(catalog.map((p) => p.key)).toEqual(["starter", "pro", "enterprise"]);
    expect(catalog[0]).toMatchObject({ name: "Starter", monthly: 15000, yearly: 150000, seats: 5 });
    expect(catalog.every((p) => p.features.includes("billing"))).toBe(true);
    expect(catalog.map((p) => p.key).every(isPaidPlanKey)).toBe(true);
    expect(isPaidPlanKey("free")).toBe(false);
  });

  it("ranks plans", () => {
    expect(planRank("free")).toBeLessThan(planRank("starter"));
    expect(planRank("starter")).toBeLessThan(planRank("pro"));
    expect(planRank("pro")).toBeLessThan(planRank("enterprise"));
  });
});

describe("billing dates", () => {
  it("adds days and months with end-of-month clamping", () => {
    expect(addDays(NOW, 10).toISOString()).toBe("2026-06-25T12:00:00.000Z");
    expect(addMonthsClamped(new Date("2026-01-31T00:00:00.000Z"), 1).toISOString()).toBe("2026-02-28T00:00:00.000Z");
    expect(addMonthsClamped(new Date("2028-01-31T00:00:00.000Z"), 1).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(addMonthsClamped(new Date("2026-11-30T00:00:00.000Z"), 3).toISOString()).toBe("2027-02-28T00:00:00.000Z");
  });

  it("computes period ends for monthly and yearly cycles", () => {
    expect(nextPeriodEnd(new Date("2026-06-15T00:00:00.000Z"), "monthly").toISOString()).toBe(
      "2026-07-15T00:00:00.000Z"
    );
    expect(nextPeriodEnd(new Date("2026-06-15T00:00:00.000Z"), "yearly").toISOString()).toBe(
      "2027-06-15T00:00:00.000Z"
    );
  });

  it("counts days between and left", () => {
    expect(daysBetween(NOW, addDays(NOW, 10))).toBe(10);
    expect(daysLeft(addDays(NOW, 5), NOW)).toBe(5);
    expect(daysLeft(addDays(NOW, -2), NOW)).toBe(0);
    expect(daysLeft(null, NOW)).toBeNull();
    expect(daysLeft("not-a-date", NOW)).toBeNull();
  });
});

describe("plan change quotes & proration", () => {
  const start = new Date("2026-06-01T00:00:00.000Z");
  const end = new Date("2026-07-01T00:00:00.000Z");

  it("identifies a no-op as same", () => {
    const q = quotePlanChange({
      currentPlan: "pro",
      currentCycle: "monthly",
      currentPeriodStart: start,
      currentPeriodEnd: end,
      newPlan: "pro",
      newCycle: "monthly",
      at: NOW,
    });
    expect(q.direction).toBe("same");
    expect(q.amountDue).toBe(0);
    expect(q.lines).toEqual([]);
  });

  it("prorates an upgrade at the halfway point of the period", () => {
    const at = new Date("2026-06-16T00:00:00.000Z"); // 15 of 30 days used -> 0.5 remaining
    const q = quotePlanChange({
      currentPlan: "pro",
      currentCycle: "monthly",
      currentPeriodStart: start,
      currentPeriodEnd: end,
      newPlan: "enterprise",
      newCycle: "monthly",
      at,
    });
    expect(q.direction).toBe("upgrade");
    expect(q.effectiveAt).toBe("immediate");
    // old remaining 22500; new remaining 75000 -> due 52500
    expect(q.amountDue).toBe(52500);
    expect(q.lines).toHaveLength(2);
    expect(q.lines[0]).toMatchObject({ kind: "proration_credit", amount: -22500 });
    expect(q.lines[1]).toMatchObject({ kind: "proration_charge", amount: 75000 });
    expect(q.lines.every((l) => l.periodStart === at.toISOString() && l.periodEnd === end.toISOString())).toBe(true);
  });

  it("credits almost the full new price at period start", () => {
    const q = quotePlanChange({
      currentPlan: "starter",
      currentCycle: "monthly",
      currentPeriodStart: start,
      currentPeriodEnd: end,
      newPlan: "pro",
      newCycle: "monthly",
      at: start,
    });
    expect(q.amountDue).toBe(30000);
  });

  it("treats equal list price across plans as an upgrade with zero due", () => {
    // starter yearly = 150,000; enterprise monthly = 150,000
    const q = quotePlanChange({
      currentPlan: "starter",
      currentCycle: "yearly",
      currentPeriodStart: new Date("2026-01-01T00:00:00.000Z"),
      currentPeriodEnd: new Date("2027-01-01T00:00:00.000Z"),
      newPlan: "enterprise",
      newCycle: "monthly",
      at: NOW,
    });
    expect(q.direction).toBe("upgrade");
    expect(q.effectiveAt).toBe("immediate");
    expect(q.amountDue).toBe(0);
    expect(q.lines).toEqual([]);
  });

  it("schedules downgrades for the end of the period", () => {
    const q = quotePlanChange({
      currentPlan: "enterprise",
      currentCycle: "monthly",
      currentPeriodStart: start,
      currentPeriodEnd: end,
      newPlan: "pro",
      newCycle: "monthly",
      at: NOW,
    });
    expect(q.direction).toBe("downgrade");
    expect(q.effectiveAt).toBe("period_end");
    expect(q.amountDue).toBe(0);
    expect(q.lines).toEqual([]);
  });

  it("schedules switching from yearly to monthly on the same plan", () => {
    const q = quotePlanChange({
      currentPlan: "pro",
      currentCycle: "yearly",
      currentPeriodStart: new Date("2026-01-01T00:00:00.000Z"),
      currentPeriodEnd: new Date("2027-01-01T00:00:00.000Z"),
      newPlan: "pro",
      newCycle: "monthly",
      at: NOW,
    });
    expect(q.direction).toBe("downgrade");
    expect(q.effectiveAt).toBe("period_end");
    expect(q.amountDue).toBe(0);
  });

  it("treats switching to yearly on the same plan as an upgrade", () => {
    const at = new Date("2026-06-16T00:00:00.000Z");
    const q = quotePlanChange({
      currentPlan: "pro",
      currentCycle: "monthly",
      currentPeriodStart: start,
      currentPeriodEnd: end,
      newPlan: "pro",
      newCycle: "yearly",
      at,
    });
    expect(q.direction).toBe("upgrade");
    expect(q.effectiveAt).toBe("immediate");
    // old remaining 22500; yearly 450000 * 0.5 = 225000 -> due 202500
    expect(q.amountDue).toBe(202500);
  });

  it("never charges after the period end has passed", () => {
    const q = quotePlanChange({
      currentPlan: "pro",
      currentCycle: "monthly",
      currentPeriodStart: start,
      currentPeriodEnd: end,
      newPlan: "enterprise",
      newCycle: "monthly",
      at: addDays(end, 3),
    });
    expect(q.amountDue).toBe(0);
    expect(q.lines).toEqual([]);
  });
});

describe("dunning schedule", () => {
  it("retries on days 2, 5 and 8 and gives up after three failed retries within a 10-day grace", () => {
    expect([...DUNNING_RETRY_OFFSETS_DAYS]).toEqual([2, 5, 8]);
    expect(DUNNING_GRACE_DAYS).toBe(10);
    expect(MAX_DUNNING_ATTEMPTS).toBe(3);

    const s0 = startDunning(NOW);
    expect(s0.attempts).toBe(0);
    expect(s0.nextAttemptAt?.toISOString()).toBe(addDays(NOW, 2).toISOString());
    expect(s0.graceEndsAt.toISOString()).toBe(addDays(NOW, 10).toISOString());
    expect(s0.exhausted).toBe(false);

    const s1 = advanceDunning(s0);
    expect(s1.attempts).toBe(1);
    expect(s1.nextAttemptAt?.toISOString()).toBe(addDays(NOW, 5).toISOString());
    expect(isDunningExhausted(1)).toBe(false);

    const s2 = advanceDunning(s1);
    expect(s2.attempts).toBe(2);
    expect(s2.nextAttemptAt?.toISOString()).toBe(addDays(NOW, 8).toISOString());

    const s3 = advanceDunning(s2);
    expect(s3.attempts).toBe(3);
    expect(s3.nextAttemptAt).toBeNull();
    expect(s3.exhausted).toBe(true);
    expect(isDunningExhausted(3)).toBe(true);
    expect(nextDunningAttemptAt(NOW, 3)).toBeNull();
  });

  it("detects when a retry is due", () => {
    expect(isDunningDue({ dunningNextAttemptAt: addDays(NOW, 1) }, NOW)).toBe(false);
    expect(isDunningDue({ dunningNextAttemptAt: NOW }, NOW)).toBe(true);
    expect(isDunningDue({ dunningNextAttemptAt: addDays(NOW, -1) }, NOW)).toBe(true);
    expect(isDunningDue({ dunningNextAttemptAt: null }, NOW)).toBe(false);
    expect(isDunningDue({ dunningNextAttemptAt: addDays(NOW, -1).toISOString() }, NOW)).toBe(true);
  });
});

describe("card & input validation", () => {
  it("validates Luhn numbers including the mock decline card", () => {
    expect(luhnValid("4242424242424242")).toBe(true);
    expect(luhnValid("4000000000000002")).toBe(true);
    expect(luhnValid("5555555555554444")).toBe(true);
    expect(luhnValid("4242424242424241")).toBe(false);
    expect(luhnValid("1234")).toBe(false);
    expect(luhnValid("abcd")).toBe(false);
  });

  it("detects card brands", () => {
    expect(cardBrandFor("4242424242424242")).toBe("Visa");
    expect(cardBrandFor("5555555555554444")).toBe("Mastercard");
    expect(cardBrandFor("2221000000000009")).toBe("Mastercard");
    expect(cardBrandFor("5060990580000217499")).toBe("Verve");
    expect(cardBrandFor("4111111111111111")).toBe("Visa");
    expect(cardBrandFor("378282246310005")).toBe("Amex");
    expect(cardBrandFor("9999999999999999")).toBe("Card");
  });

  it("accepts a valid card, strips formatting and normalises two-digit years", () => {
    const res = validateCardInput(
      { number: "4242 4242 4242 4242", expMonth: "12", expYear: "30", cvc: "123", cardholder: "  Ada Obi  " },
      NOW
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.number).toBe("4242424242424242");
      expect(res.value.expMonth).toBe(12);
      expect(res.value.expYear).toBe(2030);
      expect(res.value.cardholder).toBe("Ada Obi");
    }
  });

  it("rejects malformed card details", () => {
    expect(validateCardInput(null, NOW).ok).toBe(false);
    expect(validateCardInput({}, NOW).ok).toBe(false);
    expect(validateCardInput({ ...VALID_CARD, number: "" }, NOW).ok).toBe(false);
    expect(validateCardInput({ ...VALID_CARD, number: "4242424242424241" }, NOW).ok).toBe(false);
    expect(validateCardInput({ ...VALID_CARD, expMonth: 13 }, NOW).ok).toBe(false);
    expect(validateCardInput({ ...VALID_CARD, expYear: 1999 }, NOW).ok).toBe(false);
    expect(validateCardInput({ ...VALID_CARD, expYear: 2026, expMonth: 5 }, NOW).ok).toBe(false); // expired
    expect(validateCardInput({ ...VALID_CARD, cvc: "12" }, NOW).ok).toBe(false);
    expect(validateCardInput({ ...VALID_CARD, cvc: "12a" }, NOW).ok).toBe(false);
  });

  it("accepts the expiry month itself as still valid", () => {
    const res = validateCardInput({ ...VALID_CARD, expMonth: 6, expYear: 2026 }, NOW);
    expect(res.ok).toBe(true);
    expect(validateCardInput({ ...VALID_CARD, expMonth: 5, expYear: 2026 }, NOW).ok).toBe(false);
  });

  it("validates checkout input", () => {
    const ok = validateCheckoutInput({ plan: "pro", billingCycle: "yearly", card: VALID_CARD }, NOW);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.plan).toBe("pro");
      expect(ok.value.billingCycle).toBe("yearly");
      expect(ok.value.cardholder).toBe("Ada Obi");
    }
    const defaultCycle = validateCheckoutInput({ plan: "starter", card: VALID_CARD }, NOW);
    expect(defaultCycle.ok && defaultCycle.value.billingCycle).toBe("monthly");
    expect(validateCheckoutInput({ plan: "free", card: VALID_CARD }, NOW).ok).toBe(false);
    expect(validateCheckoutInput({ plan: "pro", billingCycle: "weekly", card: VALID_CARD }, NOW).ok).toBe(false);
    expect(validateCheckoutInput({ plan: "pro", billingCycle: "monthly", card: DECLINE_CARD }, NOW).ok).toBe(true);
    expect(validateCheckoutInput({ plan: "pro" }, NOW).ok).toBe(false);
  });

  it("validates payment method input", () => {
    const res = validatePaymentMethodInput({ card: VALID_CARD, makeDefault: true }, NOW);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.makeDefault).toBe(true);
    const flat = validatePaymentMethodInput(DECLINE_CARD, NOW);
    expect(flat.ok).toBe(true);
    if (flat.ok) expect(flat.value.makeDefault).toBe(false);
    expect(validatePaymentMethodInput({ card: { ...VALID_CARD, number: "4242424242424241" } }, NOW).ok).toBe(false);
  });

  it("validates plan change input", () => {
    const ok = validatePlanChangeInput({ plan: "enterprise", billingCycle: "yearly" });
    expect(ok.ok && ok.value).toEqual({ plan: "enterprise", billingCycle: "yearly" });
    const def = validatePlanChangeInput({ plan: "starter" });
    expect(def.ok && def.value.billingCycle).toBe("monthly");
    expect(validatePlanChangeInput({ plan: "free" }).ok).toBe(false);
    expect(validatePlanChangeInput({ plan: "pro", billingCycle: "daily" }).ok).toBe(false);
    expect(validatePlanChangeInput(null).ok).toBe(false);
    expect(BILLING_CYCLES).toEqual(["monthly", "yearly"]);
  });

  it("formats invoice numbers", () => {
    expect(formatInvoiceNumber(2026, 7)).toBe("DN-2026-000007");
    expect(formatInvoiceNumber(2026, 0)).toBe("DN-2026-000001");
    expect(formatInvoiceNumber(2026, 1234567)).toBe("DN-2026-1234567");
  });
});

describe("mock billing provider", () => {
  it("tokenises cards without exposing the PAN or CVC", () => {
    const token = mockProvider.tokenizeCard({ ...VALID_CARD, number: "4242424242424242" });
    expect(token.providerRef).toMatch(/^mock_pm_[0-9a-f]{20}$/);
    expect(token.brand).toBe("Visa");
    expect(token.last4).toBe("4242");
    expect(token.expMonth).toBe(12);
    expect(token.expYear).toBe(2030);
    expect(Object.keys(token).sort()).toEqual(["brand", "expMonth", "expYear", "last4", "providerRef"]);
    expect(JSON.stringify(token)).not.toContain("4242424242424242");
    expect(JSON.stringify(token)).not.toContain("123");
    expect(getBillingProvider().key).toBe("mock");
  });

  it("declines cards ending 0002 and succeeds on normal cards", () => {
    const ok = mockProvider.charge({
      amount: 15000,
      currency: "NGN",
      providerPaymentRef: "mock_pm_x",
      last4: "4242",
      reference: "ref",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.providerRef).toMatch(/^mock_ch_/);

    const bad = mockProvider.charge({
      amount: 15000,
      currency: "NGN",
      providerPaymentRef: "mock_pm_x",
      last4: "0002",
      reference: "ref",
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.providerRef).toMatch(/^mock_ch_/);
      expect(bad.failureReason.toLowerCase()).toContain("declined");
    }

    const none = mockProvider.charge({ amount: 10, currency: "NGN", providerPaymentRef: "", last4: "4242", reference: "r" });
    expect(none.ok).toBe(false);
  });

  it("signs and verifies webhook payloads with HMAC-SHA256", () => {
    const body = JSON.stringify({ id: "evt_1", type: "checkout.completed" });
    const sig = signBillingWebhook(body, "topsecret");
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifyBillingSignature(body, sig, "topsecret")).toBe(true);
    expect(verifyBillingSignature(body, sig.replace("sha256=", ""), "topsecret")).toBe(true);
    expect(verifyBillingSignature(body, sig.toUpperCase().replace("SHA256=", "sha256="), "topsecret")).toBe(true);
    expect(verifyBillingSignature(body, `md5=${sig}`, "topsecret")).toBe(false);
    expect(verifyBillingSignature(`${body} `, sig, "topsecret")).toBe(false);
    expect(verifyBillingSignature(body, sig, "wrong")).toBe(false);
    expect(verifyBillingSignature(body, null, "topsecret")).toBe(false);
    expect(verifyBillingSignature(body, "sha256=deadbeef", "topsecret")).toBe(false);
    expect(verifyBillingSignature(body, sig, "")).toBe(false);
    expect(mockProvider.verifyWebhook(body, sig)).toBe(verifyBillingSignature(body, sig));
  });

  it("uses the env secret when configured and falls back in dev", () => {
    expect(billingWebhookSecret({ BILLING_WEBHOOK_SECRET: "abc" })).toBe("abc");
    expect(billingWebhookSecret({ NODE_ENV: "development" })).toBe("desknaija-billing-dev-secret");
    expect(billingWebhookSecret({ NODE_ENV: "production" })).toBe("");
    const body = "{}";
    const sig = signBillingWebhook(body);
    expect(verifyBillingSignature(body, sig)).toBe(true);
  });
});

describe("invoice HTML renderer", () => {
  const invoice: InvoiceView = {
    id: "11111111-1111-1111-1111-111111111111",
    tenantId: "22222222-2222-2222-2222-222222222222",
    subscriptionId: null,
    number: "DN-2026-000042",
    status: "paid",
    kind: "subscription",
    currency: "NGN",
    subtotal: 45000,
    total: 45000,
    amountPaid: 45000,
    amountDue: 0,
    periodStart: "2026-06-01T00:00:00.000Z",
    periodEnd: "2026-07-01T00:00:00.000Z",
    dueAt: "2026-06-01T00:00:00.000Z",
    paidAt: "2026-06-01T00:00:00.000Z",
    description: "Pro plan <monthly>",
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    items: [
      {
        id: "item-1",
        description: "Pro plan - monthly",
        quantity: 1,
        unitAmount: 45000,
        amount: 45000,
        kind: "plan",
        periodStart: "2026-06-01T00:00:00.000Z",
        periodEnd: "2026-07-01T00:00:00.000Z",
      },
    ],
    payments: [],
  };

  it("renders a printable sheet with escaped content", () => {
    const html = renderInvoiceHtml(invoice, "Acme <Ltd> & Co");
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("DN-2026-000042");
    expect(html).toContain("Acme &lt;Ltd&gt; &amp; Co");
    expect(html).toContain("Pro plan &lt;monthly&gt;");
    expect(html).not.toContain("<monthly>");
    expect(html).toContain("\u20a645,000");
    expect(html).toContain("Pro plan - monthly");
    expect(html).toContain("@media print");
  });

  it("falls back to the invoice description when no line items exist", () => {
    const html = renderInvoiceHtml({ ...invoice, items: [] }, "Acme");
    expect(html).toContain("Pro plan &lt;monthly&gt;");
    expect(html).toContain("Paid");
  });
});
