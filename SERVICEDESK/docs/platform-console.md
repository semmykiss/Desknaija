# Phase 2l — Platform owner console

An operator-only back office at **`/owner`** for running the DeskNaija SaaS
estate: provision customer workspaces on their own subdomain, manage plans,
licenses, seats and expiry, add/disable platform operators and watch an
audited activity feed. Built to feel like a real SaaS operations console —
deliberately separate from workspace sessions.

## Highlights

- **Separate operator identity** — `platform_owners` accounts with their own
  login (`/owner/login`) and HMAC-signed, HttpOnly `desknaija_owner` cookie
  (12h TTL). Tenant NextAuth sessions can never open `/owner` or `/api/platform/*`;
  platform owners have no `users` row and can never open `/dashboard` or call
  tenant APIs.
- **Deployment kill switch** — `FEATURE_PLATFORM_CONSOLE=1` is required.
  When it is off, every `/owner` page returns 404 and `/api/platform/*`
  returns 404. (The flag is excluded from tenant plan entitlements.)
- **Workspace provisioning in one step** — workspace name, unique subdomain
  (`<slug>.<PLATFORM_ROOT_DOMAIN>`), plan, optional seat override and
  expiry, plus the first workspace owner (email + password). The service
  creates the tenant, default SLA policy, default tags, owner account, RBAC
  system roles/assignments, and an initial license.
- **Licensing & plans** —
  - Plan catalogue: **Trial (free, 14 days)**, **Starter (₦15,000/mo, 5 seats)**,
    **Pro (₦45,000/mo, 25 seats)** and **Enterprise (₦150,000/mo, 100 seats)**.
  - Each plan maps to tenant module flags; saving a plan updates
    `tenants.plan` and `tenants.settings.features` (e.g. workflow builder,
    SCIM, WhatsApp, Teams, Graph email on Pro; call center on Enterprise).
  - License fields: `plan`, `status` (`active` / `trialing` / `suspended` /
    `cancelled`), `seats` override, `expiresAt`, internal `notes`, unique
    `license_key` (`DN-XXXX-XXXX-XXXX-XXXX`). Expiry is derived (`expired`)
    and folded into the effective status.
  - **Suspension, cancellation and expiry block access immediately**:
    staff NextAuth sign-in, existing sessions / REST API / SCIM through
    `resolveActor`, public portal tenant resolution, and the chat widget
    (status reports offline; new conversations return 503). Reactivating
    restores access with no data loss.
  - **Seat enforcement** — staff invitations are refused with 403
    `seat_limit_reached` once active staff reach the license seats.
  - Unlicensed / legacy tenants (no `tenant_licenses` row) remain active and
    unrestricted for back-compat; migration `0019` backfills a license for
    every existing tenant and self-service signup auto-issues a 14-day trial.
- **Subdomain enforcement** — a hostname resolves to a workspace via exact
  `tenants.domain` or `<slug>.<PLATFORM_ROOT_DOMAIN>`. On a workspace
  subdomain, NextAuth credentials reject users of other workspaces and the
  dashboard layout double-checks host tenant vs session tenant. Raw
  `localhost` / IP hosts are ignored so local development on shared hosts is
  unchanged. Subdomain labels are validated (3–40 chars, `a-z0-9-`) with a
  reserved list (`admin`, `owner`, `www`, `api`, …).
- **Operator management** — add platform owners, soft-disable/reactivate
  them (never hard-deleted), self-deactivation and last-owner removal are
  refused; disabled owners' existing cookies stop working immediately.
- **Audit** — every operator action writes a `platform_audit_logs` row
  (actor, action, entity, details) and key actions (provisioning, license
  changes) also write a `tenant.created` / `platform.license.updated` row
  into the affected workspace's own audit log so workspace admins see
  operator changes. Existing `audit_logs` immutability triggers still apply.

## Env

```dotenv
FEATURE_PLATFORM_CONSOLE=1
PLATFORM_ROOT_DOMAIN="desknaija.localhost"   # or e.g. desknaija.ng
# PLATFORM_SESSION_SECRET=...                # defaults to NEXTAUTH_SECRET
```

Seeded demo operator: `owner@desknaija.demo` / `password123` (workspace logins
remain `admin@desknaija.demo` / `password123`). Re-run `npm run db:seed`
after migrating to refresh the demo license.

## Migration

`migrations/0019_platform_console.up.sql` / `.down.sql` (additive, reversible):

- `platform_owners` (unique email, password hash, `is_active`, `last_login_at`)
- `tenant_licenses` (one per tenant, plan/status/seats/expiry/notes/key, `created_by`)
- `platform_audit_logs` (operator audit trail)
- backfills `tenant_licenses` for existing tenants from `tenants.plan`

`migrations/0020_billing.up.sql` / `.down.sql` adds the self-serve billing
tables (`billing_customers`, `billing_payment_methods`,
`billing_subscriptions`, `billing_invoices`, `billing_invoice_items`,
`billing_payments`, `billing_checkout_sessions`, `billing_events`) and the
`billing.view` / `billing.manage` permissions. See
[docs/billing.md](billing.md).

