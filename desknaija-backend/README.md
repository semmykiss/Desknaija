# DeskNaija Backend

Backend API, authentication, data layer and database tooling for DeskNaija.

This repository is one half of a two-repository split:

- **`desknaija-backend`** (this repo) — Next.js API routes, NextAuth, RBAC, domain services, Drizzle schema, migrations, seed scripts and backend tests.
- **`desknaija-frontend`** (sibling directory, currently `../SERVICEDESK`) — Next.js pages, components, styles, customer portal, dashboard and public widget assets.

## Requirements

- Node.js 20 or later
- PostgreSQL 14 or later, or the bundled embedded PGlite server for local development
- npm

## Local setup

1. Install dependencies:

```bash
npm install
```

2. Configure the environment:

```bash
cp .env.example .env.local
```

Set at least `DATABASE_URL`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL` (the public frontend origin, e.g. `http://localhost:3000`) and `APP_ENCRYPTION_KEY`. Placeholder values are enough for local development.

3. Start a database. Either run the embedded Postgres in its own terminal:

```bash
npm run db:local
```

The embedded server accepts multiple connections (default 20, override with `PGLITE_MAX_CONNECTIONS`) so the frontend and backend dev servers can both use the single embedded database.

Or start Docker Postgres:

```bash
docker compose up -d
```

Hosted Postgres (Neon, Supabase, Railway or similar) also works. Point `DATABASE_URL` at the instance.

4. Apply the schema, migrations and demo data:

```bash
npx drizzle-kit push
npm run migrate -- up
npm run db:seed
```

`npm run migrate -- status` lists applied migrations. `npm run migrate -- down` and `npm run migrate -- down 2` roll back. Each migration run writes a snapshot to `backups/` unless `MIGRATE_BACKUP=0` is set.

5. Start the API server:

```bash
npm run dev
```

The backend listens on **http://localhost:4100** by default. The frontend proxies `/api/*` to this process, so browser-facing requests still use the frontend origin (`http://localhost:3000`).

Health checks:

- `GET http://localhost:4100/` — service metadata
- `GET http://localhost:4100/api/health` — health probe
- `GET http://localhost:3000/api/health` - same probe through the frontend proxy

## WhatsApp service desk (existing app + small worker)

WhatsApp is being added to the existing DeskNaija Next.js app rather than built
as a second desk. Tenants, users, customers, tickets, channel connections and
the existing WhatsApp channel scaffolding stay in this repository and the
sibling frontend.

**Phase 6 (current)** adds Meta Embedded Signup onboarding plus deployment
preparation on top of Phase 5:

- Embedded Signup (`src/lib/channels/whatsapp-signup.ts` +
  `src/lib/services/whatsapp-signup.ts`): admins start the handshake from
  Settings -> WhatsApp -> **Connect WhatsApp number**; Meta's dialog returns
  an authorization code to the session-bound callback
  (`/api/manage/channels/whatsapp/embedded-signup/callback`), the app
  exchanges it for a long-lived token (bearer-only, never in URLs),
  enumerates businesses -> WhatsApp Business Accounts -> phone numbers, and
  connects the chosen number as a `channel_connections` row with the token
  encrypted at rest. Single phone numbers auto-connect; several park for
  selection. Reconnecting the same number refreshes the token without
  duplicates; single-use states expire in 10-15 minutes; handover state
  reuses `social_oauth_states` with platform `whatsapp`.
  New env vars: `META_EMBEDDED_SIGNUP_CONFIG_ID` (numeric, from the Meta app
  dashboard) and optional `WHATSAPP_SIGNUP_REDIRECT_URL`. Until configured,
  the UI shows the exact missing variable and the start endpoint fails 503.
- Routes: `POST .../embedded-signup/start`, `GET .../callback`,
  `POST .../complete`, `GET .../pending` (all `channel.manage` except the
  browser callback which is session-bound like the social OAuth callback).
