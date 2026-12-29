# DeskNaija WhatsApp worker

Small separate Node.js process for the WhatsApp service desk built into the
existing DeskNaija Next.js app.

**Phases 1-5**: the worker foundation (Redis/BullMQ queues, Socket.IO
live-chat server, authentication, tenant-scoped rooms and tests) plus the
WhatsApp Cloud webhook/outbound/media queue processors and the periodic
retention sweep trigger. It does not create a second desk or duplicate users,
customers, tickets or channel tables: it reads the existing `users`,
`tenants`, `roles`, `role_assignments`, `tickets` and WhatsApp
outbox/media tables and verifies browser sessions through the running
Next.js backend.

## Phase 5: retention sweep trigger

- Every `WHATSAPP_RETENTION_INTERVAL_MS` (default 24h) the worker calls
  `POST {APP_INTERNAL_URL}/api/internal/whatsapp/retention` with the bearer
  secret. The app owns all logic: per-tenant retention months
  (`whatsapp.retention.months`, default 24), private media deletion through
  the storage abstraction, message-body redaction, idempotency and audit.
- The sweep is overlap-guarded (one run at a time) and failures are logged,
  never fatal to the worker.

## Phase 4: inbound media queue

- The app persists inbound media jobs in `whatsapp_media_jobs` (one per
  inbound message, idempotent on `(connection_id, external_message_id)`).
- Every outbox sweep the worker also picks pending media jobs (or stale
  `processing` jobs older than 5 minutes, max 5 attempts) and adds BullMQ jobs
  with stable id `media-<jobId>`.
- The processor calls `POST {APP_INTERNAL_URL}/api/internal/whatsapp/media`
  `{ jobId }`. The app performs the Graph media-metadata fetch, allow-listed
  download, storage write and DB updates; the worker never sees access tokens.
- Permanent failures (unsupported MIME, declared size over the cap, hash
  mismatch, disallowed download host, bad credentials) are returned as
  non-retryable: the job stops, the message is marked `media_status='failed'`
  and the app audits `ticket.whatsapp_media_failed`. Transient errors retry
  like the other queues.

## Phase 2: WhatsApp queues and outbox

- The Next.js app persists webhook deliveries in `whatsapp_webhook_events` and
  queues staff replies in `whatsapp_messages` (`direction = 'outbound'`,
  `status = 'queued'`), returning quickly without calling Meta inline.
- Every `WHATSAPP_OUTBOX_INTERVAL_MS` (default 2000 ms) the worker sweeps the
  DB outbox and adds BullMQ jobs with stable ids:
  - `whatsapp-inbound` job `{ eventId }` (id `inbound-<eventId>`)
  - `whatsapp-outbound` job `{ messageId }` (id `outbound-<messageId>`)
  - `whatsapp-media` job `{ jobId }` (id `media-<jobId>`, Phase 4)
- Processors call the app's bearer-protected internal endpoints with
  `WORKER_INTERNAL_SECRET`:
  - `POST {APP_INTERNAL_URL}/api/internal/whatsapp/webhook` `{ eventId }`
  - `POST {APP_INTERNAL_URL}/api/internal/whatsapp/outbound` `{ messageId }`
  - `POST {APP_INTERNAL_URL}/api/internal/whatsapp/media` `{ jobId }`
  The app keeps the single source of business logic and decrypts channel
  tokens only at send time; the worker never sees access tokens.
- Transient errors (network, 408/429/5xx) retry up to 5 attempts with
  exponential backoff. Other 4xx responses fail fast. When attempts are
  exhausted the worker marks the source row `failed`, copies the job to
  `whatsapp-dlq`, and logs structured errors without secrets.
- Stale `processing` webhook/media rows older than 5 minutes are re-enqueued;
  all processing is idempotent through the message ledger and job ids.

Phase 1 added the worker foundation:

- BullMQ queue constants for `whatsapp-inbound`, `whatsapp-outbound`,
  `whatsapp-media`, `whatsapp-templates`, `whatsapp-maintenance` and
  `whatsapp-dlq`.
- Retry defaults: 5 attempts, exponential backoff starting at 2s, completed jobs
  kept for 1 hour (max 1,000), failed jobs kept for inspection/DLQ copying.
- Stable dead-letter job ids for replay-safe copying.
- Socket.IO server with NextAuth session authentication via the existing app's
  `/api/auth/session` endpoint, followed by a live database reload of the
  principal (deactivation and role changes take effect immediately).
- Server-assigned, tenant-prefixed rooms. Browser clients never choose rooms.
- Internal bearer-protected `POST /internal/emit` endpoint so Next.js API
  handlers can publish events only after their own authorization and DB writes
  succeed.
- `GET /health` probe.
- Dockerfile, pinned package versions and unit/socket tests.

Queue processors for bot triage, consent and reports arrive in Phase 5,
wired into the existing app and this worker. Template sync/sending and media
are Phase 4 (media runs through this worker; template sync runs in the app).

## Prerequisites

- Node.js `24.22.1`
- Redis 8.x reachable at `REDIS_URL`
- The DeskNaija PostgreSQL database (`DATABASE_URL`)
- The existing Next.js backend running (`APP_INTERNAL_URL`, locally
  `http://127.0.0.1:4100`)

## Configuration

