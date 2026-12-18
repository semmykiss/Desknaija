# Phase 1 — Foundations & core uplift

Phase 1 builds on the Phase 0 RBAC base: tenant-isolation hardening, identity
(Entra OIDC + MFA fallback), ticket taxonomy (types, custom fields),
attachments with scanning, ticket relationships (merge, parent/child,
duplicate detection), richer search, queues/routing/escalations, multi-policy
SLAs with Nigerian-timezone awareness and warnings, and the portal/KB/service
catalogue.

Work is delivered in reviewed sub-phases, each with migrations, tests and docs:

| Sub-phase | Scope | Status |
|---|---|---|
| 1a | SLA monitor: at-risk warnings, breach escalation, `sla.*` automation events, alert ledger | ✅ done |
| 1b | Ticket types + custom fields | ✅ done |
| 1c | Attachments with AV scanning | ✅ done |
| 1d | Merge, parent/child, duplicate detection, search uplift | ✅ done |
| 1e | Shared queues (routing/escalations covered by 1a + automations) | ✅ done |
| 1f | Entra OIDC + TOTP MFA fallback | ✅ done |
| 1g | Service catalogue + KB categories | ✅ done |
| 1h | Tenant-isolation test suite + login auditing | ✅ done |

---

## 1a — SLA monitor: warnings, escalation, SLA-event automations

### What changed

- **Alert ledger** (`sla_alerts`, migration `0003_phase1_sla_alerts`): a
  `(ticket_id, kind)` pair is announced **exactly once**. Kinds:
  `fr_at_risk`, `res_at_risk`, `fr_breached`, `res_breached`.
- **Monitor service** (`src/lib/services/sla-monitor.ts`):
  - `planSlaAlerts(ticket, now, atRiskPercent)` — pure planner. Pending tickets
    pause the clock; resolved/closed are final; a passed deadline reports
    breach, never at-risk.
  - `fireSlaAlerts(tenantId, ticket, now)` — claims due kinds in the ledger,
    notifies assignee + followers (warnings) or additionally the **manager
    tier** (breaches, when escalation is on), writes a timeline event and runs
    the tenant's `sla.at_risk` / `sla.breached` automation rules.
  - `runSlaMonitor(tenantId, { now })` — full sweep used by the cron.
- **Manager tier** = active users with a **tenant-scoped** assignment whose
  role bundles `ticket.assign` (`tenantScopedUserIds` in the RBAC service).
  Tenant admins and tenant-scoped department managers qualify; group-scoped
  supervisors and plain agents do not.
- **Cron** (`/api/cron/sla`) now runs `runSlaMonitor` per tenant and returns
  `{ checked, updated, breached, alertsFired, notifications }`.
- **Per-request refresh**: `refreshStoredSla` (called after replies/updates)
  shares the same idempotent firing path, so warnings appear even between cron
  runs.
- **Automations** gained trigger events `sla.at_risk` and `sla.breached`
  (selectable in the UI), and rule selection now honours the Phase 0
  department/group scope columns. `assign_team` also updates `group_id` and
  notifies **active** members only; least-loaded routing skips deactivated
  users.
- **Settings**: new `sla` block — `warningsEnabled` (default on),
  `atRiskPercent` (default 0.25, i.e. 25% of the window remaining),
  `escalateToManagers` (default on). Editable in Settings → Workspace →
  **SLA monitoring**.
- **Feature flag**: `slaMonitor` (env `FEATURE_SLA_MONITOR`, per-tenant
  `features.slaMonitor`). Off ⇒ no alerts fire (status recomputation still
  runs, as before). New signups and the demo seed enable it.

### Timezone & holidays

SLA maths stays in `src/lib/services/sla.ts`: West Africa Time (UTC+1, no DST)
wall-clock arithmetic, configurable business hours (default Mon–Fri 09:00–18:00
WAT) and the editable Nigerian holiday list. `businessHoursOnly: false`
policies run on wall-clock time (used by the timing test and 24/7 plans).

### Tests

- `tests/sla-monitor.test.ts` — 10 pure unit tests: thresholds, boundaries,
  independent fr/res windows, responded tickets, pending pause, final states,
  zero-length windows.
- `tests/sla-http.test.ts` (opt-in, `RBAC_E2E=1`, needs `CRON_SECRET`) — real
  tenant, 1-minute/2-minute policy, waits out the windows: at-risk warning at
  ~75% consumed, breach + manager escalation + `sla.breached` automation tag at
  the deadline, idempotent re-run, cron auth refusal.

### Rollback

