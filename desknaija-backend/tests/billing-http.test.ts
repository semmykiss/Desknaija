/**
 * Phase 4 - self-serve billing & subscriptions (live server, opt-in).
 *
 * Run with a dev server + migrated database + FEATURE_BILLING=1:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/billing-http.test.ts
 *
 * Covers trial summary, checkout (success, decline, validation, idempotency),
 * invoices + printable download, payment methods, upgrades with proration,
 * downgrades and cancellations, webhook signatures/idempotency, cron renewals,
 * dunning recovery + exhaustion/suspension, tenant isolation, RBAC and owner
 * console billing metrics.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";
import { signBillingWebhook } from "@/lib/billing-provider";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = process.env.RBAC_BASE_URL || "http://localhost:3000";
const CRON_SECRET = process.env.CRON_SECRET || "local-dev-cron-secret-9f2e41";
const WEBHOOK_SECRET = "desknaija-billing-dev-secret";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

const OWNER_EMAIL = "owner@desknaija.demo";
const OWNER_PASSWORD = "password123";

const GOOD_CARD = { cardholder: "Ada Billing", number: "4242424242424242", expMonth: 12, expYear: 2032, cvc: "123" };
const DECLINE_CARD = { cardholder: "Decline Test", number: "4000000000000002", expMonth: 12, expYear: 2032, cvc: "123" };
const SECOND_CARD = { cardholder: "Second Card", number: "5555555555554444", expMonth: 11, expYear: 2031, cvc: "456" };

const DAY = 24 * 60 * 60 * 1000;

function cookieHeader(c: Client): string {
  return [...c.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function fetchPage(path: string, cookie: string) {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie }, redirect: "manual" });
  const text = await res.text();
  return { status: res.status, location: res.headers.get("location"), text };
}

function cron(client: Client, asOf: Date) {
  return client.raw(`/api/cron/billing?asOf=${encodeURIComponent(asOf.toISOString())}`, {
    method: "POST",
    body: {},
    headers: { "x-cron-secret": CRON_SECRET },
  });
}

function signedWebhook(client: Client, payload: unknown, signatureOverride?: string | null) {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const signature = signatureOverride === undefined ? signBillingWebhook(raw, WEBHOOK_SECRET) : signatureOverride;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature) headers["x-billing-signature"] = signature;
  return fetch(`${BASE}/api/billing/webhook`, { method: "POST", headers, body: raw }).then(async (r) => ({
    status: r.status,
    body: await r.json().catch(() => null),
  }));
}

async function signupWorkspace(label: string, ownerEmail: string) {
  const anon = new Client(`signup-${label}`);
  const res = await anon.post("/api/auth/signup", {
    company: `Billing ${label} ${suffix}`,
    name: `Owner ${label}`,
    email: ownerEmail,
    password: PASSWORD,
  });
  expect(res.status, `signup ${label}`).toBe(201);
  const client = new Client(`tenant-${label}`);
  await client.login(ownerEmail, PASSWORD);
  return client;
}

run("Phase 4 self-serve billing & subscriptions (live server)", () => {
  const S: Record<string, any> = {};
  const aEmail = email("billing-a");
  const bEmail = email("billing-b");
  const cEmail = email("billing-c");

  beforeAll(async () => {
    S.anon = new Client("billing-anon");
    S.owner = new Client("platform-owner-billing");
    const login = await S.owner.post("/api/platform/auth/login", { email: OWNER_EMAIL, password: OWNER_PASSWORD });
    expect(login.status).toBe(200);

    S.a = await signupWorkspace("A", aEmail);
    const initial = await S.a.get("/api/billing");
    expect(initial.status).toBe(200);
    S.tenantAId = initial.body.tenant.id;
  });

  it("starts on a trial, enforces auth/RBAC and renders the billing page", async () => {
    // Anonymous and platform-owner sessions cannot touch tenant billing.
    expect((await S.anon.get("/api/billing")).status).toBe(401);
    expect((await S.anon.post("/api/billing/checkout", { plan: "starter", card: GOOD_CARD })).status).toBe(401);
    expect((await S.anon.get("/api/billing/invoices")).status).toBe(401);
    expect((await S.anon.post("/api/billing/subscription", { action: "cancel" })).status).toBe(401);
    expect((await S.owner.get("/api/billing")).status).toBe(401);
    expect((await S.owner.post("/api/billing/checkout", { plan: "starter", card: GOOD_CARD })).status).toBe(401);

    // Support agents have no billing permissions.
    const agent = new Client("agent-billing");
    await agent.login("ngozi@desknaija.demo", "password123");
    expect((await agent.get("/api/billing")).status).toBe(403);
    expect((await agent.get("/api/billing/invoices")).status).toBe(403);
    expect((await agent.post("/api/billing/checkout", { plan: "starter", card: GOOD_CARD })).status).toBe(403);
    expect((await agent.post("/api/billing/subscription", { action: "cancel" })).status).toBe(403);
    expect((await agent.post("/api/billing/payment-methods", { card: GOOD_CARD })).status).toBe(403);
    expect((await agent.del("/api/billing/payment-methods/11111111-1111-1111-1111-111111111111")).status).toBe(403);

    // Trial summary.
    const summary = (await S.a.get("/api/billing")).body;
    expect(summary.tenant.id).toBe(S.tenantAId);
    expect(summary.currency).toBe("NGN");
    expect(summary.provider).toBe("mock");
    expect(summary.plan).toBe("free");
    expect(summary.planName).toBe("Trial");
    expect(summary.subscription).toBeNull();
    expect(summary.trial.active).toBe(true);
    expect(summary.trial.daysLeft).toBeGreaterThan(0);
    expect(summary.trial.daysLeft).toBeLessThanOrEqual(14);
    expect(summary.trial.endsAt).toBeTruthy();
    expect(summary.license.blocked).toBe(false);
    expect(summary.license.licenseKey).toMatch(/^DN-/);
    expect(summary.usage.staff).toBe(1);
    expect(summary.usage.seats).toBe(10);
    expect(summary.invoices).toEqual([]);
    expect(summary.paymentMethods).toEqual([]);
    expect(summary.dunning.active).toBe(false);
    expect(summary.pendingChange).toBeNull();
    expect(summary.plans.map((p: any) => p.key)).toEqual(["starter", "pro", "enterprise"]);
    expect(summary.plans[0]).toMatchObject({ name: "Starter", monthly: 15000, yearly: 150000, seats: 5 });

    // Validation and empty-state errors.
    const badPlan = await S.a.post("/api/billing/checkout", { plan: "free", card: GOOD_CARD });
    expect(badPlan.status).toBe(400);
    const badLuhn = await S.a.post("/api/billing/checkout", {
      plan: "starter",
      card: { ...GOOD_CARD, number: "4242424242424241" },
    });
    expect(badLuhn.status).toBe(400);
    const badCycle = await S.a.post("/api/billing/checkout", {
      plan: "starter",
      billingCycle: "weekly",
      card: GOOD_CARD,
    });
    expect(badCycle.status).toBe(400);
    const badExpiry = await S.a.post("/api/billing/checkout", {
      plan: "starter",
      card: { ...GOOD_CARD, expMonth: 1, expYear: 2020 },
    });
    expect(badExpiry.status).toBe(400);
    const badCvc = await S.a.post("/api/billing/checkout", {
      plan: "starter",
      card: { ...GOOD_CARD, cvc: "12" },
    });
    expect(badCvc.status).toBe(400);

    expect((await S.a.post("/api/billing/subscription", { action: "nonsense" })).status).toBe(400);
    expect((await S.a.post("/api/billing/subscription", { action: "cancel" })).status).toBe(409);
    expect((await S.a.post("/api/billing/subscription", { action: "resume" })).status).toBe(409);
    expect((await S.a.post("/api/billing/subscription", { action: "retry_payment" })).status).toBe(409);
    expect((await S.a.post("/api/billing/subscription", { action: "cancel_change" })).status).toBe(409);
    expect((await S.a.post("/api/billing/payment-methods", { card: { ...GOOD_CARD, number: "1234" } })).status).toBe(400);
    expect((await S.a.get("/api/billing/checkout/11111111-1111-1111-1111-111111111111")).status).toBe(404);
    expect((await S.a.get("/api/billing/checkout/not-a-uuid")).status).toBe(404);
    expect((await S.a.get("/api/billing/invoices/11111111-1111-1111-1111-111111111111")).status).toBe(404);
    expect((await S.a.get("/api/billing/invoices/not-a-uuid")).status).toBe(404);
    expect((await S.a.get("/api/billing/invoices/11111111-1111-1111-1111-111111111111/download")).status).toBe(404);

    // The dashboard page renders for the workspace.
    const page = await fetchPage("/dashboard/billing", cookieHeader(S.a));
    expect(page.status).toBe(200);
    expect(page.text).toContain("Billing");
    expect(page.text).toContain("Trial");
    expect(page.text).toContain("Starter");
    expect(page.text).toContain("Enterprise");
  });

  it("handles declined and successful checkout, invoices, download and payment methods", async () => {
    // Declined card: creates a pending session, confirm fails with 402, session is marked failed.
    const decline = await S.a.post("/api/billing/checkout", {
      plan: "pro",
      billingCycle: "monthly",
      card: DECLINE_CARD,
    });
    expect(decline.status).toBe(201);
    expect(decline.body.session.status).toBe("pending");
    expect(decline.body.session.amount).toBe(45000);
    expect(decline.body.session.cardLast4).toBe("0002");
    expect(decline.body.checkoutUrl).toContain(decline.body.session.id);

    const failed = await S.a.post(`/api/billing/checkout/${decline.body.session.id}`, {});
    expect(failed.status).toBe(402);
    expect(String(failed.body.error)).toMatch(/declined/i);
    const failedSession = await S.a.get(`/api/billing/checkout/${decline.body.session.id}`);
    expect(failedSession.body.session.status).toBe("failed");
    expect(failedSession.body.session.lastError).toBeTruthy();
    expect((await S.a.post(`/api/billing/checkout/${decline.body.session.id}`, {})).status).toBe(409);

    let summary = (await S.a.get("/api/billing")).body;
    expect(summary.subscription).toBeNull();
    expect(summary.invoices).toEqual([]);

    // Successful checkout on a fresh session.
    const created = await S.a.post("/api/billing/checkout", {
      plan: "starter",
      billingCycle: "monthly",
      card: GOOD_CARD,
    });
    expect(created.status).toBe(201);
    const session = created.body.session;
    expect(session).toMatchObject({
      plan: "starter",
      billingCycle: "monthly",
      amount: 15000,
      status: "pending",
      cardBrand: "Visa",
      cardLast4: "4242",
    });
    expect(session.checkoutUrl).toBe(`/dashboard/billing?checkout=${session.id}`);
    expect(JSON.stringify(session)).not.toContain("4242424242424242");

    const pending = await S.a.get(`/api/billing/checkout/${session.id}`);
    expect(pending.status).toBe(200);
    expect(pending.body.session.status).toBe("pending");

    const confirmed = await S.a.post(`/api/billing/checkout/${session.id}`, {});
    expect(confirmed.status).toBe(200);
    summary = confirmed.body.summary;
    S.subA = summary.subscription;
    S.firstInvoiceA = summary.invoices[0];
    expect(summary.plan).toBe("starter");
    expect(summary.planName).toBe("Starter");
    expect(summary.trial.active).toBe(false);
    expect(summary.license).toMatchObject({
      status: "active",
      effectiveStatus: "active",
      blocked: false,
      seats: null,
      effectiveSeats: 5,
    });
    expect(summary.usage).toEqual({ staff: 1, seats: 5 });
    expect(summary.subscription).toMatchObject({
      plan: "starter",
      planName: "Starter",
      billingCycle: "monthly",
      status: "active",
      priceNgn: 15000,
      monthlyRecurringNgn: 15000,
      cancelAtPeriodEnd: false,
      pendingPlan: null,
      pendingChange: null,
      dunningAttempts: 0,
    });
    expect(summary.subscription.currentPeriodEnd > summary.subscription.currentPeriodStart).toBe(true);
    expect(summary.dunning.active).toBe(false);
    expect(summary.paymentMethods).toHaveLength(1);
    expect(summary.paymentMethods[0]).toMatchObject({
      brand: "Visa",
      last4: "4242",
      expMonth: 12,
      expYear: 2032,
      cardholder: "Ada Billing",
      isDefault: true,
      provider: "mock",
    });
    expect(summary.paymentMethods[0].id).toBeTruthy();
    expect(JSON.stringify(summary.paymentMethods)).not.toContain("4242424242424242");

    expect(summary.invoices).toHaveLength(1);
    const inv = summary.invoices[0];
    expect(inv).toMatchObject({
      status: "paid",
      kind: "subscription",
      currency: "NGN",
      subtotal: 15000,
      total: 15000,
      amountPaid: 15000,
      amountDue: 0,
    });
    expect(inv.number).toMatch(new RegExp(`^DN-${new Date().getUTCFullYear()}-\\d{6}$`));
    expect(inv.paidAt).toBeTruthy();

    // Idempotent confirm + one subscription per workspace.
    const again = await S.a.post(`/api/billing/checkout/${session.id}`, {});
    expect(again.status).toBe(200);
    expect(again.body.summary.subscription.id).toBe(summary.subscription.id);
    expect(again.body.summary.invoices).toHaveLength(1);
    const secondCheckout = await S.a.post("/api/billing/checkout", { plan: "pro", card: GOOD_CARD });
    expect(secondCheckout.status).toBe(409);

    // Tenant feature settings were synced to the paid plan.
    const settings = await S.a.get("/api/settings");
    expect(settings.status).toBe(200);
    expect(settings.body.plan).toBe("starter");
    expect(settings.body.settings.features.billing).toBe(true);
    expect(settings.body.settings.features.liveChat).toBe(true);
    expect(settings.body.settings.features.workflowBuilder).toBe(false);

    // Invoices list + detail + printable HTML.
    const list = await S.a.get("/api/billing/invoices");
    expect(list.status).toBe(200);
    expect(list.body.invoices).toHaveLength(1);
    const detail = await S.a.get(`/api/billing/invoices/${inv.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.invoice.items).toHaveLength(1);
    expect(detail.body.invoice.items[0]).toMatchObject({ quantity: 1, unitAmount: 15000, amount: 15000, kind: "plan" });
    expect(detail.body.invoice.payments).toHaveLength(1);
    expect(detail.body.invoice.payments[0]).toMatchObject({ status: "succeeded", amount: 15000, attempt: 1 });
    expect(detail.body.invoice.payments[0].providerRef).toMatch(/^mock_ch_/);

    const download = await fetch(`${BASE}/api/billing/invoices/${inv.id}/download`, {
      headers: { cookie: cookieHeader(S.a) },
    });
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toContain("text/html");
    expect(download.headers.get("content-disposition")).toContain(`${inv.number}.html`);
    const html = await download.text();
    expect(html).toContain(inv.number);
    expect(html).toContain(`Billing A ${suffix}`);
    expect(html).toContain("Starter plan - monthly billing cycle");
    expect(html).toContain("\u20a615,000");

    // Payment methods: add as default, then remove and fall back to the remaining card.
    const added = await S.a.post("/api/billing/payment-methods", { card: SECOND_CARD, makeDefault: true });
    expect(added.status).toBe(201);
    expect(added.body.paymentMethods).toHaveLength(2);
    const newest = added.body.paymentMethods.find((m: any) => m.last4 === "4444");
    expect(newest).toMatchObject({ brand: "Mastercard", isDefault: true, cardholder: "Second Card" });
    expect(added.body.paymentMethods.find((m: any) => m.last4 === "4242").isDefault).toBe(false);

    const removed = await S.a.del(`/api/billing/payment-methods/${newest.id}`);
    expect(removed.status).toBe(200);
    expect(removed.body.paymentMethods).toHaveLength(1);
    expect(removed.body.paymentMethods[0]).toMatchObject({ last4: "4242", isDefault: true });
    expect((await S.a.del(`/api/billing/payment-methods/${newest.id}`)).status).toBe(404);
  });

  it("upgrades immediately with proration and schedules downgrades/cancellations", async () => {
    const before = (await S.a.get("/api/billing")).body;
    const beforeCount = before.invoices.length;

    // Upgrade starter -> enterprise monthly: prorated remainder of the current period.
    const upgraded = await S.a.post("/api/billing/subscription", {
      action: "change",
      plan: "enterprise",
      billingCycle: "monthly",
    });
    expect(upgraded.status).toBe(200);
    expect(upgraded.body.outcome).toBe("upgraded");
    expect(upgraded.body.amountDue).toBeGreaterThan(134000);
    expect(upgraded.body.amountDue).toBeLessThanOrEqual(135000);
    expect(upgraded.body.invoice).toMatchObject({ status: "paid", kind: "proration", total: upgraded.body.amountDue });
    expect(upgraded.body.invoice.items).toHaveLength(2);
    expect(upgraded.body.invoice.items[0].kind).toBe("proration_credit");
    expect(upgraded.body.invoice.items[0].amount).toBeLessThan(0);
    expect(upgraded.body.invoice.items[1].kind).toBe("proration_charge");
    expect(upgraded.body.invoice.items[1].amount).toBeGreaterThan(0);

    const afterUpgrade = upgraded.body.summary;
    expect(afterUpgrade.subscription).toMatchObject({
      plan: "enterprise",
      planName: "Enterprise",
      billingCycle: "monthly",
      priceNgn: 150000,
      pendingPlan: null,
    });
    expect(afterUpgrade.plan).toBe("enterprise");
    expect(afterUpgrade.usage.seats).toBe(100);
    expect(afterUpgrade.invoices).toHaveLength(beforeCount + 1);
    const settings = await S.a.get("/api/settings");
    expect(settings.body.plan).toBe("enterprise");
    expect(settings.body.settings.features.callCenter).toBe(true);
    expect(settings.body.settings.features.workflowBuilder).toBe(true);

    // Invalid changes.
    expect((await S.a.post("/api/billing/subscription", { action: "change", plan: "free" })).status).toBe(400);
    expect(
      (await S.a.post("/api/billing/subscription", { action: "change", plan: "enterprise", billingCycle: "monthly" })).status
    ).toBe(400);

    // Downgrade enterprise -> pro monthly: scheduled for period end, nothing charged.
    const invoiceCountNow = afterUpgrade.invoices.length;
    const downgrade = await S.a.post("/api/billing/subscription", {
      action: "change",
      plan: "pro",
      billingCycle: "monthly",
    });
    expect(downgrade.status).toBe(200);
    expect(downgrade.body.outcome).toBe("scheduled");
    expect(downgrade.body.amountDue).toBe(0);
    expect(downgrade.body.invoice).toBeNull();
    let summary = downgrade.body.summary;
    expect(summary.subscription.plan).toBe("enterprise");
    expect(summary.subscription.pendingChange).toEqual({ plan: "pro", planName: "Pro", billingCycle: "monthly" });
    expect(summary.pendingChange).toEqual({ plan: "pro", planName: "Pro", billingCycle: "monthly" });
    expect(summary.invoices).toHaveLength(invoiceCountNow);

    // Requesting the current plan while a downgrade is scheduled clears the schedule.
    const cancelledPending = await S.a.post("/api/billing/subscription", {
      action: "change",
      plan: "enterprise",
      billingCycle: "monthly",
    });
    expect(cancelledPending.status).toBe(200);
    expect(cancelledPending.body.outcome).toBe("scheduled_cancelled");
    expect(cancelledPending.body.summary.subscription.pendingChange).toBeNull();

    // Schedule again, then clear with cancel_change.
    await S.a.post("/api/billing/subscription", { action: "change", plan: "pro", billingCycle: "monthly" });
    const cleared = await S.a.post("/api/billing/subscription", { action: "cancel_change" });
    expect(cleared.status).toBe(200);
    expect(cleared.body.summary.subscription.pendingChange).toBeNull();
    expect((await S.a.post("/api/billing/subscription", { action: "cancel_change" })).status).toBe(409);

    // Cancel at period end, idempotent, then resume.
    const cancelled = await S.a.post("/api/billing/subscription", { action: "cancel" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.summary.subscription.cancelAtPeriodEnd).toBe(true);
    expect(cancelled.body.summary.subscription.status).toBe("active");
    expect((await S.a.post("/api/billing/subscription", { action: "cancel" })).status).toBe(200);
    const resumed = await S.a.post("/api/billing/subscription", { action: "resume" });
    expect(resumed.status).toBe(200);
    expect(resumed.body.summary.subscription.cancelAtPeriodEnd).toBe(false);
    const noChange = await S.a.post("/api/billing/subscription", { action: "resume" });
    expect(noChange.status).toBe(200);
    expect(noChange.body.summary.subscription.cancelAtPeriodEnd).toBe(false);
  });

  it("verifies webhook signatures and de-duplicates provider events", async () => {
    const event = { id: `evt_ping_${suffix}`, type: "billing.ping", data: { hello: "world" } };

    expect((await signedWebhook(S.anon, event, null)).status).toBe(401);
    expect((await signedWebhook(S.anon, event, "sha256=" + "0".repeat(64))).status).toBe(401);

    const badJson = await signedWebhook(S.anon, "{not valid json");
    expect(badJson.status).toBe(400);
    const missing = await signedWebhook(S.anon, { type: "billing.ping" });
    expect(missing.status).toBe(400);

    const first = await signedWebhook(S.anon, event);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, duplicate: false, eventId: event.id, type: "billing.ping", result: "ignored" });

    const second = await signedWebhook(S.anon, event);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ ok: true, duplicate: true, eventId: event.id, type: "billing.ping" });
  });

  it("settles checkout via webhook and cancels at period end via cron", async () => {
    const c = await signupWorkspace("C", cEmail);
    const cSummary = (await c.get("/api/billing")).body;
    const tenantCId = cSummary.tenant.id;
    S.c = c;
    S.tenantCId = tenantCId;

    // Tenant isolation: workspace C cannot read workspace A's invoice or download it.
    expect((await c.get(`/api/billing/invoices/${S.firstInvoiceA.id}`)).status).toBe(404);
    expect((await c.get(`/api/billing/invoices/${S.firstInvoiceA.id}/download`)).status).toBe(404);

    const created = await c.post("/api/billing/checkout", {
      plan: "starter",
      billingCycle: "yearly",
      card: GOOD_CARD,
    });
    expect(created.status).toBe(201);
    const sessionId = created.body.session.id;
    expect(created.body.session.amount).toBe(150000);

    const event = {
      id: `evt_checkout_${suffix}`,
      type: "checkout.completed",
      data: { sessionId },
    };
    const webhook = await signedWebhook(S.anon, event);
    expect(webhook.status).toBe(200);
    expect(webhook.body).toMatchObject({ ok: true, duplicate: false, result: "checkout_completed" });

    const settled = (await c.get("/api/billing")).body;
    expect(settled.subscription).toMatchObject({
      plan: "starter",
      billingCycle: "yearly",
      status: "active",
      priceNgn: 150000,
      monthlyRecurringNgn: 12500,
    });
    expect(settled.invoices).toHaveLength(1);
    expect(settled.invoices[0]).toMatchObject({ status: "paid", total: 150000, amountPaid: 150000 });

    // Duplicate delivery is ignored and confirming the completed session is idempotent.
    const dup = await signedWebhook(S.anon, event);
    expect(dup.status).toBe(200);
    expect(dup.body.duplicate).toBe(true);
    const confirmAgain = await c.post(`/api/billing/checkout/${sessionId}`, {});
    expect(confirmAgain.status).toBe(200);
    expect(confirmAgain.body.summary.invoices).toHaveLength(1);

    // Cancel at period end, then run cron after the period ends.
    const cancelled = await c.post("/api/billing/subscription", { action: "cancel" });
    expect(cancelled.status).toBe(200);
    const periodEnd = new Date(settled.subscription.currentPeriodEnd);
    const runAt = new Date(periodEnd.getTime() + 60 * 60 * 1000);
    const result = await cron(S.anon, runAt);
    expect(result.status).toBe(200);
    expect(result.body.results.renewals.cancelled).toBeGreaterThanOrEqual(1);

    // Workspace C is now cancelled and blocked; owner console sees it.
    const detail = await S.owner.get(`/api/platform/tenants/${tenantCId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.tenant.license.status).toBe("cancelled");
    expect(detail.body.tenant.license.blocked).toBe(true);
    expect(detail.body.tenant.billing.subscription.status).toBe("cancelled");
    expect(detail.body.tenant.billing.subscription.cancelAtPeriodEnd).toBe(false);
    expect([401, 403]).toContain((await c.get("/api/billing")).status);
  });

  it("runs renewal dunning, recovers on manual retry and suspends after retries are exhausted", async () => {
    const b = await signupWorkspace("B", bEmail);
    S.b = b;
    const bSummary = (await b.get("/api/billing")).body;
    const tenantBId = bSummary.tenant.id;
    S.tenantBId = tenantBId;

    // Start pro monthly.
    const checkout = await b.post("/api/billing/checkout", { plan: "pro", billingCycle: "monthly", card: GOOD_CARD });
    expect(checkout.status).toBe(201);
    const started = await b.post(`/api/billing/checkout/${checkout.body.session.id}`, {});
    expect(started.status).toBe(200);
    const initialSub = started.body.summary.subscription;
    expect(initialSub).toMatchObject({ plan: "pro", status: "active", priceNgn: 45000 });
    S.invoiceStartB = started.body.summary.invoices[0];

    // Put the decline test card on file as default, then roll time to the end of the period.
    const badCard = await b.post("/api/billing/payment-methods", { card: DECLINE_CARD, makeDefault: true });
    expect(badCard.status).toBe(201);
    expect(badCard.body.paymentMethods.find((m: any) => m.isDefault).last4).toBe("0002");

    const renewAt = new Date(new Date(initialSub.currentPeriodEnd).getTime() + 60 * 60 * 1000);
    const renewal = await cron(S.anon, renewAt);
    expect(renewal.status).toBe(200);
    expect(renewal.body.results.renewals.pastDue).toBeGreaterThanOrEqual(1);

    let summary = (await b.get("/api/billing")).body;
    expect(summary.subscription).toMatchObject({
      status: "past_due",
      plan: "pro",
      dunningAttempts: 0,
      dunningStartedAt: renewAt.toISOString(),
      dunningNextAttemptAt: new Date(renewAt.getTime() + 2 * DAY).toISOString(),
    });
    expect(summary.dunning).toMatchObject({
      active: true,
      attempts: 0,
      maxAttempts: 3,
      openInvoiceId: summary.invoices[0].id,
    });
    expect(summary.dunning.nextAttemptAt).toBe(new Date(renewAt.getTime() + 2 * DAY).toISOString());
    expect(summary.dunning.graceEndsAt).toBe(new Date(renewAt.getTime() + 10 * DAY).toISOString());
    expect(summary.invoices[0]).toMatchObject({ status: "open", kind: "renewal", total: 45000, amountDue: 45000 });
    // Grace period: workspace stays usable, license active until grace end.
    expect(summary.license.effectiveStatus).toBe("active");
    expect(summary.license.blocked).toBe(false);
    expect(summary.license.expiresAt).toBe(new Date(renewAt.getTime() + 10 * DAY).toISOString());
    expect((await b.get("/api/tickets")).status).toBe(200);

    // First automatic retry on day 2 fails too.
    const retry1At = new Date(renewAt.getTime() + 2 * DAY + 60 * 1000);
    const run1 = await cron(S.anon, retry1At);
    expect(run1.status).toBe(200);
    expect(run1.body.results.dunning.failed).toBeGreaterThanOrEqual(1);
    summary = (await b.get("/api/billing")).body;
    expect(summary.subscription.status).toBe("past_due");
    expect(summary.dunning.attempts).toBe(1);
    expect(summary.subscription.dunningNextAttemptAt).toBe(new Date(renewAt.getTime() + 5 * DAY).toISOString());
    expect(summary.license.effectiveStatus).toBe("active");

    // Fix the card and retry payment manually: subscription recovers, invoice is paid.
    const goodCard = await b.post("/api/billing/payment-methods", { card: GOOD_CARD, makeDefault: true });
    expect(goodCard.status).toBe(201);
    const retried = await b.post("/api/billing/subscription", { action: "retry_payment" });
    expect(retried.status).toBe(200);
    summary = retried.body.summary;
    expect(summary.subscription).toMatchObject({
      status: "active",
      dunningAttempts: 0,
      dunningStartedAt: null,
      dunningNextAttemptAt: null,
      graceEndsAt: null,
    });
    expect(summary.dunning.active).toBe(false);
    expect(summary.license.effectiveStatus).toBe("active");
    expect(summary.license.blocked).toBe(false);
    const renewalInvoice = summary.invoices.find((i: any) => i.kind === "renewal" && i.status === "paid");
    expect(renewalInvoice).toBeTruthy();
    expect(renewalInvoice.amountPaid).toBe(45000);
    expect((await b.post("/api/billing/subscription", { action: "retry_payment" })).status).toBe(409);

    // Put the declining card back and fail the next renewal, then exhaust all three retries.
    const badAgain = await b.post("/api/billing/payment-methods", { card: DECLINE_CARD, makeDefault: true });
    expect(badAgain.status).toBe(201);
    const nextRenewAt = new Date(new Date(summary.subscription.currentPeriodEnd).getTime() + 60 * 60 * 1000);
    const runFail = await cron(S.anon, nextRenewAt);
    expect(runFail.status).toBe(200);
    expect(runFail.body.results.renewals.pastDue).toBeGreaterThanOrEqual(1);
    summary = (await b.get("/api/billing")).body;
    expect(summary.subscription.status).toBe("past_due");
    expect(summary.dunning.attempts).toBe(0);

    const ok2 = await cron(S.anon, new Date(nextRenewAt.getTime() + 2 * DAY + 60 * 1000));
    expect(ok2.status).toBe(200);
    summary = (await b.get("/api/billing")).body;
    expect(summary.dunning.attempts).toBe(1);
    expect(summary.license.blocked).toBe(false);

    const ok3 = await cron(S.anon, new Date(nextRenewAt.getTime() + 5 * DAY + 60 * 1000));
    expect(ok3.status).toBe(200);
    summary = (await b.get("/api/billing")).body;
    expect(summary.dunning.attempts).toBe(2);
    expect(summary.license.blocked).toBe(false);

    const exhaustedAt = new Date(nextRenewAt.getTime() + 8 * DAY + 60 * 1000);
    const ok4 = await cron(S.anon, exhaustedAt);
    expect(ok4.status).toBe(200);
    expect(ok4.body.results.dunning.exhausted).toBeGreaterThanOrEqual(1);

    // Subscription cancelled, invoice uncollectible, license suspended and workspace blocked.
    const ownerDetail = await S.owner.get(`/api/platform/tenants/${tenantBId}`);
    expect(ownerDetail.status).toBe(200);
    expect(ownerDetail.body.tenant.license.status).toBe("suspended");
    expect(ownerDetail.body.tenant.license.blocked).toBe(true);
    expect(ownerDetail.body.tenant.billing.subscription).toMatchObject({
      status: "cancelled",
      dunningAttempts: 3,
      dunningNextAttemptAt: null,
    });
    expect(ownerDetail.body.tenant.billing.dunning.active).toBe(false);
    expect(ownerDetail.body.tenant.billing.outstandingNgn).toBeGreaterThanOrEqual(45000);
    expect([401, 403]).toContain((await b.get("/api/billing")).status);
    expect([401, 403]).toContain((await b.get("/api/tickets")).status);

    // The suspended workspace cannot start a new checkout or be unlocked via public API.
    const blockedCheckout = await b.post("/api/billing/checkout", { plan: "starter", card: GOOD_CARD });
    expect([401, 403]).toContain(blockedCheckout.status);
  });

  it("surfaces billing metrics and pages in the platform owner console", async () => {
    // Cron auth: anonymous and tenant users are rejected.
    expect((await S.anon.get("/api/cron/billing")).status).toBe(401);
    expect((await S.anon.post("/api/cron/billing", {})).status).toBe(401);
    expect((await S.a.get("/api/cron/billing")).status).toBe(403);
    const badAsOf = await S.anon.raw("/api/cron/billing?asOf=not-a-date", {
      method: "GET",
      headers: { "x-cron-secret": CRON_SECRET },
    });
    expect(badAsOf.status).toBe(400);
    const okCron = await S.anon.raw("/api/cron/billing?asOf=" + encodeURIComponent(new Date().toISOString()), {
      method: "GET",
      headers: { "x-cron-secret": CRON_SECRET },
    });
    expect(okCron.status).toBe(200);
    expect(okCron.body).toMatchObject({ ok: true });
    // The owner console session is not a tenant platform-admin session.
    expect((await S.owner.get("/api/cron/billing")).status).toBe(401);

    const overview = await S.owner.get("/api/platform/overview");
    expect(overview.status).toBe(200);
    expect(overview.body.billing.mrrNgn).toBeGreaterThan(0);
    expect(overview.body.billing.arrNgn).toBe(overview.body.billing.mrrNgn * 12);
    expect(overview.body.billing.subscriptions.active).toBeGreaterThanOrEqual(1);
    expect(overview.body.billing.subscriptions.cancelled).toBeGreaterThanOrEqual(2);
    expect(overview.body.billing.invoices.total).toBeGreaterThanOrEqual(4);
    expect(overview.body.billing.invoices.paid).toBeGreaterThanOrEqual(3);
    expect(overview.body.billing.invoices.uncollectible).toBeGreaterThanOrEqual(1);

    const billing = await S.owner.get("/api/platform/billing");
    expect(billing.status).toBe(200);
    expect(billing.body.mrrNgn).toBeGreaterThan(0);
    expect(billing.body.arrNgn).toBe(billing.body.mrrNgn * 12);
    expect(billing.body.subscriptionsList.some((s: any) => s.tenantId === S.tenantAId && s.status === "active")).toBe(true);
    expect(billing.body.subscriptionsList.some((s: any) => s.tenantId === S.tenantBId && s.status === "cancelled")).toBe(true);
    expect(billing.body.recentInvoices.some((i: any) => i.tenantId === S.tenantBId && i.status === "uncollectible")).toBe(true);

    const tenantA = await S.owner.get(`/api/platform/tenants/${S.tenantAId}`);
    expect(tenantA.status).toBe(200);
    expect(tenantA.body.tenant.billing.subscription).toMatchObject({ plan: "enterprise", status: "active" });
    expect(tenantA.body.tenant.billing.lifetimePaidNgn).toBeGreaterThan(150000);
    expect(tenantA.body.tenant.billing.paymentMethods).toBeGreaterThanOrEqual(1);
    expect(tenantA.body.tenant.billing.lastInvoice).toBeTruthy();

    // Owner pages render with the new billing views.
    const ownerCookie = cookieHeader(S.owner);
    const billingPage = await fetchPage("/owner/billing", ownerCookie);
    expect(billingPage.status).toBe(200);
    expect(billingPage.text).toContain("Subscriptions");
    expect(billingPage.text).toContain(`Billing A ${suffix}`);
    expect(billingPage.text).toContain("MRR from subscriptions");

    const overviewPage = await fetchPage("/owner", ownerCookie);
    expect(overviewPage.status).toBe(200);
    expect(overviewPage.text).toContain("Subscription MRR");
    expect(overviewPage.text).toContain("Open billing console");

    // Billing API/page remain forbidden to platform owners (no tenant session).
    expect((await S.owner.get("/api/platform/billing")).status).toBe(200);
    expect((await S.anon.get("/api/platform/billing")).status).toBe(401);
  });
});