- Deployment prep: backend `Dockerfile`, `docker-compose.yml` (Postgres,
  Redis, optional MinIO, migrate one-shot, backend + worker),
  `docs/whatsapp-deployment.md` (shapes, env, migrations, TLS/Meta webhook,
  Embedded Signup, worker ops, storage, backups, go-live gates) and
  `docs/whatsapp-production-security.md` (implemented controls + operational
  review checklist + accepted limitations).
- Phase 6 tests: `tests/whatsapp-phase6.test.ts` (12 pure config/dialog/
  exchange/asset-parsing tests) and opt-in durable DB tests
  `tests/whatsapp-phase6-db.test.ts` (6 tests: config gating, single-asset
  auto-connect with encrypted token, multi-asset selection + tenant
  isolation + single-use completion, reconnect refresh, invalid/expired/
  denied states):
  `WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/whatsapp-phase6-db.test.ts`.

**Phase 5** added bot triage, consent opt-out, reports and data
retention on top of Phase 4:

- Migration `0036_whatsapp_phase5` adds `whatsapp_consents` (one row per
  contact per business number; whole-message `STOP`/`UNSUBSCRIBE`/`OPT OUT`
  sets `opted_out_at`) and a partial index for retention sweeps. Bot triage
  state lives in `tickets.metadata.whatsappBot` (no new table).
- Bot triage menu (enabled by default, disable per tenant in
  Settings -> WhatsApp -> Automated assistant): new conversations receive an
  editable menu (`1 Sales / 2 Support / 3 Accounts / 4 Talk to an agent` by
  default). Handover keywords (`4`, `agent`, `human`, case-insensitive) or the
  unrecognised-reply limit (default 2) hand the conversation to a human:
  timeline event, supervisor/assignee notification and a confirmation message.
  Menu choices are recorded on the ticket; all bot messages go through the
  durable outbound ledger.
- Consent: business-initiated messages (approved templates, after-hours
  auto-replies, bot menu) are blocked for opted-out contacts — template queue
  returns `409` and the outbound processor re-checks at send time. Replies the
  customer triggers by writing in remain allowed. Admins can list consents
  (`GET /api/manage/whatsapp/consents`) and restore them after re-consent
  (`POST /api/manage/whatsapp/consents/[id]/restore`, audited).
- Reports: `GET /api/manage/whatsapp/reports/summary?days=30` aggregates the
  durable ledger (message/status/media/template/routing counts + opt-outs)
  for the workspace; Settings -> WhatsApp shows a 30-day activity card.
- Retention: per-tenant `whatsapp.retention.months` (default 24, 1-120). The
  worker triggers `POST /api/internal/whatsapp/retention` every
  `WHATSAPP_RETENTION_INTERVAL_MS` (default 24h); the sweep deletes private
  media (attachment rows + stored objects) and redacts message bodies for
  WhatsApp tickets resolved past the cutoff, is idempotent, tenant-isolated,
  bounded per run and audited (`whatsapp.retention_sweep`). `dryRun: true`
  reports without deleting. Full ticket deletion awaits DPO/legal sign-off.
- Phase 5 tests: `tests/whatsapp-phase5.test.ts` (18 pure settings/consent/
  bot/retention/orchestration tests) and opt-in durable DB tests
  `tests/whatsapp-phase5-db.test.ts` (10 tests covering opt-out recording +
  template blocking + restore isolation, bot menu/handover/limit/choice/
  disabled-bot/opted-out paths, the reports summary and the retention sweep):
  `WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/whatsapp-phase5-db.test.ts`.
- New env var: `WHATSAPP_RETENTION_INTERVAL_MS` (worker). Hosting region
  stays configurable via `STORAGE_S3_REGION`/provider choice (see
  `docs/whatsapp-launch-checklist.md`).

**Phase 4** added media download + private storage, message templates,
delivery status updates and safe media placeholders on top of Phase 3:

- Migration `0035_whatsapp_phase4` adds `whatsapp_templates` (cached Meta
  templates per tenant/connection), `whatsapp_media_jobs` (durable inbound
  media download queue, idempotent per `(connection_id, external_message_id)`),
  `whatsapp_status_updates` (idempotent delivery status ledger) and template/
  media columns on `whatsapp_messages`.
- Inbound media: images/audio/video/stickers/documents are downloaded from
  Meta with bearer auth through an allow-listed host check + hard byte cap
  (`WHATSAPP_MEDIA_MAX_MB`, default 16), stored through the storage
  abstraction (local disk by default; any S3-compatible bucket via
  `ATTACHMENT_STORAGE_DRIVER=s3` + `STORAGE_S3_*` with plain SigV4, no SDK),
  and linked to the message/attachment so agents can preview/download them
  from the ticket. Text messages keep safe placeholders (`[Image: image/jpeg]`,
  `[Voice note]`, `[Document: application/pdf - invoice.pdf]`, ...); unknown
  Meta types render `[Unsupported WhatsApp message]`.
- Delivery statuses (`sent`/`delivered`/`read`/`failed`) are recorded
  idempotently per message + status, applied only to outbound rows in the same
  tenant/connection, with monotonic progression (no downgrade, `failed` beats
  `delivered` but not `read`); failed deliveries audit
  `ticket.whatsapp_delivery_failed`.
- Templates: `POST /api/manage/whatsapp/templates/sync` pulls approved (and
  pending/rejected) templates from the official Graph API
  (`GET /{wabaId}/message_templates`, bearer token, pagination), upserting
  them per tenant/connection; admins enable/disable cached templates and the
  ticket composer exposes approved ones. Queuing a template from a ticket
  (`GET/POST /api/tickets/[id]/whatsapp-templates`) works **outside** the
  24-hour window - the only way to message customers after it closes.
- Frontend: ticket timeline shows per-message delivery status badges, template
  name/language and inbound media state; the composer has an approved-template
  picker with parameter inputs and preview; Settings -> WhatsApp lists synced
  templates with enable/disable toggles and "Sync from Meta".
- Worker: new durable `whatsapp-media` queue sweeps `whatsapp_media_jobs`
  (pending or stale `processing` > 5 min, max 5 attempts) and calls
  `POST /api/internal/whatsapp/media`; permanent failures (unsupported MIME,
  size cap, hash mismatch, disallowed host) fail the job without retries and
  mark the message `media_status='failed'`.
- Phase 4 tests: `tests/whatsapp-phase4.test.ts` (25 pure storage/SigV4,
  media guard-rails, template validation/rendering, Graph client and
  orchestration tests) and opt-in durable DB tests
  `tests/whatsapp-phase4-db.test.ts` (status idempotency + tenant/business-
  number isolation + monotonic progression, template sync/tenant isolation/
  local toggle persistence, template queueing outside the window, media
  job idempotency + download/store/link + permanent failure paths):
  `WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/whatsapp-phase4-db.test.ts`.
- New env vars (see `.env.example`): `WHATSAPP_BUSINESS_ACCOUNT_ID`,
  `WHATSAPP_MEDIA_MAX_MB`, `WHATSAPP_MEDIA_ALLOWED_HOSTS`,
  `ATTACHMENT_STORAGE_DRIVER`, `STORAGE_S3_BUCKET/REGION/ENDPOINT/
  ACCESS_KEY_ID/SECRET_ACCESS_KEY/SESSION_TOKEN/FORCE_PATH_STYLE`.
  Mock Meta (`npm run mock:meta`) now also serves media metadata/downloads and
  template list/send; `scripts/mock-whatsapp-webhook.mjs` gained `--type
  status` and media payload flags.

**Phase 3** added ticket lifecycle, assignment, transfers, durable
collision presence and the 24-hour window countdown on top of Phase 2:

- Migration `0034_whatsapp_phase3` adds durable per-tenant tables:
  `whatsapp_active_conversations` (one active ticket per contact per business
  number, atomic claim + release on resolve/close, reopen guard), 
  `whatsapp_routing_cursors` (persisted round-robin cursor per connection),
  `whatsapp_routing_decisions` (assignment/after-hours audit) and
  `ticket_presence` (durable staff view/typing presence).
- Inbound ticket creation routes through the assignment engine:
  `manual` or `round_robin`, online-only eligible agents, configurable
  business hours in the tenant timezone (default Mon-Fri 08:00-17:00
  `Africa/Lagos`), after-hours auto-reply queued through the existing outbound
  ledger, and no-eligible-agent -> unassigned + supervisor notifications.
- WhatsApp ticket GET (`/api/tickets/[id]`) now includes `whatsappWindow`
  (`open`, `expiresAt`, `remainingMs`, `lastInboundAt`); the ticket detail UI
  shows a live countdown and disables free-form replies once the 24-hour window
  closes (server-side `409` remains authoritative).
- Agent transfer: `POST /api/tickets/[id]/transfer` accepts either
  `{ toDepartmentId, toGroupId? }` or `{ toAssigneeId }`; every transfer is
  logged in `ticket_transfers`, the ticket timeline and the audit log.
- Durable collision prevention: presence is stored in `ticket_presence` and a
  second agent's public reply is rejected with `409` while another agent has an
  active typing heartbeat on the ticket. Internal notes remain allowed.
- Settings `GET/PATCH /api/settings` now exposes `whatsapp`:
  `{ assignment, businessHours: { days, start, end, timezone }, afterHoursMessage, afterHoursAutoReply }`
  with validation/merge and audit. Workspace admins can edit assignment,
  business days/hours, timezone and the after-hours message in
  **Settings -> WhatsApp** in the frontend.
- Phase 3 tests: `tests/whatsapp-phase3.test.ts` (16 pure routing/hours/
  settings/presence helper tests) and opt-in durable DB tests
  `tests/whatsapp-phase3-db.test.ts` (10 DB tests covering active-conversation
  uniqueness/isolation, resolve/reopen lifecycle, round-robin cursor + transfer
  logs, manual mode, after-hours auto-reply + supervisor alerts, no-online-agent
  alerts, agent-to-agent transfer and reply collision guard):
  `WHATSAPP_DB_E2E=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/whatsapp-phase3-db.test.ts`.
  No new environment variables are required in Phase 3.

**Phase 2** added the Cloud API webhook + queue path end to end:

- Public webhook `GET/POST /api/inbound/whatsapp`: GET answers Meta's verify
  handshake with `WHATSAPP_VERIFY_TOKEN`; POST verifies
  `X-Hub-Signature-256: sha256=<HMAC-SHA256(rawBody, WHATSAPP_APP_SECRET)>`
  against the exact raw body, stores the delivery in `whatsapp_webhook_events`
  (unique payload hash dedupes Meta retries) and returns `200` immediately.
- Inbound text ingestion: the worker picks pending inbox rows up, calls
  `POST /api/internal/whatsapp/webhook` (Bearer `WORKER_INTERNAL_SECRET`), routes
  each change by `metadata.phone_number_id` to exactly one tenant connection
  (`channel_connections.type = 'whatsapp'`, `config.phoneNumberId`), and creates
  or replies to tickets on the existing `tickets`/`messages` tables. Provider
  message ids and the `whatsapp_messages` ledger absorb duplicate deliveries.
- Outbound queueing: staff replies on WhatsApp tickets are written as `queued`
  rows in `whatsapp_messages` (never sent inline from the web request). The
  server enforces Meta's 24-hour customer-service window and returns `409` for
  free-form replies outside it. The worker calls
  `POST /api/internal/whatsapp/outbound`, which sends text via the official
  Graph API with a bearer header (never a token in the URL), records
  `sent`/`failed`, the `channel_messages` ledger row and an audit entry.