Turn `slaMonitor` off (Settings → feature flags or `FEATURE_SLA_MONITOR=0`):
alerts stop firing immediately; nothing else changes. Migration `0003` can be
rolled back with `npm run migrate -- down 3` (drops only `sla_alerts`).

---

## 1b — Ticket types + custom fields

### What changed

- **Ticket type catalogue** (`ticket_types`, migration `0004`): editable per
  tenant. The four built-in types (question / incident / problem / feature) are
  seeded for every tenant — existing tenants by the migration, new workspaces
  by `provisionTenantRbac` and the seed script. `tickets.type` stores the slug
  (column widened 20 → 60 chars); types can be scoped to a department
  (`department_id` null = tenant-wide) and deactivated without breaking old
  tickets.
- **Custom fields** (`custom_fields`): text / textarea / number / date / select /
  multiselect / checkbox, with help text, required flag, department scope and
  options. Values are stored in the existing `tickets.custom_fields` jsonb
  (keyed by field slug) — no join table in Phase 1.
- **Server-side validation** (`src/lib/services/ticket-fields.ts`): on ticket
  create and update, the type must be an active catalogue slug applicable to the
  ticket's department, every supplied value must match its field type, required
  fields applicable to the department must be answered, and unknown keys are
  dropped. Department-scoped fields only apply to tickets in that department.
- **API**: `ticket-types` and `custom-fields` join the scoped `/api/manage/*`
  resources (view: `ticket.view`, manage: `category.manage`, department scope
  enforced). New `GET /api/ticket-fields?departmentId=…` returns the active
  types + fields for forms. Ticket create/PATCH accept `type` +
  `customFields` (PATCH merges with stored values for required-field checks).
- **UI**: Organisation → **Ticket setup** tab (types + fields: create,
  deactivate/reactivate, department scope); the new-ticket form gained a
  department selector, catalogue-driven type picker and dynamic field inputs
  (fetched per selected department).
- **Feature flag**: `customFields` (env `FEATURE_CUSTOM_FIELDS`, per-tenant
  `features.customFields`). Off ⇒ validation is skipped, the form hides fields
  and `/api/ticket-fields` reports `enabled: false`. On for new signups and the
  demo seed.

### Tests

- `tests/ticket-fields.test.ts` — pure validation matrix: every field type,
  bounds, option lists, required-field semantics (incl. `false`/`0` as present).
- `tests/ticket-fields-http.test.ts` (opt-in, `RBAC_E2E=1`) — seeded built-in
  types, tenant-admin vs agent management rights, unknown type / missing
  required / invalid option refusals, happy path stored on the ticket, PATCH
  merge + refusal, department scoping of types and fields (wrong-department
  type refused; Finance-only required field ignored on Ops tickets), department
  manager confined to their own department, `/api/ticket-fields` scoping, and
  flag-off passthrough.

### Rollback

Turn `customFields` off: validation and UI disappear, tickets keep their stored
values (ignored). Migration `0004` rolls back with `npm run migrate -- down 4`
(drops the two tables; the widened `tickets.type` column is intentionally left
in place).

---

## 1c — Attachments with virus scanning

### What changed

- **Storage**: files live on disk under `ATTACHMENT_DIR` (default `./uploads`,
  gitignored) with tenant/ticket-scoped storage keys; the `attachments` table
  (migration `0005`) is the metadata + scan ledger: file name, MIME, size,
  sha256, `scan_status` (`pending | clean | infected | rejected | failed`),
  soft-delete flag. Attachments are **never hard-deleted** — the row and the
  audit trail survive removal.
- **Upload policy** (pure, unit tested): extension allowlist (images, PDF,
  Office, txt/csv, zip), MIME-vs-extension consistency check, empty-file and
  size limits (`ATTACHMENT_MAX_MB`, default 10). Oversize → 413, bad type →
  400.
- **Scanning**: `ATTACHMENT_AV_COMMAND` runs with the stored file path; exit 0
  = clean, 1 = infected, anything else = **failed closed** (upload rejected,
  bytes removed, ledger row kept, audited). Without the env var a stub scanner
  accepts files and records that no AV is configured — fine for local dev, but
  **production must set a real scanner** (e.g. `clamdscan --no-summary`).
- **API**:
  - `POST /api/tickets/[id]/attachments` (multipart `file`) — requires ticket
    visibility **plus** the right to act on it (`ticket.reply` / `ticket.note` /
    `ticket.update`).
  - `GET /api/tickets/[id]/attachments` — list for visible-ticket holders.
  - `GET /api/attachments/[id]` — download; visibility enforced through the
    parent ticket (404 when invisible), clean-scan required, safe headers
    (`Content-Disposition: attachment`, `nosniff`, `private, no-store`).
  - `DELETE /api/attachments/[id]` — soft delete; uploader or anyone with
    `ticket.update` on the parent ticket.
