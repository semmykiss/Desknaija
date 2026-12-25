# Phase 0 — Departments, groups and permission-based RBAC

Phase 0 replaces the legacy three-role check (`owner` / `admin` / `agent` /
`customer`) with a hierarchical organisation model and scoped, permission-based
access control. The legacy roles and columns are kept during the transition and
are still dual-written where needed.

## Model

```
tenant
 └── department            (e.g. General, Operations, restricted Human Resources)
      └── group             (stored in the existing `teams` table)
           └── member       (`team_members`)
```

- A **user** can belong to several departments and several groups
  (`user_departments`, `team_members`).
- A **ticket** has exactly one owning department (`tickets.department_id`), an
  optional group (`tickets.group_id`) and an optional assignee.
  `tickets.team_id` is still written for backwards compatibility and mirrors
  `group_id`.
- A **role** bundles permission codes (`permissions`, `roles`,
  `role_permissions`). System roles are seeded per tenant and cannot be renamed
  or deleted; tenants can create custom roles from permissions they hold.
- A **role assignment** grants one role at one scope: `own`, `group`,
  `department` or `tenant`. Multiple assignments combine (union of permissions,
  each with its own scope).

### Permissions and default roles

The catalogue lives in `src/lib/authz/permissions.ts`:

- Tickets: `ticket.view`, `ticket.create`, `ticket.reply`, `ticket.note`,
  `ticket.update`, `ticket.assign`, `ticket.close`, `ticket.transfer`,
  `ticket.merge` (reserved).
- Chat: `chat.view`, `chat.reply`, `chat.manage`.
- Customers, reports, audit: `customer.view`, `report.view`, `audit.view`.
- Configuration: `kb.*`, `canned.*`, `macro.*`, `sla.*`, `automation.*`,
  `category.manage`, `tag.manage`, `settings.view`, `settings.manage`.
- Organisation: `department.*`, `group.*`, `user.*`, `role.*`.
- Platform: `platform.operate` (no ticket content).

| Role | Default scope | Summary |
|---|---|---|
| `platform_admin` | tenant | `platform.operate` only; **no ticket content by default** |
| `tenant_admin` | tenant | All workspace permissions except `platform.operate` |
| `department_manager` | department | Works tickets and configuration in one department; cannot manage users, roles, groups or tenant settings |
| `group_supervisor` | group | Works tickets and group-level responses in one group; no SLA/automation/group administration |
| `agent` | group / department | Works tickets and chats in scope; no user, role or workspace administration |
| `auditor` | tenant | Read-only: view permissions including `audit.view`; no mutating permission |
| `requester` | own | No dashboard permissions (portal customer) |

### Per-agent module access (job descriptions)

Roles remain the scope-carrying backbone, and agents can additionally be given
a direct module profile tailored to their job description:

- The catalogue lives in `src/lib/authz/modules.ts`: modules grouped into
  Support, Customers, Content, Operations, Insights, People and Administration,
  each assignable as `view` or `manage` (manage includes view; modules without
  management actions are view-only).
- Starter presets cover common job descriptions: Support Agent, Live Chat
  Agent, Call Center Agent, Team Lead / Supervisor, Analyst / Auditor and
  Workspace Admin. Presets are only starting points; every module can be
  fine-tuned per agent.
- A saved profile (`agent_access_profiles`, one row per tenant + user, plus an
  optional job description) replaces the permission bundle of the user's active
  role assignments while keeping every assignment's scope (`own`, `group`,
  `department`, `tenant`), department/group memberships and role assignment
  records intact. An agent with no profile keeps the role's existing
  permissions, so the feature is purely additive.
- Profiles can be captured on an invitation (`invite_tokens.modules` +
  `job_description`) and are applied when the invite is accepted.
- Guardrails: only tenant-scoped `user.manage` can assign modules; granters
  without tenant `role.manage` can only grant permissions they hold
  themselves, and cannot reset a profile if the role's defaults would restore
  permissions they do not hold; the last active tenant admin must keep
  `user.manage` + `role.manage`; tenant isolation and deactivated-member checks
  apply. Updates and resets are written to the append-only audit log
  (`agent.modules.updated`, `agent.modules.reset`).
