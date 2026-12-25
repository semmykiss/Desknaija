# Self-serve billing & subscriptions (Phase 4-B)

DeskNaija turns the platform owner console + license engine into a complete
self-serve SaaS billing loop: a workspace can start a paid plan from
`/dashboard/billing`, get invoices, upgrade with proration, schedule
downgrades, cancel/resume, and recover from failed renewals during a dunning
grace period. Operators see MRR, ARR, subscriptions and collections health in
`/owner/billing`.

Billing is built directly on `tenant_licenses` and `tenants.plan` /
`tenants.settings.features`, so activating a subscription immediately updates
the workspace's seats and module flags.

## Scope

- **Checkout** - choose Starter / Pro / Enterprise, monthly or yearly, pay with
  a card; the mock provider tokenises the card server-side.
- **Plans & cycles** - prices come from `src/lib/platform-engine.ts`
  (`PLANS`). Yearly billing charges **10 months for 12** (two months free).
  All amounts are whole Nigerian Naira (NGN); there is no tax in this phase.
- **Subscription lifecycle** - `active`, `past_due`, `cancelled`; renewal
  periods are one month or one year (calendar months, clamped to month end).
- **Invoices** - `DN-YYYY-NNNNNN`, kinds `subscription | renewal | proration`,
  statuses `open | paid | void | uncollectible`, line items + payment attempts.
- **Proration** - upgrades (higher plan rank or higher list price) apply
  immediately and charge the remaining fraction of the new period minus the
  unused old period. Downgrades (and cycle shortenings such as yearly to
  monthly) are scheduled for the period end and cost nothing now.
- **Cancellation** - `cancelAtPeriodEnd` keeps access until the paid period
  ends; `resume` removes the cancellation. A past-due subscription cancels
  immediately and blocks the license.
- **Dunning** - a failed renewal marks the subscription `past_due`, keeps the
  license active until the grace period ends, and retries on days **2, 5 and
  8**. After three failed retries the subscription is cancelled, the invoice is
  marked `uncollectible` and the license is suspended. Tenants can retry the
  open invoice manually from the dunning banner.
- **Payment methods** - tokenised cards only: brand, last four, expiry and
  cardholder are stored; PAN and CVC are never persisted or returned.
  Cards are soft-disabled (`is_active = false`) rather than deleted.
- **Webhooks** - `POST /api/billing/webhook` verifies an HMAC-SHA256
  `x-billing-signature: sha256=<hex>` header and de-duplicates events by
  `provider_event_id`. `checkout.completed` settles a pending checkout;
  `invoice.paid` settles an open invoice; other events are logged.
- **Cron** - `/api/cron/billing` finalises cancellations, applies scheduled
  downgrades, renews subscriptions, processes dunning retries and reports
  expiring trials.

## Data model (migration `0020_billing`)

New tables (all tenant-scoped, additive and reversible):

| Table | Purpose |
|---|---|
| `billing_customers` | One billing profile per tenant (name, email, provider ref) |
| `billing_payment_methods` | Tokenised cards (`brand`, `last4`, expiry, `is_default`, `is_active`) |
| `billing_subscriptions` | Plan, cycle, status, price, period, pending change, dunning state |
| `billing_invoices` | Invoice header, totals, period, due/paid timestamps, provider ref |
| `billing_invoice_items` | Line items incl. proration credit/charge rows |
| `billing_payments` | Every charge attempt (succeeded/failed) with reason and attempt number |
| `billing_checkout_sessions` | Pending/completed/failed/expired checkout with tokenised card |
| `billing_events` | Provider webhook ledger (`provider_event_id` unique) |

Migration `0020` also inserts the `billing.view` / `billing.manage`
permissions, grants both to `tenant_admin` and `billing.view` to `auditor`.
`tenants.plan` and `tenants.settings.features` continue to be the source of
truth for entitlements; billing only changes them through `syncTenantPlan`.

## Pricing

| Plan | Monthly | Yearly (10 × monthly) | Seats |
|---|---:|---:|---:|
| Starter | ₦15,000 | ₦150,000 | 5 |
| Pro | ₦45,000 | ₦450,000 | 25 |
| Enterprise | ₦150,000 | ₦1,500,000 | 100 |

Plan changes compare **plan rank first, then list price**. This means the
equal-price edge case (Starter yearly = ₦150,000 = Enterprise monthly) is an
upgrade with ₦0 due: the workspace moves immediately and the period end stays
unchanged.

## Statuses & labels

- Subscription: `active`, `past_due`, `cancelled`.
- Invoice: `open`, `paid`, `void`, `uncollectible`.
- Payment: `pending`, `succeeded`, `failed`.
- Checkout: `pending`, `completed`, `expired`, `failed`, `cancelled`
  (sessions expire after 30 minutes).
- Dunning: attempts 0-3, next attempt at day 2/5/8, grace ends day 10.

## Payment provider

`src/lib/billing-provider.ts` defines a small `BillingProvider` interface with
`tokenizeCard`, `charge` and `verifyWebhook`. The repo ships a deterministic
**mock** provider for development, demos and tests:

- Successful test card: `4242 4242 4242 4242`.
- Declined test card: any card ending in `0002`
  (`4000 0000 0000 0002`), used to exercise dunning.
- Token references look like `mock_pm_…`, `mock_ch_…`, `mock_sub_…`,
  `mock_cs_…`.
- Webhook secret: `BILLING_WEBHOOK_SECRET`; in development it falls back to
  `desknaija-billing-dev-secret`. **In production the secret must be set**, no
  fallback is used.