- **UI**: the ticket detail gained an Attachments panel — multi-file upload,
  scan-status badges, download links, remove (uploader/manager), and inline
  errors (oversize, blocked, scanner unavailable).
- **Feature flag**: `attachments` (env `FEATURE_ATTACHMENTS`, per-tenant
  `features.attachments`). Off ⇒ the module 404s everywhere. On for new
  signups and the demo seed.

### Tests

- `tests/attachments.test.ts` — pure policy: allowlist/MIME consistency, size
  limits, scanner exit-code mapping, disk-name sanitisation (path traversal is
  dropped by `basename`), storage-key shape, env limit parsing.
- `tests/attachments-http.test.ts` (opt-in, `RBAC_E2E=1`, needs
  `ATTACHMENT_MAX_MB=1`) — upload/list/download round-trip, cross-scope 404,
  cross-tenant 404, view-only upload refusal, disallowed/empty/oversize
  refusals, non-multipart refusal, soft-delete rules (403 for non-uploader
  view-only users, 200 for uploader, then unreachable), flag-off 404s.

### Rollback

Turn `attachments` off: every endpoint 404s and the panel disappears. Stored
files and ledger rows are untouched. Migration `0005` rolls back with
`npm run migrate -- down 5` (drops the table; files on disk are left alone).

---

## 1d — Ticket relationships: merge, parent/child, duplicates, search

### What changed

- **Schema** (migration `0006`): `tickets.parent_ticket_id` (child→parent),
  `tickets.merged_into_id` + `merged_at` (set on duplicates after merge). Both
  are self-references with `on delete set null` — no history is destroyed.
- **Merge** (`POST /api/tickets/[id]/merge`, body `{ duplicateId | duplicateNumber, reason? }`):
  requires `ticket.merge` on **both** tickets (tenant admins only by default).
  Messages, events and attachments move to the primary in one transaction;
  missing custom fields, tags and followers are copied/unioned; the duplicate
  is closed and stamped `merged_into_id`. Events on both tickets, a
  `ticket.merged` audit entry and follower notifications are written. Re-merge,
  self-merge and unknown numbers are refused.
- **Parent/child** (`PATCH /api/tickets/[id]` with `parentTicketId`, nullable):
  cycle-safe (walks the parent chain), visibility-checked (the parent must be
  visible to the actor), audited (`ticket.parent_updated`). The ticket detail
  shows the parent link, a merged-into banner and the children list.
- **Duplicate detection** (`GET /api/tickets/check-duplicates?subject=&body=&customerId=&departmentId=`):
  SQL pre-filter (same customer OR subject-word match) over open/pending,
  non-merged, actor-visible tickets, then in-memory Jaccard scoring (70%
  subject / 30% body, +0.15 same customer, +0.05 same department/type),
  threshold 0.30. The new-ticket form calls it debounced and shows a
  "Possible duplicates" panel with match percentages.
- **Search uplift**: ticket search now also matches message bodies and customer
  email addresses (previously subject/number/customer name only).
- **Feature flag**: `ticketLinks` (env `FEATURE_TICKET_LINKS`, per-tenant
  `features.ticketLinks`). Off ⇒ merge 404s, duplicate check returns
  `enabled: false`, parent linking 404s. On for new signups and the demo seed.

### Tests

- `tests/ticket-links.test.ts` — pure: tokenizer, Jaccard, scoring
  (identical/unrelated/boosts/symmetry), cycle detection (self-link, ancestor
  loops, unrelated, broken chains).
- `tests/ticket-links-http.test.ts` (opt-in, `RBAC_E2E=1`) — merge moves
  history + closes the duplicate + audits; re-merge/self-merge/no-
  `ticket.merge`-permission refusals; cross-tenant merge 404; parent linking +
  cycle refusal + self-parent refusal + unlink; scope enforcement on links;
  duplicate detection (finds the open twin, skips merged tickets, respects
  scope); flag-off behaviour.

### Rollback

Turn `ticketLinks` off: merge/links/duplicate-check disappear (404 /
`enabled: false`); existing parent/merge columns stay populated but unused.
Migration `0006` rolls back with `npm run migrate -- down 6` (drops the three
columns and indexes).

---

## 1e — Shared queues

### What changed