- Retries use BullMQ (5 attempts, exponential backoff); exhausted jobs are
  copied to `whatsapp-dlq` and the source row is marked `failed`.
- Migration `0033_whatsapp_phase2` and mock Meta tooling:
  `npm run mock:meta` (mock Graph API at `http://127.0.0.1:4010`, set
  `GRAPH_API_BASE` to use it) and
  `npm run mock:whatsapp-webhook -- --text "Hello" --from 2348012345678` to post
  a signed sample webhook. No real Meta credentials are needed locally.

Phase 1 added the worker foundation: Redis/BullMQ queues, Socket.IO live chat
with `/api/auth/session` verification + tenant-scoped rooms, and the internal
`/internal/emit` publisher.

Start the worker locally (requires the Next.js backend, PostgreSQL and Redis):

```bash
npm run worker:install
npm run worker:dev
npm run worker:test
```

Use `worker/.env.example` to configure `REDIS_URL`, `APP_INTERNAL_URL` and
`WORKER_INTERNAL_SECRET` (the app must use the same secret for the
`/api/internal/whatsapp/*` routes). Media, templates, menu bot triage, consent,
reports, retention and Embedded Signup arrive in later phases. See [`docs/whatsapp-launch-checklist.md`](docs/whatsapp-launch-checklist.md)
for the Meta, domain and data-protection work that must start outside the code
now.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the API server on port 4100 (Turbopack) |
| `npm run dev:webpack` | Start the API server on port 4100 (webpack) |
| `npm run build` | Production build (writes to `.next-build`) |
| `npm start` | Start the production build on port 4100 |
| `npm run db:local` | Start embedded Postgres on 127.0.0.1:5432 |
| `npm run db:generate` | Generate Drizzle migration files |
| `npm run db:push` | Push the Drizzle schema to the database |
| `npm run migrate -- up\|status\|down [N]` | Apply, inspect or roll back migrations |
| `npm run db:seed` | Seed the demo workspace |
| `npm test` | Run unit and HTTP tests with Vitest |
| `npm run worker:install` | Install the WhatsApp worker's pinned dependencies |
| `npm run worker:dev` | Start the WhatsApp worker (needs Redis + backend) |
| `npm run worker:test` | Run the WhatsApp worker tests |
| `npm run worker:build` | Compile the worker to `worker/dist` |
| `npm run mock:meta` | Start the local mock Meta WhatsApp Cloud API (port 4010) |
| `npm run mock:whatsapp-webhook -- --text "Hi" --from 2348...` | POST a signed sample WhatsApp webhook to the local app |

## Project layout

```
src/
  app/
    api/                    REST endpoints, webhooks, cron jobs, NextAuth
    route.ts                Service metadata for GET /
  lib/
    db/                     Drizzle schema and client
    auth/, authz/           NextAuth options, sessions, RBAC
    services/               ticket, SLA, chat, billing, platform services
    ai/, api/, scim/, ...   feature modules
migrations/                 SQL up/down migrations
scripts/                    local DB, migrations, seed, build wrapper
tests/                      Vitest suites (unit + live HTTP)
worker/                     WhatsApp queue + live-chat worker (separate process)
docs/                       Launch checklists and architecture notes
uploads/                    Local attachment storage (ignored by git)
backups/                    Logical DB snapshots (ignored by git)
```

## Repository split status

This is **phase 1** of an incremental split. The backend is already a separate repository and a separately running process, and it owns all `/api/*` routes, auth, the data layer, migrations and seed tooling.

During the transition, frontend server components still import backend modules from `src/lib/*` directly (resolved through a tsconfig path and `externalDir` in the frontend) so pages keep rendering while the API is extracted. Later phases will convert those pages to call the backend API and remove the direct source import and shared database credentials from the frontend.


