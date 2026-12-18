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
| 1d | Merge, parent/child, duplicate detection, search uplift | planned |
| 1e | Queues + routing rules | planned |
| 1f | Entra OIDC + TOTP MFA fallback | planned |
| 1g | Service catalogue + KB categories | planned |
| 1h | Tenant-isolation test suite + login auditing | planned |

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