- **`queues` table** (migration `0007`): shared filter presets with optional
  department/group scope, `filters` jsonb (status, priority, type, tag,
  assigneeId, channel, sort), active flag and position. Unlike personal saved
  views, queues are shared with a whole department (or tenant).
- **API**: queues join the scoped `/api/manage/*` resources (view **and**
  manage: `ticket.view`; department scope enforced by the shared resource
  layer). `GET /api/tickets?queueId=…` resolves a queue's filters server-side
  (visibility-checked; explicit query params override the queue; a
  department-scoped queue also scopes the tickets it shows). Unknown or
  invisible queues → 404.
- **UI**: the tickets sidebar gained a **Shared queues** section — list with
  active state, create (name + scope + currently applied filters) and delete.
  The filter form preserves `queueId` when applying other filters.
- **Routing note**: ticket routing (auto-assign/group by conditions) already
  exists via automation rules (`ticket.created` + assign actions, now
  department/group scoped since 1a); breach escalation shipped with 1a. This
  sub-phase completes the queue side of the requirement.

### Tests

- `tests/queues-http.test.ts` (opt-in, `RBAC_E2E=1`) — queue creation + filter
  application (status/priority/department scoping), explicit-param override,
  Phase 0 visibility semantics (scoped actors see tenant-wide + own-department
  queues, never other departments'), creation scope enforcement (own
  department ok, tenant-wide/other-department 403), deactivation stops
  application, unknown queue 404.

### Rollback

Queues are plain configuration rows; deleting them (UI or API) removes the
sidebar entries. Migration `0007` rolls back with `npm run migrate -- down 7`
(drops the table). Personal saved views are unaffected.

---

## 1f — Entra ID SSO + TOTP MFA fallback

### What changed

- **Microsoft Entra ID (OIDC)** — `src/lib/auth/entra.ts` registers a minimal
  custom OAuth provider against Entra's standard discovery endpoints
  (`https://login.microsoftonline.com/{tenant}/v2.0/.well-known/openid-configuration`);
  no Microsoft SDK, no Graph API calls. Enabled only when
  `AZURE_AD_CLIENT_ID` + `AZURE_AD_CLIENT_SECRET` are set (`AZURE_AD_TENANT_ID`
  optional, defaults to `common`). The login page shows a "Continue with
  Microsoft Entra ID" button when configured.
  **Access policy:** only existing, active DeskNaija users whose email matches
  an Entra account may sign in (`signIn` callback; denied →
  `/login?error=SSOAccessDenied`). There is no automatic workspace creation
  from SSO. The profile callback maps the Entra identity onto the app user so
  the JWT carries the DeskNaija id/tenant/role. Entra handles MFA at the
  identity provider (tenant policy); this app adds no second factor on top of
  SSO.
- **TOTP MFA fallback** (`src/lib/auth/totp.ts`) — RFC 4226/6238 implementation
  on `node:crypto` (no new dependencies): base32 secrets (160-bit), 6-digit
  codes, 30s step, ±1 step verification window, constant-time comparison.
  Migration `0008` adds `users.mfa_secret` + `users.mfa_enabled_at`.
- **Enrollment APIs** (gated by `FEATURE_TOTP_MFA`):
  - `POST /api/auth/mfa/setup` — generates and stores a *pending* secret
    (re-running replaces it), returns the secret + `otpauth://` URI.
  - `POST /api/auth/mfa/enable` `{ code }` — confirms with a valid code, sets
    `mfa_enabled_at`, audits `user.mfa_enabled`.
  - `POST /api/auth/mfa/disable` `{ password }` — requires the account
    password (session-hijack protection), clears the secret, audits
    `user.mfa_disabled`.
  - `GET /api/auth/mfa/status` — `{ enabled, enrolled, featureEnabled }`.
- **Login enforcement** — the credentials provider accepts an optional
  `totpCode`; when the user has MFA enabled (and the feature is on), a valid
  code is required or the sign-in fails like any bad credential. The login
  page shows the code field when `FEATURE_TOTP_MFA` is on. Enrollment UI lives
  in Settings → My profile → **Two-factor authentication**.
- **Gate**: `FEATURE_TOTP_MFA` env (1/true/on/yes). This is deliberately an
  env gate rather than a per-tenant flag: the login page must decide whether
  to show the code field before any tenant is known.

### Known limitations

- The login form always shows the code field when the feature is on (a
  pre-check endpoint would leak which emails have MFA). Users without MFA
  simply leave it blank.
- Entra role/group mapping (app roles → RBAC roles, SCIM groups → app groups)
  remains deferred to the later identity workstream, as agreed in Phase 0.