A real PSP (Paystack, Flutterwave, Stripe) plugs in by implementing
`BillingProvider` and returning it from `getBillingProvider()`.

## API

Tenant routes require a workspace session and `billing.view` / `billing.manage`
plus the `billing` feature flag (404 when the module is dark).

| Route | Method | Permission | Purpose |
|---|---|---|---|
| `/api/billing` | GET | `billing.view` | Current plan, license, usage, subscription, dunning, invoices, cards, catalogue |
| `/api/billing/checkout` | POST | `billing.manage` | Create a pending checkout session (validates plan/cycle/card) |
| `/api/billing/checkout/[id]` | GET / POST | view / manage | Read a session / confirm payment (mock provider callback) |
| `/api/billing/subscription` | GET / POST | view / manage | Summary; actions `change`, `cancel`, `resume`, `cancel_change`, `retry_payment` |
| `/api/billing/invoices` | GET | `billing.view` | List invoices (`limit` ≤ 200) |
| `/api/billing/invoices/[id]` | GET | `billing.view` | Invoice with line items and payment attempts |
| `/api/billing/invoices/[id]/download` | GET | `billing.view` | Printable HTML invoice (save as PDF) |
| `/api/billing/payment-methods` | GET / POST | view / manage | List / add a tokenised card |
| `/api/billing/payment-methods/[id]` | DELETE | `billing.manage` | Soft-disable a card and promote the next default |
| `/api/billing/webhook` | POST | signature | Provider webhook (no session; HMAC verified) |
| `/api/cron/billing` | GET / POST | `CRON_SECRET` or platform admin | Renewals, scheduled changes, dunning, trial reporting (`?asOf=ISO` / `{ asOf }`) |
| `/api/platform/billing` | GET | owner cookie | Operator billing overview (MRR/ARR, subscriptions, invoices) |

Checkout returns `402` when the provider declines and marks the session
`failed`; confirming a failed/expired session returns `409`/`410`, and
confirming a completed session is idempotent.

## RBAC & feature flag

- New permissions: `billing.view`, `billing.manage`.
- `tenant_admin`: both. `auditor`: view only. Support agents: none.
- `billing` is a tenant feature flag (`FEATURE_BILLING` env override). It is in
  the core feature set for Starter/Pro, so paying workspaces always keep
  billing; the flag can still kill-switch the module per tenant or deployment.

## UI

- `/dashboard/billing` - current plan/license, seat usage, trial banner,
  monthly/yearly plan grid, checkout + confirm step, upgrade/downgrade,
  cancel/resume, scheduled-change banner, dunning banner with **Retry payment**,
  invoices with expandable line items and printable download, payment methods.
- Sidebar entry **Billing & Plan** (CreditCard icon) appears with
  `billing.view`.
- Owner console:
  - `/owner` - **Subscription MRR / ARR**, outstanding invoices and a link to
    the billing console; trial conversion pool value.
  - `/owner/billing` - MRR/ARR, live/past-due/cancelled subscriptions,
    outstanding and collected invoice totals, subscription table, recent
    invoices.
  - `/owner/tenants/[id]` - billing snapshot card (plan/cycle/price, period
    end, pending change, cancellation, dunning state, lifetime paid,
    outstanding, open invoices, last invoice).

## Cron & operations

Run `POST /api/cron/billing` every few hours (or daily) with
`x-cron-secret: $CRON_SECRET` (or as a platform admin). The job is idempotent
for a given time window because subscriptions move out of the due state.

`?asOf=<ISO>` / `{ "asOf": "<ISO>" }` executes the job with a simulated clock,
which is how the live suite exercises renewals, dunning and suspensions without
waiting days.

Every lifecycle mutation writes a tenant audit row (`billing.*`) and mirrors
important events into `platform_audit_logs` (`platform.billing.*`) for
operators. Invoices/payments are history and are never hard-deleted.

## Verification

- `tests/billing-engine.test.ts` - 32 unit tests: pricing/cycles, month
  clamping, proration quotes (upgrade/downgrade/equal price/cycle switch),
  dunning schedule, Luhn/brand/expiry/CVC validation, checkout/plan/input
  validators, invoice numbering, provider tokenisation/decline/HMAC,
  invoice HTML escaping.
- `tests/billing-http.test.ts` - 7 live tests: trial summary, auth + RBAC,
  page render, declined/successful checkout, invoices/download/cards, prorated
  upgrade, scheduled downgrade/cancel/resume, webhook signature + idempotency,
  webhook checkout settlement, cancellation at period end via cron, dunning
  recovery and exhaustion/suspension, tenant isolation, owner billing metrics
  and pages.

```powershell
$env:RBAC_E2E="1"; $env:RBAC_BASE_URL="http://localhost:3001"
npx vitest run tests/billing-http.test.ts
```

## Production notes

- Implement a real provider adapter and set `BILLING_WEBHOOK_SECRET`; remove
  the mock fallback in production.
- Add tax/VAT, receipts by email and PSP-hosted checkout if required.
- A real provider verifies webhook timestamps/replay windows in addition to the
  HMAC; keep the `billing_events` idempotency ledger.
- Use a scheduler you trust (Vercel Cron, GitHub Actions, systemd timer) and
  monitor `results.renewals.pastDue`, `results.dunning.exhausted` and
  `invoices.outstandingNgn`.
- Card data never touches the database or logs. Keep it that way when adding a
  provider.
