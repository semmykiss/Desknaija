# Phase 0 migration report — role & scope mapping

**Migration:** `migrations/0001_phase0_rbac_schema` (schema) +
`migrations/0002_phase0_rbac_backfill` (data).
**Runner:** `npm run migrate` (`scripts/migrate.mjs`) — each migration and its
ledger row commit in one transaction; `npm run migrate -- backup` writes a JSON
snapshot to the ignored `backups/` folder (`MIGRATE_BACKUP=0` disables).
**Verified:** `down 2` → `up` → `up` roundtrip on the local PGlite snapshot,
idempotent re-run, and post-migration data checks below.

## What was created per tenant

| Object | Rule |
|---|---|
| Default department | `General` (slug `general`), active, unrestricted — created for every tenant that had none |
| Groups | Existing `teams` rows became groups of `General` (`teams.department_id` set where null); `teams` rows were not renamed or deleted |
| Staff memberships | Every `owner` / `admin` / `agent` user got an active `user_departments` row in `General` |
| `team_members.tenant_id` | Backfilled from the team's tenant where null (needed for scoped group queries) |
| Tickets | `department_id` = `General`; `group_id` mirrors the legacy `team_id` (null stays null) |
| Roles | The 7 system roles (platform_admin, tenant_admin, department_manager, group_supervisor, agent, auditor, requester) seeded per tenant with their permission bundles |
| Role assignments | Least privilege that keeps work going (see mapping below) |
| Flag | `tenants.settings.features.rbacV2 = true` |
| Audit log | `audit_logs` became append-only via trigger; the migration itself inserts no audit rows |

## Role mapping (legacy → RBAC)

| Legacy `users.role` | New role | Scope | Rationale |
|---|---|---|---|
| `owner` | `tenant_admin` | `tenant` | Full workspace administration, as before |
| `admin` | `tenant_admin` | `tenant` | Same as before |
| `agent` | `agent` | `department` = `General` | Keeps ticket/chat work in the default department; loses the ability to administer users/roles/settings, which `agent` could do implicitly through the old code path |
| `customer` | `requester` | `own` | Portal-only; no dashboard permissions |
| anything else | `requester` | `own` | Deny by default |

Legacy columns are **not** modified: `users.role`, `tickets.team_id` and the
original `teams` rows remain as the fallback and rollback path while the flag
can flip either way.

## Snapshot counts (local verification)

Counts captured on the local demo database used to verify the roundtrip
(26-ticket dataset, 4 staff users, 2 teams):

- Departments: 1 (`General`)
- System roles: 7 · role assignments: 4 (2 × tenant_admin/tenant, 2 × agent/department)
- Tickets: 26 → 26 with `department_id`, 24 with `group_id` (2 tickets had no team)
- Teams/groups: 2, both attached to `General`
- `tenants.settings.features.rbacV2`: `true`

## Rollback

1. **Behavioural (preferred):** `FEATURE_RBAC_V2=false` or set
   `tenants.settings.features.rbacV2=false` — the policy layer falls back to
   synthesised assignments from legacy `users.role`. No deploy needed.
2. **Schema:** `npm run migrate -- down 2` (or `down 1`) drops the Phase 0
   tables/columns and the audit trigger. Because legacy columns were kept and
   still written, the app runs on the previous code against a rolled-back
   database. Take a snapshot first (`npm run migrate -- backup`).

## Review list — decisions to confirm

1. **`agent` loses implicit tenant administration.** Old code only checked
   `role !== 'customer'` for many endpoints, so agents could in practice change
   settings and manage agents. The mapped `agent` role is department/group
   scoped and cannot. Confirm no tenant relied on agent-level settings access.
2. **Everyone landed in `General`.** No per-tenant department taxonomy existed
   before; departments must now be created and tickets regrouped manually (or
   by a follow-up import). Groups keep their old names under `General`.
3. **Assignments are not auto-promoted.** Existing owners/admins all became
   tenant admins; there is no second admin tier. If a tenant wants a
   department-manager tier, that is an explicit step in Organisation → Roles.
4. **`ticket.merge` is catalogued but ungranted** in every default role; it is
   reserved for the merge phase. No migration side effects.
5. **Restricted departments start empty.** No legacy concept existed; any
   retroactive restriction (e.g. marking a future "HR" department restricted)
   takes effect immediately for non-members, including tenant admins.
6. **Audit trigger is strict.** Any DELETE/UPDATE on `audit_logs` fails unless
   the session sets `app.audit_maintenance=on`. Ops tooling and backups that
   rewrite the table must use that setting deliberately.
7. **Demo seed re-provisions.** `npm run db:seed` now recreates the demo
   tenant with the RBAC structure (it temporarily sets the maintenance flag to
   clear the old demo tenant's audit rows). Demo logins are unchanged.