- No live Entra E2E test is included (requires a real tenant); the provider
  config is covered by unit-level checks and the TOTP flow is fully tested.

### Tests

- `tests/totp.test.ts` — base32 round-trips, the RFC 6238 SHA-1 vector
  (T=59 → 94287082 → `287082`), determinism, step boundaries, ±1 window,
  rejection of wrong/malformed/stale/cross-secret codes, otpauth URI shape.
- `tests/mfa-http.test.ts` (opt-in, `RBAC_E2E=1`, server started with
  `FEATURE_TOTP_MFA=1`) — status, setup, wrong-code refusal, enable, login
  enforcement (no code / wrong code refused, correct code accepted), password-
  gated disable, audit entries.

### Rollback

Unset `FEATURE_TOTP_MFA`: the code field disappears and enrollment endpoints
404; existing sessions are unaffected (enforcement only happens at sign-in).
Migration `0008` rolls back with `npm run migrate -- down 8` (drops the two
columns). Unset the Entra env vars to remove the SSO button/provider.

---

## 1g — Service catalogue + KB categories

### What changed

- **Service catalogue** (`services`, migration `0009`): requestable offerings
  with slug, description, optional department scope and active flag. Managed
  at **Dashboard → Services** (view `kb.view`, manage `kb.manage`, department
  scope enforced by the shared resource layer; deactivate instead of delete).
- **Tickets ↔ services**: `tickets.service_id`. Ticket create (dashboard API
  and portal intake) accepts `serviceId`, validated against the tenant's
  active services; the ticket detail shows the service as a badge. History is
  kept when a service is deactivated or removed (`set null`).
- **Portal**: new public **/portal/services** page lists active services; each
  "Request this service" deep-links to the portal form with the service
  preselected (`?service=slug`). The portal ticket form gained an optional
  service picker and posts `serviceId`.
- **KB categories** (`kb_categories`): ordered, managed categories for help
  articles. `kb_articles.category_id` is the authoritative link; the legacy
  free-text `category` column is dual-written (the category name) so the
  portal's existing grouping keeps working unchanged. The Knowledge Base page
  gained a category manager (create/delete) and category filter chips;
  deleting a category unlinks articles (`set null`), never deletes them.
- No feature flag: both are additive catalogue features on top of existing
  permissions (`kb.view`/`kb.manage`); nothing changes for tenants that don't
  use them.

### Tests

- `tests/service-catalog-http.test.ts` (opt-in, `RBAC_E2E=1`) — catalogue CRUD
  with scope enforcement (agents view-only, department managers confined),
  slug generation, ticket↔service filing + validation + deactivation, KB
  category CRUD + article linking + unlink-on-delete, portal services page
  rendering and portal `serviceId` validation (the portal intake is a
  single-tenant demo flow, so only the validation path is E2E-tested).
- `scripts/smoke.mjs` now also renders `/dashboard/services`,
  `/dashboard/organisation` and `/portal/services`.

### Rollback

Services/categories are plain configuration rows; removing them leaves tickets
and articles intact (`set null`). Migration `0009` rolls back with
`npm run migrate -- down 9` (drops the tables and columns).

---

## 1h — Tenant isolation hardening + login auditing

### What changed

- **Login auditing** (Phase 1h): authentication events now land in the
  append-only audit log, tenant-scoped:
  - `auth.login.success` / `auth.login.failed` (reason: `bad_credentials` or
    `deactivated`) for credentials sign-in,
  - `auth.mfa.failed` when an enrolled user fails the TOTP check,
  - `auth.sso_login` / `auth.sso_denied` for Entra ID sign-in.
  Unknown emails have no tenant to attribute the event to and are not logged
  (the audit table requires a tenant). Audit writes never break authentication
  (`writeAudit` swallows its own errors).
- **Isolation test suite** (`tests/isolation-http.test.ts`): builds a rich
  entity set in tenant A (ticket, department, group, service, KB category +
  article, canned reply, queue, ticket type, custom field, SLA policy,
  automation rule), then has tenant B attempt every by-id read/modify/delete
  — all must present as **404** — and verifies list endpoints never include
  tenant A rows, tenant A's data stays intact afterwards, and cross-tenant
  links (parent, merge target, service, queue filter, ticket type) are
  refused.

### Notes

- No new migrations; this sub-phase is tests + auditing only.
- The isolation suite complements the per-feature cross-tenant cases already
  embedded in the RBAC/links/queues/catalogue suites with one systematic
  matrix over the resource layer.

### Rollback

Login auditing is additive audit rows; disable by reverting the audit writes
in `src/lib/auth/options.ts`. No schema changes.
