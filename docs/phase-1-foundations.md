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
| 1b | Ticket types + custom fields | planned |
| 1c | Attachments with AV scanning | planned |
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