- API:
  - `GET /api/org/modules` - module catalogue and presets (requires `user.view`).
  - `GET /api/agents/[id]/modules` - current/derived module access and
    effective permissions for a member.
  - `PUT /api/agents/[id]/modules` - save `{ modules, jobDescription? }`.
  - `DELETE /api/agents/[id]/modules` - remove the profile and return the
    member to role defaults.
  - `POST /api/agents/invite` accepts optional `modules` / `jobDescription`;
    `GET /api/org/members` includes each member's `moduleAccess` summary.
- UI: Agents & Teams has a **Modules** action per agent (preset selector,
  job description, module Off/View/Manage toggles) and invite-time module
  selection; Organisation > Roles & access links to it. Navigation and page
  access update immediately because every request re-reads the profile.
- Migration: `migrations/0031_agent_module_access.up.sql` adds the profile
  table and invite token columns.

## Enforcement

All enforcement is server-side in the central policy layer (`src/lib/authz/`):

- `resolveActor()` re-reads the user, active flag, department/group memberships
  and active role assignments from the database on **every request**, so a JWT
  issued before a change cannot keep stale access. Deactivated users get `401`
  immediately and cannot sign in again.
- Deny by default: an actor without an active assignment has no permissions.
- `hasPermission`, `hasTenantScope`, `coveredDepartments`, `canInDepartment`,
  `canForGroup`, `canViewScoped` / `canManageScoped` implement scope matching.
- Ticket reads go through `visibleTicketSql(actor)` for lists, search, stats
  and analytics, and `authorizeTicket(actor, id, permission)` for single-ticket
  routes: tickets outside the actor's scope or inside a restricted department
  they do not belong to return **404**; a visible ticket where the permission
  is missing returns **403**.
- Attachments do not exist yet. When they are added they must reuse
  `authorizeTicket` and the visibility SQL.
- Notifications and chat visitor/conversation lists are filtered by the same
  visibility and chat scope rules.
- API routes use `guardPermission` / `guardTenantPermission` /
  `guardActor` (`src/lib/authz/http.ts`) and service calls also re-check
  scope, so a UI bug cannot widen access.

### Scoped configuration

SLA policies, automation rules, canned replies, macros, categories and tags now
carry optional `department_id` / `group_id` columns. A resource with no
department/group is tenant-wide and can only be managed with tenant scope;
department-scoped actors can view tenant-wide rows plus rows in their own
departments/groups but can only manage within their scope. Ticket creation
picks the SLA policy with group precedence over department over tenant.
Legacy automation, canned reply and macro management endpoints remain available
under `/api/manage/[resource]` with these checks applied.

### Restricted departments

A department can be flagged `isRestricted` (for example Human Resources).
Tickets in a restricted department are visible to:

1. active members of that department (`user_departments.is_active = true`) who
   also hold a covering assignment with the required permission, even if the
   assignment is tenant-wide;
2. the requester through portal tracking (portal token access is unchanged).

Even a tenant administrator cannot read a restricted department's tickets
until they are added as a member. Assignment of a non-member to a restricted
department ticket, and creation in a restricted department by a non-member, are
refused.

### Transfers

`POST /api/tickets/[id]/transfer` requires `ticket.transfer` on the source
ticket (checked through the normal visibility rules) and a covering path to the
destination department; for restricted destinations the actor must also be an
active member. The destination group, if given, must belong to the destination
department and be within the actor's group scope. The transfer clears the
assignee, re-selects the SLA policy (group > department > tenant default),
records a row in `ticket_transfers` (from/to department and group, from/to
assignee, actor, reason), writes an audit entry `ticket.transferred` and emits
a `transferred` ticket event. Old-scope access is lost as soon as the ticket
moves.

### Retire, do not delete

Departments, groups and members are deactivated instead of deleted whenever
they have history:

- `DELETE /api/agents/[id]` deactivates the member; last-tenant-admin and
  self-deactivation guards apply. Legacy `role` changes are rejected (`400`);
  use role assignments.
- Groups with ticket history return `409` on `DELETE /api/org/groups/[id]`
  (the message tells the caller to deactivate instead). Empty groups can be
  removed.
- The default `General` department cannot be deactivated; no tenant can be left
  without an active department.
- The last active `tenant_admin` assignment cannot be revoked and a user cannot
  deactivate themselves.
- `audit_logs` is append-only, enforced by a database trigger. Maintaining or
  deleting audit rows requires an explicit session setting
  (`set_config('app.audit_maintenance','on',false)`), which only the seed and
  test harness use. Every role, assignment, membership, department, group,
  invite and user activation change is audited.