## API (`/api/platform/*`)

All routes return 404 when the flag is off and 401 without an owner cookie
(except login).

| Route | Method | Purpose |
|---|---|---|
| `/api/platform/auth/login` | POST | Owner login; sets `desknaija_owner` cookie; audits `platform.login` |
| `/api/platform/auth/logout` | POST | Clear owner cookie |
| `/api/platform/auth/me` | GET | Current owner + root domain |
| `/api/platform/overview` | GET | Estate stats, plan mix, billed MRR/ARR, subscription/invoice counts, recent audit |
| `/api/platform/billing` | GET | Billing overview: MRR/ARR, subscription status counts, invoice totals, subscription list, recent invoices |
| `/api/platform/tenants` | GET / POST | List/filter (`search`, `plan`, `status`) / provision workspace |
| `/api/platform/tenants/[id]` | GET / PATCH | Workspace detail (+ staff, recent audit) / update license |
| `/api/platform/owners` | GET / POST | List / add platform owner |
| `/api/platform/owners/[id]` | PATCH | Activate / deactivate owner (`{ isActive }`) |
| `/api/platform/audit` | GET | Platform audit trail (`limit` ≤ 200) |

## UI

- `/owner/login` — dark split-screen operator sign-in.
- `/owner` - overview: subscription MRR/ARR and billing posture, plan
  mix, stat cards, latest workspaces and operator activity.
- `/owner/billing` - subscriptions and invoices: MRR/ARR, live/past-due
  subscriptions, outstanding vs collected invoices, subscription table with
  plan/cycle/renewal/dunning state and recent invoice feed.
- `/owner/tenants` — searchable/filterable directory with seat-usage bars,
  copyable subdomain URLs and a 3-step provisioning dialog.
- `/owner/tenants/[id]` - license editor (plan cards with entitlement
  chips, status, seats, expiry, internal notes), quick suspend / cancel /
  reactivate actions, access & identity card (workspace URL, slug, license
  key), **billing snapshot** (plan/cycle/price, period, pending change,
  cancellation, dunning, lifetime paid, outstanding, open invoices, last
  invoice), staff list and workspace audit tail.
- `/owner/owners` — platform owner accounts with add/toggle controls.
- `/owner/activity` — filterable audit trail with detail chips.

## Code map

- `src/lib/platform-engine.ts` — pure plans, slug/subdomain/host parsing,
  license validation/state, provisioning/owner validation, key formatting.
- `src/lib/platform-session.ts` — signed console session token helpers.
- `src/lib/services/licenses.ts` — license lookup/state, trial creation,
  seat cap helper, plan feature sync.
- `src/lib/tenant-host.ts` — host → tenant resolution.
- `src/lib/services/platform.ts` - provisioning, licensing, owner management,
  overview (incl. billed MRR/ARR), audit, console auth.
- `src/lib/billing-engine.ts`, `src/lib/billing-provider.ts`,
  `src/lib/billing-invoice-html.ts`, `src/lib/services/billing.ts` -
  pricing/proration/dunning engine, mock payment provider, invoice renderer,
  checkout/subscription/invoice/webhook/owner billing services.
- `src/app/api/billing/**`, `src/app/api/cron/billing`, `docs/billing.md` -
  self-serve billing API, webhook, cron and documentation.
- `src/app/dashboard/billing/page.tsx`, `src/components/billing-manager.tsx` -
  workspace billing UI.
- `src/lib/platform-http.ts`, `src/lib/owner-page.ts` — API/page guards.
- `src/app/api/platform/**`, `src/app/owner/**`,
  `src/components/owner/*` — routes, pages and client components.
- `src/lib/auth/options.ts`, `src/lib/authz/actor.ts`,
  `src/lib/portal.ts`, `src/lib/tenant-host.ts`,
  `src/app/dashboard/layout.tsx`, `src/app/api/agents/invite/route.ts`,
  `src/app/api/chat/widget/**`, `src/app/api/auth/signup/route.ts` —
  enforcement wiring.

## Verification

- `tests/platform-engine.test.ts` — 25 unit tests (plans, entitlements, slugs,
  host parsing, license validation/state/expiry, provisioning/owner input,
  session token signing/tamper/expiry).
- `tests/platform-http.test.ts` - 6 live tests (owner-only isolation, page
  guards, provisioning + collisions + validation, plan sync/seat caps/
  suspension/cancellation/expiry + widget blocking, subdomain host sign-in
  and dashboard enforcement via proxy and Host headers, owner management and
  session invalidation, dual audit trail).
- `tests/billing-engine.test.ts` (32 unit) and `tests/billing-http.test.ts`
  (7 live) cover the self-serve billing loop; see
  [docs/billing.md](billing.md#verification).
- Run live tests against a dev server with `FEATURE_PLATFORM_CONSOLE=1`:

```powershell
$env:RBAC_E2E="1"; $env:RBAC_BASE_URL="http://localhost:3001"
npx vitest run tests/platform-http.test.ts
```
