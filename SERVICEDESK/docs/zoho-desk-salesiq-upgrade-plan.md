# DeskNaija vs Zoho Desk / SalesIQ - professional helpdesk uplift

Research baseline: [Zoho Desk features](https://www.zoho.com/desk/features.html) and
[Zoho SalesIQ features](https://www.zoho.com/salesiq/features.html), compared against
DeskNaija's existing modules (ticketing, RBAC/departments, SLA, automations, workflows,
approvals, macros, KB, service catalogue, portal, CSAT, email/WhatsApp/Teams/social
channels, live chat, call centre, webhooks, REST API, import/export, SCIM, billing,
AI copilot, platform console).

## Shipped in this uplift

### Workspace Studio (customisation per industry)

Stored under `tenants.settings.customization` as `{ industry, terminology, appliedPresets }`.

- **Terminology / labels** - rename tickets, contacts, agents, departments, knowledge base
  and live chat across the dashboard navigation. Normalised in `src/lib/terminology.ts`.
- **Industry packs** - 9 declarative presets in `src/lib/industry-presets.ts`:
  General support, Healthcare & clinics, Real estate & property, E-commerce & retail,
  Education, Government & public sector, Financial services, Hospitality & travel,
  Logistics & delivery (plus room to add more without schema changes).
- Applying a pack (`POST /api/manage/presets`) is **additive and idempotent**: it seeds
  missing ticket types (with colours), custom fields (select/text/textarea/number/date/
  checkbox), tags and custom modules with validated field schemas. Existing rows and
  record values are never overwritten or deleted; switching packs keeps earlier taxonomy.
- Pages: `/dashboard/workspace` (Workspace Studio) and `/dashboard/modules` (Custom
  modules). API: `GET/PATCH /api/manage/customization`, `GET /api/manage/presets`,
  `POST /api/manage/presets`.
- Permission: `customize.manage` (tenant-scoped; seeded to `tenant_admin`, inherited by
  custom roles that include it).

### Ticket tasks / checklists

- `ticket_tasks` table + service `src/lib/services/ticket-tasks.ts`.
- API: `GET/POST /api/tickets/[id]/tasks`, `PATCH/DELETE /api/tickets/[id]/tasks/[taskId]`.
- Create/update/delete require `ticket.update` within ticket scope; reading uses
  `ticket.view`. Supports title, notes, assignee (validated tenant member), due date,
  done state, done-by/at, ordering.
- Adds `task` timeline events and audit entries; UI card `TicketTasks` on ticket detail
  with progress bar, overdue dates and assignee labels.

### Ticket time tracking

- `ticket_time_entries` table + service `src/lib/services/ticket-time.ts`.
- API: `GET/POST /api/tickets/[id]/time`, `PATCH/DELETE /api/tickets/[id]/time/[entryId]`.
  `POST` accepts `action: "start"` (live timer, one running timer per agent/ticket) or
  `action: "manual"` (minutes, note, billable, optional start time). `PATCH` stops with
  `action: "stop"` or edits a completed entry.
- Totals (total minutes, billable minutes, running flag, count) computed server-side.
- Agents manage their own entries; tenant-scoped `ticket.update` holders can correct
  anyone's. Timeline `time` events + audit entries.
- UI card `TicketTimeTracker` on ticket detail with live timer, manual logging and
  billable badges.

### Custom modules and records

- `custom_modules` + `custom_module_records` tables, pure validation in
  `src/lib/custom-modules.ts`, service `src/lib/services/custom-modules.ts`.
- API: `/api/manage/custom-modules`, `/api/manage/custom-modules/[id]`,
  `/api/manage/custom-modules/[id]/records`, `/api/manage/custom-modules/[id]/records/[recordId]`.
- Field types: text, textarea, number, date, select (options), checkbox; up to 30 fields
  and 50 options per select. Stable field keys across label edits. Record values are
  validated against the schema on create/update; records can be linked to a tenant
  customer and/or ticket.
- Permissions: `customize.manage` for module design; `record.view` and `record.manage`
  for records (auditor read-only, agents/managers can manage records, admin all).
  Module delete cascades records; inactive modules are hidden from record-only viewers.
- UI: `/dashboard/modules` builder + record register with schema form fields.

## Migrations

- `migrations/0027_workspace_studio_tasks_time.up.sql` / `.down.sql` - tables, indexes,
  permission catalogue rows and system-role grants.
- Existing `0026_ticket_performance_indexes` is unchanged.

## Tests

- `tests/workspace-studio.test.ts` - terminology normalisation, preset catalogue
  invariants, module/record validation.
- `tests/workspace-studio-http.test.ts` - live-server E2E for terminology, pack
  apply/re-apply idempotency, tasks, timers/manual time, custom modules and records,
  RBAC and cross-tenant isolation.

### B2B companies / accounts

- `companies` table + `customers.company_id` link; service
  `src/lib/services/companies.ts` (list with contact/ticket counts, get with
  contacts, create, update, deactivate, `setCustomerCompany`).
- API: `GET/POST /api/companies`, `GET/PATCH/DELETE /api/companies/[id]`
  (`DELETE` deactivates; contacts keep their history). Customer
  `POST/PATCH /api/customers` accept `companyId` and keep the free-text company
  field in sync.
- Permissions `company.view` / `company.manage` (catalogue + system-role grants
  + `ROLE_DEFS` sync).
- UI: `/dashboard/companies` card grid with search, add/edit dialog, activate /
  deactivate; the customer dialogs gain a "Linked company account" picker.

### Editable custom ticket statuses

- `ticket_statuses` table (`key`, `label`, `stage`, `color`, `position`,
  `isActive`, `isDefault`); `tickets.status` moved from a Postgres enum to
  `varchar(60)` so tenants can add their own keys.
- Pure helpers in `src/lib/ticket-statuses.ts`; service
  `src/lib/services/ticket-statuses.ts` (`ensureDefaultTicketStatuses`,
  `listActiveTicketStatuses`, `resolveStatusStage`, `getStatusStageMap`,
  `getDefaultTicketStatusKey`, `getTicketStatusKeyForStage`, CRUD).
- Stage (`open | pending | resolved | closed`) drives SLA clocks, reopen rules,
  queue counts, automation and workflow validation; keys are stored on tickets.
- APIs: `GET /api/ticket-statuses` (pickers), `GET /api/manage/ticket-statuses`,
  `PATCH/DELETE /api/manage/ticket-statuses/[id]` (writes need
  `customize.manage`). Ticket updates validate the key is active and require
  `ticket.close` for resolved/closed stages.
- UI: status manager card on `/dashboard/workspace`; status catalogue context in
  the dashboard layout feeds `StatusBadge`, ticket rows, the ticket detail
  picker, and the automation / macro / workflow status pickers. Queue sidebar on
  `/dashboard/tickets` lists every active status with live counts.

### Guided chat flows + answer bot + multilingual widget

- `chat_flows` table with validated node graphs (`src/lib/services/chat-flows.ts`:
  max 30 nodes, 8 options per node, jump targets must exist).
- APIs: `GET/POST /api/manage/chat-flows`, `GET/PATCH/DELETE
  /api/manage/chat-flows/[id]` (`chat.view` read, `chat.manage` write); public
  `GET /api/chat/widget/config` returns active flows; public
  `POST /api/chat/widget/bot` answers from published KB articles
  (`src/lib/services/answer-bot.ts`) with excerpts, sources and a handoff
  suggestion.
- Widget (`public/widget.js`): locale detection (`?lang=`, `localStorage
  dc_lang`, `navigator.language`), RTL support, localised strings for every
  surface, guided-flow topic cards with option buttons / quick replies / handoff,
  and a "Quick answers" ask box. Cache-busted at `widget.js?v=9`.
- Settings: `widget.defaultLocale`, `widget.enabledLocales` and
  `widget.translations` (8 baseline locales: en, fr, pt, ha, yo, ig, sw, ar)
  managed in Settings → Live chat.
- UI: `/dashboard/chat/flows` builder (nodes, options, actions, ordering).

### Ticket split

- `splitTicketMessage(actor, ticketId, messageId, { subject?, body? })` in
  `src/lib/services/ticket-links.ts` copies a message into a new ticket linked as
  a child (`parentTicketId`), with timeline events and audit.
- API: `POST /api/tickets/[id]/split`. UI: "Split" action on every non-system
  message in the ticket detail timeline.

### Agent collision detection

- In-memory presence registry (`src/lib/ticket-presence.ts`, 45s TTL, max 25
  viewers per ticket) + `GET/POST /api/tickets/[id]/presence`.
- Ticket detail heartbeats every 15s (flagging `replying` while the composer has
  text), shows a "also viewing / replying" banner and clears presence on unmount
  or tab hide.

### Public web form builder

- `web_forms` table (slug, validated field schema, settings, submission count).
- Service `src/lib/services/web-forms.ts`; APIs `GET/POST /api/manage/forms`,
  `GET/PATCH/DELETE /api/manage/forms/[id]` (`form.view` / `form.manage`),
  public `GET/POST /api/forms/[slug]`.
- Submissions validate fields, upsert the contact by email, open a ticket through
  `createTicket` (configurable department, type, priority, tags) and increment
  the counter; a hidden `website_url` honeypot rejects bots.
- UI: `/dashboard/forms` builder (fields, options, routing, success message,
  redirect) and the public page `/forms/[slug]?tenant=...` with workspace
  branding.

### Portal terminology

- `getPortalContext` now returns the tenant terminology; `PortalShell` nav labels
  and portal headings follow the workspace's custom labels (tickets → cases,
  contacts → clients, knowledge base label, etc.).

## Migrations (roadmap)

- `migrations/0028_professional_helpdesk_roadmap.up.sql` / `.down.sql` -
  companies, ticket statuses (+ per-tenant seed), `tickets.status` varchar,
  chat flows, web forms, permission catalogue rows and system-role grants.

## Tests (roadmap)

- `tests/professional-roadmap.test.ts` - widget localisation, answer-bot scoring,
  chat-flow and web-form validation, status helpers.
- `tests/professional-roadmap-http.test.ts` - live-server E2E for statuses,
  companies, customer linking, web forms (public intake + honeypot + isolation),
  chat flows, widget config locales, answer bot, split, presence and settings
  persistence, with RBAC and cross-tenant checks.

## Remaining roadmap (not in this uplift)

- Native inbound email provider webhooks (Postmark/Mailgun/Resend signatures).
- Call centre softphone and WhatsApp / USSD / SMS channels.
- Hardening, NDPA compliance and SAML (Phase 5).