## Feature flag and rollout

- `FEATURE_RBAC_V2=true|false` overrides everything.
- Otherwise `tenants.settings.features.rbacV2` is used; it defaults to **off**
  for existing un-migrated tenants and is set to **true** by the backfill and
  new signups.
- With the flag off, the policy layer synthesises assignments from the legacy
  `users.role` (`owner`/`admin` → `tenant_admin` tenant, `agent` → `agent`
  tenant, `customer` → `requester` own) and ignores stored assignments. This is
  the rollback path.

### Rollback plan

1. Set `FEATURE_RBAC_V2=false` or flip `tenants.settings.features.rbacV2` to
   `false`: the app falls back to legacy role behaviour without a deploy.
2. If a code rollback is required, revert to the baseline commit; legacy
   columns (`users.role`, `teams`, `tickets.team_id`) are still populated.
3. Optional schema rollback: `npm run migrate -- down 2` removes the Phase 0
   columns/tables and the audit trigger. Take a backup first (`npm run migrate
   -- backup`); the down migrations drop the new tables and their data.

## Migrations

| File | Purpose |
|---|---|
| `migrations/0001_phase0_rbac_schema.up.sql` / `.down.sql` | Additive schema: departments, memberships, permissions, roles, assignments, transfers, scoped columns, audit append-only trigger, `schema_migrations` helper |
| `migrations/0002_phase0_rbac_backfill.up.sql` / `.down.sql` | Idempotent backfill per tenant: General department, groups under General, tickets into General, system roles + permissions, least-privilege assignments, `rbacV2` flag |

Run with `npm run migrate -- up`, inspect with `npm run migrate -- status`, and
roll back with `npm run migrate -- down` or `down N`. Each migration and its
ledger row commit in one transaction. A JSON snapshot is written to ignored
`backups/` unless `MIGRATE_BACKUP=0`. See
[`docs/migration-reports/phase0-role-mapping.md`](migration-reports/phase0-role-mapping.md)
for the mapping report and review list.

## Tests

- `tests/policy.test.ts` — pure role × scope × action matrix (allowed and
  refused cases), restricted departments, legacy fallback, scope helpers.
- `tests/modules.test.ts` - module catalogue/preset validation, view/manage
  permission expansion, normalization and derivation from role permissions.
- `tests/rbac-http.test.ts` - HTTP integration matrix against a live dev
  server: real signup, invite acceptance, logins as tenant admin, department
  manager, group supervisor, agents, auditor and requester, plus a second
  tenant for cross-tenant attempts, deactivation, last-admin guards, 409 group
  deletion, transfer logging and scoped resources.

```bash
npm test                         # unit tests (HTTP suite skipped unless enabled)
RBAC_E2E=1 npx vitest run tests/rbac-http.test.ts   # needs `npm run dev` running
npm run test:e2e                 # existing end-to-end smoke/chat/CSAT scripts
```

(PowerShell: `$env:RBAC_E2E='1'; npx vitest run tests/rbac-http.test.ts`.)

## Known gaps / not done in Phase 0

- **Entra ID mapping** (app roles → roles, SCIM groups → groups) is deferred to
  the later identity workstream as agreed.
- **Platform admin console**: `platform_admin` / `platform.operate` exists in
  the catalogue and the SLA cron accepts it, but there is no cross-tenant
  operator UI, and platform admins cannot self-assign; platform staff must be
  provisioned in the database.
- **Requester accounts** have no dashboard access. Portal tracking remains the
  existing token/email flow and is not yet tied to user accounts or restricted
  department membership. Restricted-department portal tickets are still
  reachable by whoever holds the portal ticket credential.
- **Attachments and richer search** do not exist yet; when added they must use
  the same authorization helpers.
- **Rate limiting, 2FA, encryption-at-rest/KMS, structured logs/metrics/traces,
  backup/restore automation** are not part of Phase 0 (tracked in the wider
  hardening phase).
- A few legacy defaults remain for local development (NextAuth secret
  fallback, etc.); production must set real secrets. Inbound email and cron
  endpoints no longer fall back to hard-coded secrets.
- `users.role` remains as a legacy display/invite field and is not automatically
  kept in sync with role assignments; authorization never reads it when
  `rbacV2` is on.
- Per-department settings (business hours/holidays) are not yet configurable;
  SLAs currently inherit the tenant business calendar.