Copy `worker/.env.example` to `worker/.env.local` or export the variables in
your shell/process manager.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Existing DeskNaija PostgreSQL database |
| `REDIS_URL` | yes | Redis for BullMQ + Socket.IO adapter |
| `APP_INTERNAL_URL` | yes | Next.js backend origin used for session lookup |
| `WORKER_INTERNAL_SECRET` | yes | Bearer secret for `/internal/emit` and app `/api/internal/whatsapp/*` calls; at least 16 chars |
| `WORKER_HOST` | no | Bind host, default `127.0.0.1` |
| `WORKER_PORT` | no | HTTP + Socket.IO port, default `4200` |
| `WORKER_ALLOWED_ORIGINS` | no | Comma-separated browser origins; defaults to `NEXTAUTH_URL` origin |
| `WHATSAPP_OUTBOX_INTERVAL_MS` | no | DB outbox poll interval in ms, default `2000` (250-60000) |
| `WHATSAPP_RETENTION_INTERVAL_MS` | no | Retention sweep trigger interval in ms, default `86400000` (24h; 60000-604800000) |

Generate the internal secret with `openssl rand -hex 32`. Never commit it.
The worker does not need `NEXTAUTH_SECRET` and never logs cookies or tokens.

## Commands

From `worker/`:

```bash
npm install
npm run typecheck
npm test
npm run build
npm run dev      # tsx watch src/index.ts
npm start        # node dist/index.js (after npm run build)
```

Or from the backend root:

```bash
npm run worker:install
npm run worker:dev
npm run worker:test
npm run worker:build
```

Docker image:

```bash
docker build -t desknaija-whatsapp-worker ./worker
docker run --env-file worker/.env.local -p 4200:4200 desknaija-whatsapp-worker
```

When running in Docker, set `WORKER_HOST=0.0.0.0` and point `DATABASE_URL`,
`REDIS_URL` and `APP_INTERNAL_URL` at addresses reachable from the container.

## Socket.IO contract

Connect to `http://<worker-host>:<port>` with credentials enabled so the
browser sends the existing NextAuth session cookie. The worker calls
`{APP_INTERNAL_URL}/api/auth/session`; an unauthenticated or deactivated user
receives `connect_error` with message `UNAUTHORIZED`.

After authentication the server joins the socket to its own rooms and emits
`ready` with `{ userId, tenantId, supervisor }`.

| Room | Assigned to | Purpose |
|---|---|---|
| `tenant:{tenantId}:staff` | Every connected staff member in the tenant | Tenant-wide ticket notifications |
| `tenant:{tenantId}:queue` | Every connected staff member in the tenant | Unassigned queue notifications |
| `tenant:{tenantId}:monitor` | Admin/supervisor roles only | Supervisor monitoring |
| `tenant:{tenantId}:user:{userId}` | That user only | Personal assignment/notification events |
| `tenant:{tenantId}:ticket:{ticketId}` | Server-authorized ticket subscribers | Per-ticket live chat events |

Role mapping mirrors the main app:

- Legacy mode (`rbacV2` off): `owner`/`admin` are admins and supervisors;
  `agent` is staff; `customer` and other roles are rejected.
- RBAC v2 on: active role keys `tenant_admin`, `department_manager`,
  `group_supervisor` and `agent` are staff; `tenant_admin` is admin and
  `tenant_admin`/`department_manager`/`group_supervisor` are supervisors.
  Customers, `platform_admin`-only users and users without an active staff role
  are rejected.

### Client events

```ts
// Subscribe to one ticket's live messages/status.
socket.emit("ticket:subscribe", ticketId, (response) => {
  // { ok: true, ticketId } or { ok: false, error: "FORBIDDEN" | "NOT_FOUND" | "INVALID_TICKET" }
});

// Leave a ticket room.
socket.emit("ticket:unsubscribe", ticketId, (response) => {});
```

- Agents may subscribe to unassigned tickets and tickets assigned to themselves.
- Admins/supervisors may subscribe to any ticket in their own tenant.
- Ticket/session ids from another tenant return `NOT_FOUND`; another agent's
  ticket returns `FORBIDDEN`.

### Server events

Allowed event names are deliberately whitelisted:

- `ticket.created`
- `ticket.updated`
- `ticket.assigned`
- `ticket.message`
- `ticket.typing`
- `notification.created`

Publish them from the Next.js backend with the internal endpoint below. Do not
call it from a browser.

## Internal emit API

`POST /internal/emit`

Headers:

```text
Authorization: Bearer <WORKER_INTERNAL_SECRET>
Content-Type: application/json
```

Body:

```json
{
  "target": { "type": "ticket", "tenantId": "<tenant-uuid>", "ticketId": "<ticket-uuid>" },
  "event": "ticket.message",
  "payload": { "messageId": "<uuid>", "text": "Hello" }
}
```

Targets: `tenant`, `queue`, `monitor`, `ticket`, `user`.
For `ticket` targets the worker verifies the ticket exists in the given tenant
before emitting. Maximum body size is 64 KB.

Responses: `200 { ok: true, room, event }`, `400` invalid JSON/event/target/
payload, `401` bad or missing secret, `404` ticket not found in tenant, `413`
too large.

## Not yet implemented (Phase 6)

- Embedded Signup, production security review and deployment (Phase 6).
- Data-subject export/deletion workflows beyond the retention sweep
  (Phase 5 covers media purge + body redaction; full deletion awaits
  DPO/legal sign-off).
- UI Socket.IO client wiring and Redis live smoke test (no Docker/Redis is
  installed in the current development environment; unit/socket tests use an
  in-process server plus a fake session verifier; queue logic is tested with
  injected fakes).

Implemented in earlier phases: ticket lifecycle, assignment, collision
locking and the 24-hour window countdown (Phase 3, app-side); media
download/private storage, templates, delivery statuses and safe media
placeholders (Phase 4, app-side plus this worker's media queue); bot
triage, consent opt-out, reports and retention (Phase 5, app-side plus this
worker's retention trigger).
