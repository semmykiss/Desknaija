# Phase 2  -  Channels, automation & Microsoft 365

This document tracks the Phase 2 uplift. Each sub-phase ships behind a
feature flag, with additive reversible migrations, tests, and rollback notes.

## Sub-phase tracker

| Sub-phase | Scope | State |
|---|---|---|
| 2a | Microsoft Graph email channel  -  encrypted credentials, inbound delta sync + threading, outbound delivery, webhook validation, subscriptions + cron | ✅ done |
| 2b | Signed outbound webhooks + delivery ledger | ✅ done |
| 2c | Public REST API (scoped API keys, idempotency, rate limits) | ✅ done |
| 2d | WhatsApp Cloud API channel | ✅ done (inbound sync + client; outbound delivery, webhook signature validation and live Meta E2E still open) |
| 2e | Microsoft Teams (bot / message extension) | ✅ done (inbound sync + client; outbound delivery, webhook signature validation still open) |
| 2f | SCIM 2.0 user/group provisioning | ✅ done (unit + live-server tests; round-trip against a real Entra ID / Okta tenant not tested) |
| 2g | Workflow builder + approvals | ✅ done (unit + live-server tests) |
| 2h | Import / export | ✅ done |
| 2i | Inbound email channel - provider-agnostic forwarding webhook + built-in test sender | ✅ done (webhook + test sender; live provider delivery not tested) |
| 2j | Workspace email settings - sender identity, support email / Reply-To, notification switches, test email, outbox | ✅ done (unit + live-server tests; live provider delivery not tested) |
| 2k | Customer support portal - multi-tenant branding, ticket intake, tracking, replies/reopen, attachments, CSAT, KB & services | ✅ done (unit + live-server tests) |
| 2l | Social channels - Facebook Pages, Instagram Business & X via Zoho-style OAuth connection flow | ✅ done (unit + live-server tests against a mock provider; real Meta/X app delivery not tested) |

---

## 2a  -  Microsoft Graph email channel

### What changed

- **Migration `0010_phase2_graph_email`** (additive):
  - `channel_connections`  -  per-tenant channel config (type, mailbox,
    non-secret config, AES-256-GCM encrypted secret, Graph delta cursor,
    subscription id/expiry, `clientState` for webhook verification, sync state).
  - `channel_messages`  -  idempotency + threading ledger (`UNIQUE(connection_id,
    external_id)`), linking each provider message to its ticket.
  - `email_log.provider`  -  delivery provider (`graph` / `resend` / `stub`).
- **Secret encryption** (`src/lib/crypto/secrets.ts`): AES-256-GCM with a
  per-secret random salt through scrypt and a random IV. Key comes from
  `APP_ENCRYPTION_KEY`. Missing key fails closed when saving credentials;
  tampered/wrong-key data throws. Secrets are never returned by the API.
- **Graph client** (`src/lib/channels/graph.ts`):
  - token via `POST /{tenant}/oauth2/v2.0/token` (client credentials, cached,
    refreshed once on 401),
  - `POST /users/{mailbox}/sendMail` with HTML body and `Message-ID`,
    `In-Reply-To`, `References` headers,
  - `GET /users/{mailbox}/mailFolders('inbox')/messages/delta` with
    `@odata.nextLink` pagination and persisted `@odata.deltaLink`,
  - `POST/PATCH/DELETE /subscriptions` for change notifications.
  - HTML → plain-text conversion, Graph header parsing, auto-reply / draft /
    own-mailbox filtering  -  all pure functions.
- **Inbound ingestion** (`src/lib/channels/email-ingest.ts`): per-connection
  delta sync → skip rules → idempotent claim → thread match (`In-Reply-To` /
  `References` on stored Message-IDs, then Graph `conversationId`) → existing
  ticket reopens via `addCustomerMessage`, or a new ticket is created
  (`channel = email`, `source = graph-email`) with customer find-or-create.
  Per-message failures are recorded on the message row and do not stop the
  batch. Delta cursor, `last_sync_at` and `last_error` are persisted.
- **Outbound delivery** (`src/lib/services/email.ts`): when an active
  `email_graph` connection exists and the `emailGraph` flag is on, email is
  sent through Graph from that mailbox (failures report `failed`; no silent
  fallback to another provider). The generated Message-ID and
  `In-Reply-To`/`References` thread replies onto the last message for the
  ticket. Without a Graph connection, Resend/stub behaviour is unchanged.
  Every email records its `provider`.
- **Channel service + RBAC** (`src/lib/services/channels.ts`): new permissions
  `channel.view` (tenant admin, department manager, auditor) and
  `channel.manage` (tenant admin). Managing/syncing requires tenant scope.
  Listing is tenant-scoped; cross-tenant by-id access is 404. Disabling is a
  soft disable (`status = disabled`) via `DELETE` (history kept). Channel
  connections can be edited in place (`PATCH`) and permanently removed with
  `DELETE ...?permanent=1` (audited as `channel.deleted`; channel message
  history is removed while tickets, customers, email log and audit rows are
  kept; a Graph subscription is removed best-effort first). Every mutation is
  audited (`channel.created`, `channel.updated`, `channel.disabled`,
  `channel.deleted`, `channel.synced`, `channel.subscribed`,
  `channel.unsubscribed`).
- **API routes**:
  - `GET/POST /api/manage/channels`
  - `GET/PATCH/DELETE /api/manage/channels/[id]`
  - `POST /api/manage/channels/[id]/sync`
  - `POST/PATCH/DELETE /api/manage/channels/[id]/subscription`
  - `GET/POST /api/channels/graph/notifications` (validation handshake echoes
    `validationToken`; notifications are matched on subscription id and
    constant-time `clientState`; unknown notifications are acknowledged 202
    without processing)
  - `GET/POST /api/cron/graph` (cron secret or platform admin; runs delta sync
    and renews subscriptions expiring within 30 minutes)
- **Feature flag `emailGraph`** (`FEATURE_EMAIL_GRAPH`, per-tenant
  `settings.features.emailGraph`): default off; enabled for new signups and
  the demo seed. When off, new connections are refused but existing data stays
  readable.
- **UI**: Settings → **Channels** tab (connect mailbox, credential source,
  sync, subscribe/renew, enable/disable, clear secret, last error).

### Microsoft 365 setup (official Graph model)

1. Register an app in Microsoft Entra ID and create a client secret.
2. Grant the **application** permissions `Mail.ReadWrite` and `Mail.Send` on
   Microsoft Graph, then grant admin consent.
3. Restrict the app to the support mailbox(es) with an Exchange Online
   application access policy (New-ApplicationAccessPolicy with the app's
   client id and the mailbox address group). Without this restriction the app
   can read every mailbox in the tenant.
4. Create the connection in Settings → Channels (or set `GRAPH_TENANT_ID`,
   `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_MAILBOX`).
5. For push notifications, expose a public HTTPS endpoint and create a
   subscription (Subscribe). Graph mail subscriptions are short-lived (max
   4230 minutes); the cron job renews them. Delta sync works without
   subscriptions when `/api/cron/graph` is scheduled (e.g. every minute).

### Configuration

```dotenv
APP_ENCRYPTION_KEY="<openssl rand -base64 32>"
GRAPH_TENANT_ID=""
GRAPH_CLIENT_ID=""
GRAPH_CLIENT_SECRET=""
GRAPH_MAILBOX=""
# GRAPH_NOTIFICATION_URL="https://your-host/api/channels/graph/notifications"
CRON_SECRET=""
```

### Tests

- `tests/channels.test.ts` (20 unit): encryption/decryption, tamper/wrong-key
  failure, masking; HTML-to-text; message normalization, skip rules and
  threading; config precedence; token caching + 401 refresh; sendMail payload
  and headers; delta pagination; subscription payload/expiry clamp; ingest
  create/reply, idempotency, skip rules and partial failure.
- `tests/channels-http.test.ts` (5 live-server scenarios): RBAC, CRUD,
  encrypted secret never returned, duplicate mailbox 409, rotate/clear/disable,
  fail-closed sync, webhook handshake + clientState validation, subscription
  error, cron auth, tenant isolation and feature-flag rollback.

### Migration & rollback

- Apply: `npm run migrate -- up` (writes a pre-migration snapshot to
  `backups/`). Roll back: `npm run migrate -- down 1` (drops only the two new
  tables and the `email_log.provider` column).
- Feature rollback: set `FEATURE_EMAIL_GRAPH=0` or
  `PATCH /api/settings { features: { emailGraph: false } }`. Existing email
  delivery falls back to Resend/stub.
- Key rotation: ciphertexts sealed with the old `APP_ENCRYPTION_KEY` cannot be
  decrypted after rotation; re-enter each connection's client secret (the
  channel reports a decrypt error until then).

### Not done yet (Phase 2a)

- Live Microsoft 365 end-to-end test (requires a real Entra app + mailbox);
  Graph HTTP is covered with fake fetch.
- No shared-mailbox delegation, no folder rules, no attachment ingestion from
  inbound mail, no HTML sanitizer/quote stripping for inbound bodies yet.
- Webhook processing is synchronous inside the request (idempotent, but a
  queue/worker is recommended at scale).
- No Graph subscription lifecycle events (`reauthorizationRequired`,
  `missed`) handling yet beyond cron renewal.
- No per-connection rate limiting or mailbox concurrency controls.
- Connection changes are not versioned beyond the audit trail.

---

## 2b  -  Signed outbound webhooks + delivery ledger

### What changed

- **Migration `0011_phase2_webhooks`** (additive):
  - `webhooks`  -  per-tenant endpoint (name, URL, description, subscribed
    `events` JSONB, AES-256-GCM encrypted `secret`, `status` =
    `active` / `disabled`, `created_by`).
  - `webhook_deliveries`  -  delivery ledger, one row per (event, webhook)
    chain: event id + type, JSONB payload snapshot, status (`pending` /
    `retrying` / `success` / `failed`), `attempts` / `max_attempts`,
    `next_attempt_at`, response status + body (first 2,000 chars), error,
    duration, `delivered_at`. Indexed by tenant+created, webhook+created and
    `(status, next_attempt_at)` for due polling.
  - RBAC backfill: `webhook.view` (tenant admin, department manager,
    auditor) and `webhook.manage` (tenant admin); the same defaults are in
    `src/lib/authz/permissions.ts` for newly provisioned tenants.
- **Signing + verification** (`src/lib/webhooks/signature.ts`):
  - Secret format `whsec_<base64url(24 random bytes)>`, generated on create
    or rotate, encrypted at rest with `APP_ENCRYPTION_KEY` (same AES-256-GCM
    helper as channel credentials). Returned in plaintext only by create and
    rotate-secret; every other endpoint exposes `hasSecret` only.
  - Signature: `sha256=<hex>` where the HMAC-SHA256 key is the secret and the
    message is the literal string `"<unix-seconds>.<raw request body>"`.
  - Headers: `X-DeskNaija-Signature`, `X-DeskNaija-Timestamp`,
    `X-DeskNaija-Event`, `X-DeskNaija-Delivery`, `X-DeskNaija-Attempt`.
  - `verifyWebhookSignature` compares in constant time and rejects
    timestamps more than 300 seconds from now (replay guard). Verify against
    the raw body before JSON parsing, e.g. in Node:
    ```ts
    const ts = req.headers["x-desknaija-timestamp"];
    const body = await rawBody(req);
    const good = verifyWebhookSignature({
      secret: process.env.DESKNAIJA_WEBHOOK_SECRET!,
      timestamp: ts,
      body,
      signature: req.headers["x-desknaija-signature"],
    });
    ```
- **Event catalogue** (`src/lib/webhooks/events.ts`, client-safe so the
  settings UI can render it):
  `ticket.created`, `ticket.updated`, `ticket.replied`, `ticket.note_added`,
  `ticket.customer_replied`, `ticket.reopened`, `ticket.transferred`,
  `ticket.sla_at_risk`, `ticket.sla_breached`, `ticket.automation`, plus
  wildcard `*` for all current and future events.
  Internal timeline event types map: `created` → `ticket.created`, `updated` →
  `ticket.updated`, `reply` → `ticket.replied`, `note` → `ticket.note_added`,
  `customer_reply` → `ticket.customer_replied`, `reopened` →
  `ticket.reopened`, `transferred` → `ticket.transferred`, `automation` →
  `ticket.automation`; `sla` events become `ticket.sla_breached` when the
  monitor fired a breach, otherwise `ticket.sla_at_risk`. Unknown internal
  types are ignored.
- **Enqueue** (`enqueueTicketEventWebhooks`, called from `addTicketEvent`):
  one `pending` delivery per matching active webhook, with a ticket snapshot
  and event metadata in the JSONB payload. Runs in the same background flow
  as timeline writes and fails soft (logged, ticket write still succeeds).
  Requires the tenant's `webhooks` feature flag.
- **Delivery** (`dispatchDueWebhookDeliveries`, cron + test):
  - picks due `pending` / `retrying` rows (up to 200 per run, default 50),
  - re-validates the target URL + DNS at send time and refuses non-active,
    deleted or undecryptable webhooks (marks the delivery failed),
  - POSTs `application/json`, 10 s timeout, **never follows redirects**
    (3xx is recorded as a failure), `User-Agent: DeskNaija-Webhooks/1.0`,
  - retries non-2xx / network errors with backoff 60 s, 5 min, 30 min, 2 h,
    6 h, then terminal `failed` after 6 attempts (`planWebhookDelivery`).
    `webhook.test` is single-attempt (`max_attempts = 1`) so the UI gets an
    instant pass/fail.
  - Payload shape: `{ id, type, createdAt, data: { ticket: {...}, event: {
    type, message, actorName, meta } } }`; test deliveries use
    `type: "webhook.test"` with `{ message, webhookId }`.
- **SSRF guard** (`validateWebhookUrl` / `validateWebhookUrlResolved`):
  only `http(s)` URLs, no embedded credentials/fragments; rejects localhost,
  `*.localhost`, `*.internal`, `*.local`, `*.home.arpa`, single-label hosts
  and any IP literal in loopback, private (RFC 1918), link-local
  (169.254.0.0/16 incl. cloud metadata, fe80::/10), CGNAT, unspecified,
  multicast, reserved/benchmarking ranges. Hostnames are resolved (A + AAAA)
  and every answer must be a public address. `http://` and private targets
  are allowed only when `allowPrivateWebhookTargets()` is true: non-production
  runs by default; `WEBHOOK_ALLOW_PRIVATE=1` / `0` overrides; production
  defaults to public `https://` only. Manual redirects, per-request
  re-validation and connect-time DNS pinning caveats are noted below.
- **RBAC + audit** (`src/lib/services/webhooks.ts`):
  `webhook.view` / `webhook.manage` plus **tenant scope** are required for
  every endpoint (department managers and auditors get tenant-scoped or
  department-scoped grants and therefore read-only). Webhooks are soft-disabled
  (`DELETE` → `status = disabled`), never hard-deleted, so deliveries remain.
  Every mutation is audited: `webhook.created`, `webhook.updated`,
  `webhook.enabled`, `webhook.disabled`, `webhook.secret_rotated`,
  `webhook.tested`.
- **Shared cron auth** (`src/lib/authz/cron.ts`): `authorizeCron` accepts
  `CRON_SECRET` via `x-cron-secret` or `Authorization: Bearer` (constant-time)
  or a platform admin session (`platform.operate` at tenant scope), else
  401/403. `/api/cron/graph`, `/api/cron/sla` and `/api/cron/webhooks` all use
  it now.
- **API routes**:
  - `GET/POST /api/manage/webhooks`
  - `GET/PATCH/DELETE /api/manage/webhooks/[id]` (GET includes latest
    deliveries)
  - `POST /api/manage/webhooks/[id]/rotate-secret`
  - `POST /api/manage/webhooks/[id]/test`
  - `GET /api/manage/webhooks/[id]/deliveries?limit=`
  - `GET/POST /api/cron/webhooks` → `{ ok, attempted, succeeded, retrying,
    failed, skipped }` (schedule every minute)
- **Feature flag `webhooks`** (`FEATURE_WEBHOOKS`, per-tenant
  `settings.features.webhooks`): default off; enabled for new signups and the
  demo seed. Creation, update and test are refused when off (existing webhooks
  stay readable and disableable); enqueueing checks the tenant flag at event
  time so turning it off stops new deliveries immediately.
- **UI**: Settings → **Webhooks** tab (list, create with event checkboxes,
  Send test, Deliveries ledger table, Rotate secret with one-time reveal,
  Disable/Enable; warns when `APP_ENCRYPTION_KEY` is not configured).

### Configuration

```dotenv
APP_ENCRYPTION_KEY="<openssl rand -base64 32>"   # required to create/rotate
CRON_SECRET="<random>"                           # /api/cron/webhooks auth
# WEBHOOK_ALLOW_PRIVATE="0"                      # dev allows private targets by default; prod blocks unless "1"
# FEATURE_WEBHOOKS="1"                           # env force-enable for every tenant
```

Cron schedule (e.g. Vercel Cron or any scheduler):

```
* * * * *  POST /api/cron/webhooks   (header x-cron-secret: $CRON_SECRET)
* * * * *  POST /api/cron/graph
* * * * *  POST /api/cron/sla
```

### Tests

- `tests/webhooks.test.ts` (16 unit): sign/verify round-trip, tampered body
  and secret, wrong-length signature, stale/future timestamps; event catalogue
  mapping and wildcard matching, normalisation rejections; retry plan
  (success, backoff sequence, terminal failure); SSRF cases for IPv4/IPv6
  literals, localhost/internal hostnames, embedded credentials, protocol
  rules and DNS resolution with an injected resolver.
- `tests/webhooks-http.test.ts` (8 live-server scenarios, local signed
  receiver on `127.0.0.1`): permission matrix (agents 403, department
  managers tenant-scoped read-only, owner manage), validation (bad events,
  private URL blocked when `WEBHOOK_ALLOW_PRIVATE=0`, non-http), create returns
  secret once and list/get/audit never contain it, signed `webhook.test`
  delivery verified against the raw body + recorded delivery, ticket creation
  enqueues `ticket.created` and cron delivers it, flaky 503 receiver yields
  `retrying` with ~60 s backoff then succeeds on cron, disable/rotate/audit,
  cross-tenant 404, cron 401/403 and feature-flag rollback.
- Full suite after 2b: **228 tests across 19 files passed** (unit + opt-in
  HTTP suites), `npx tsc --noEmit` and `npm run build` clean, and the browser
  e2e chain (smoke, chat, SalesIQ, CSAT, realtime contacts) green.

### Migration & rollback

- Apply: `npm run migrate -- up` (snapshot in `backups/`). Roll back:
  `npm run migrate -- down 1` (drops only `webhook_deliveries`, `webhooks` and
  the two permission codes / grants).
- Feature rollback: set `FEATURE_WEBHOOKS=0` or
  `PATCH /api/settings { features: { webhooks: false } }`; pending/retrying
  rows stay in the ledger and resume dispatching if the flag is re-enabled.
- Disabling a webhook does not delete it or its deliveries.

### Not done yet (Phase 2b)

- No per-tenant/per-endpoint rate limiting, concurrency lease or worker split
  yet; `dispatchDueWebhookDeliveries` is a single cron-driven batch (up to 200
  per run) and delivery is at-least-once (consumers should dedupe on
  `X-DeskNaija-Delivery` / payload `id`).
- SSRF guard validates DNS at save and at send time but Node `fetch` may
  re-resolve between the check and the connection (DNS rebinding); a pinned
  dispatcher/egress proxy is recommended for hostile multi-tenant production.
- Delivery signing uses one active secret per webhook; rotation takes effect
  immediately (no dual-secret grace window). Recipients should key by
  `X-DeskNaija-Delivery` and tolerate a short overlap during rotation.
- Delivery ledger is unbounded and not yet pruned/archived; no manual replay
  endpoint or delivery export yet (rotate / send test only).
- Only ticket timeline events are emitted; no webhook events for chat,
  customers, SLA policy changes, settings, or channel sync yet.
- No event filtering by department/queue, no custom headers, no payload
  templates, no dead-letter alerts or delivery metrics dashboards.
- `webhook.test` is attempted synchronously inside the HTTP request and can
  wait up to 10 s for an unreachable receiver.

---

## 2c - Public REST API (scoped keys, idempotency, rate limits)

### What changed

- **Migration `0012_phase2_rest_api`** (additive):
  - `api_keys` - per-tenant keys: `key_id` (lookup id), `prefix` (display
    `dnk_<keyId>`), `secret_hash`, `scopes` JSONB, `rate_limit_per_minute`,
    `status`, `expires_at`, `last_used_at`, `revoked_at`, `created_by`.
  - `api_idempotency_keys` - stored responses keyed by
    `UNIQUE(api_key_id, idempotency_key)` with request fingerprint, status,
    response status/body, `completed_at`, `expires_at`.
  - `api_rate_limit_windows` - per-key fixed-window counters keyed by
    `(api_key_id, window_start)`, shared across server instances.
  - RBAC backfill: `apikey.view` (tenant_admin, auditor) and `apikey.manage`
    (tenant_admin) added to existing system roles.
- **Key format & storage** (`src/lib/api/keys.ts`):
  `dnk_<16 hex keyId>_<43 char base64url secret>` (256-bit CSPRNG secret).
  The public prefix is `dnk_<keyId>`. At rest only
  `secret_hash = sha256("<keyId>.<secret>")` is stored; verification is
  constant time (`timingSafeEqual`). The full key is returned **once** by the
  create response and never listed, logged, audited or returned again.
  Serialized key metadata omits `secretHash` and the raw `keyId`.
- **Key lifecycle** (`src/lib/services/api-keys.ts`):
  - create: `name` 2-150, `description` <= 500 (optional), `scopes` non-empty
    list of known scopes (deduped, canonical order), `rateLimitPerMinute`
    1-6000 (default 60), `expiresAt` ISO timestamp in the future (or `null`).
  - update: rename, re-describe, change scopes/rate limit/expiry (`null`
    clears expiry); no-op updates keep `updatedAt` and write no audit; revoked
    keys are immutable (409).
  - revoke (`DELETE`): soft revoke (`status = revoked`, `revokedAt` set);
    idempotent (repeat `DELETE` returns 200 with the original `revokedAt`);
    rows and audit history are never hard-deleted.
  - missing, malformed and cross-tenant ids all return 404.
- **Request pipeline** (`src/lib/api/http.ts`, one wrapper per `/api/v1`
  route), in order:
  1. **Authentication** from `Authorization: Bearer <key>` or `X-API-Key`.
     Missing key -> 401 `missing_api_key`; malformed header, unknown key,
     tampered secret -> 401 `invalid_api_key`; revoked or expired key -> 401
     `api_key_inactive`; deactivated/removed key owner -> 401
     `owner_inactive`; all 401s send `WWW-Authenticate: Bearer`. When the
     tenant's `restApi` flag is off -> 403 `feature_disabled`.
  2. **Effective actor**: the key creator's actor is resolved **live from the
     database on every request** and intersected with the key's scopes
     (`scopedActor`). Role reassignment/revocation, deactivation and
     restricted-department membership changes therefore take effect
     immediately; a key can never exceed its scopes or its owner's current
     RBAC rights (own/group/department/tenant scopes are preserved).
  3. **Rate limit** (before idempotency, so replays count):
     `consumeApiRateLimit` increments the key's counter for the current
     one-minute UTC window in Postgres. Every authenticated response carries
     `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`;
     exceeding the limit returns 429 `rate_limit_exceeded` with
     `Retry-After` (whole seconds, >= 1). Old windows are pruned
     opportunistically after 10 minutes. `last_used_at` is touched at most
     every 15 seconds.
  4. **Body cap**: JSON bodies are capped at 256 KiB (checked on
     `Content-Length` and after reading); larger -> 413 `payload_too_large`.
  5. **Idempotency** (mutating methods only; see below).
  6. **Handler** with passing `rawBody` for strict zod parsing
     (`parseApiJsonObject`, `parseApiInput`).
  Every response carries `X-Request-Id` and `Cache-Control: no-store`. One
  structured JSON log line per request (`msg: "public_api_request"`, request
  id, method, path, status, duration, key/tenant ids, outcome) is written to
  `console.info` / `warn` / `error`; unhandled errors log a stack trace and
  return 500 `internal_error` without leaking details.
- **Response shapes**:
  - success: `{ "data": ... }`; lists add
    `"pagination": { "limit", "offset", "hasMore" }`;
  - errors: `{ "error": { "code": "...", "message": "..." } }`;
  - codes: `missing_api_key`, `invalid_api_key`, `api_key_inactive`,
    `owner_inactive`, `feature_disabled`, `insufficient_scope`, `not_found`,
    `validation_error`, `invalid_json`, `invalid_idempotency_key`,
    `idempotency_key_reused`, `idempotency_in_progress`, `bad_request`,
    `forbidden`, `conflict`, `payload_too_large`, `rate_limit_exceeded`,
    `internal_error`.
- **Shared staff ticket logic** (`src/lib/services/staff-tickets.ts`):
  `createStaffTicket`, `updateStaffTicket`, `addStaffTicketMessage` are now
  used by both the dashboard routes and `/api/v1`, so validation, restricted
  departments, custom fields, automations, notifications, webhooks and audit
  cannot drift between surfaces. `listTickets` gained additive `offset`
  support.

### Endpoints

| Method & path | Required scope | Notes |
|---|---|---|
| `GET /api/v1/me` | any valid key | Returns `{ key, owner: { id, name, email }, tenantId, effectivePermissions }` (no secret/hash). |
| `GET /api/v1/tickets` | `ticket.view` | Filters: `status`, `priority`, `type`, `channel` (incl. `api`), `tag`, `assigneeId`, `departmentId`, `q`; `sort` = `newest` / `oldest` / `priority` / `due` / `updated` (default order); `limit` 1-100 (default 25), `offset` 0-100000. Unknown or invalid query params -> 400 `validation_error`. Fetches `limit + 1` to compute `hasMore`. Serializes ticket summaries only (no tokens/metadata/source). |
| `POST /api/v1/tickets` | `ticket.create` | Strict body: `subject` 2-300, `body` 1-20000, optional `priority`, `type`, `category`, `customerId`, `departmentId`, `groupId`, `assigneeId`, `tags` (<= 20), `customFields`, `serviceId`. Server forces `channel: "api"` and `source: "rest-api"`. 201 `{ data: ticket }`. |
| `GET /api/v1/tickets/[id]` | `ticket.view` | `{ data: { ticket, customer, messages, events, followers } }` with explicit projections (no `portalToken`, `csatToken`, `metadata`, `source`). Invisible, missing, non-UUID or cross-tenant tickets are 404 `not_found`. Restricted departments require active membership. |
| `PATCH /api/v1/tickets/[id]` | per field (see below) | Strict body; at least one field. 200 `{ data: ticket }`. |
| `POST /api/v1/tickets/[id]/messages` | `ticket.reply` (public) / `ticket.note` (internal) | Strict body `{ body (1-20000), internal? }`; `internal` defaults to `false`. Public replies email the customer when an email is on file; internal notes are never emailed. 201 `{ data: message }`. |

**PATCH scope mapping** (the key must hold **every** scope required by the
fields present; nothing is applied if any required scope is missing, and the
key owner's live RBAC permission is also enforced by the shared service):

| Field | Required API scope |
|---|---|
| `subject`, `priority`, `type`, `category`, `tags`, `customFields` | `ticket.update` |
| `status: "pending"` or `"open"` on an active ticket | `ticket.update` |
| `status: "resolved"` or `"closed"` | `ticket.close` |
| `status: "open"` / `"pending"` on a resolved/closed ticket (reopen) | `ticket.close` |
| `assigneeId`, `groupId` | `ticket.assign` |

### Scope catalogue

| Scope | Allows |
|---|---|
| `ticket.view` | List tickets, read ticket detail, messages and timeline |
| `ticket.create` | Create tickets |
| `ticket.update` | Change subject, priority, pause/resume (`pending`/`open`), type, category, tags, custom fields |
| `ticket.assign` | Set or clear assignee or group |
| `ticket.close` | Resolve, close or reopen tickets |
| `ticket.reply` | Post public replies (emails the customer when possible) |
| `ticket.note` | Post internal notes |
| `ticket.transfer` | Reserved in the catalogue for the department transfer endpoint (not exposed yet) |

### Idempotency

- Applies to `POST`, `PATCH`, `PUT`, `DELETE`; `GET` ignores the header.
- Header `Idempotency-Key`: 8-255 visible ASCII characters (`\x21-\x7e`);
  invalid -> 400 `invalid_idempotency_key`.
- Identity is `(API key, Idempotency-Key)` with a request fingerprint over
  `METHOD`, `path + query` and the **raw body**. Different API keys may reuse
  the same value independently.
- First request claims a `processing` row; a completed response (any status
  below 500, including 4xx validation/authz errors) is stored for **24 hours**
  and replayed with the original status/body plus `Idempotent-Replayed: true`.
- Same key with a different request -> 409 `idempotency_key_reused` (the
  original record is untouched and still replays). Concurrent in-flight
  request -> 409 `idempotency_in_progress` with `Retry-After: 1`.
- 5xx responses release the claim so clients can retry safely.
- Replays still consume rate-limit quota.

### Rate limiting

- Per-key, fixed one-minute window aligned to UTC minutes, stored in Postgres
  so every app instance sees the same count.
- Default 60 requests/minute; configurable 1-6000 per key at
  create/update time. `X-RateLimit-*` headers are returned on every
  authenticated response (including errors/replays); 429 responses include
  `Retry-After`.
- Limits are independent per key; one key exhausting its quota does not affect
  other keys.

### Key management API & RBAC

Routes mirror the webhook management surface and are **tenant-scoped**:
the actor needs `apikey.view` (GET) or `apikey.manage` (POST/PATCH/DELETE) **at
tenant scope**. `tenant_admin` has both, `auditor` is view-only,
`department_manager` and `agent` have neither, and a department-scoped custom
role with `apikey.*` is still refused (403).

| Route | Permission | Response |
|---|---|---|
| `GET /api/manage/api-keys` | `apikey.view` | 200 `{ rows }` newest first |
| `POST /api/manage/api-keys` | `apikey.manage` | 201 `{ row, key }` - `key` shown only here |
| `GET /api/manage/api-keys/[id]` | `apikey.view` | 200 `{ row }` |
| `PATCH /api/manage/api-keys/[id]` | `apikey.manage` | 200 `{ row }`; 409 if revoked |
| `DELETE /api/manage/api-keys/[id]` | `apikey.manage` | 200 `{ row }` soft revoke; idempotent |

- `restApi` flag off: create/update are refused (403); list/get/revoke still
  work so existing keys can be inspected and withdrawn during an incident.
- Audit actions: `api_key.created`, `api_key.updated` (field names only),
  `api_key.revoked` (name + prefix). Secrets and hashes are never audited.
- **UI**: Settings -> **API keys** tab (shown when the workspace flag is on
  and the viewer has tenant-scope `apikey.view`): list keys with prefix,
  scopes, rate limit, expiry, last-used, status; create form (name,
  description, scope checkboxes, rate limit, optional expiry); one-time
  full-key reveal with copy; revoke with confirmation. Editing an existing
  key's scopes/limit/expiry is API-only for now (no edit form).

### Configuration

```dotenv
# FEATURE_REST_API="1"   # env force-enable for every tenant (overrides settings.features.restApi)
```

Feature flag `restApi` (`settings.features.restApi`): default **off** for
existing workspaces, enabled for new signups and the demo seed. Turn it off to
disable `/api/v1` for every key in a workspace without deleting key records.

Example:

```bash
curl -s http://localhost:3000/api/v1/tickets \
  -H "Authorization: Bearer $DESKNAIJA_API_KEY"

curl -s -X POST http://localhost:3000/api/v1/tickets \
  -H "Authorization: Bearer $DESKNAIJA_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ticket-2026-0001" \
  -d '{"subject":"Payment failed on checkout","body":"Customer was charged twice.","priority":"high"}'
```

### Tests

- `tests/api-keys.test.ts` (14 unit tests): key generation format/uniqueness,
  parsing/rejection matrix, hash + constant-time verification; scope
  normalisation, `scopedActor` intersection and immutability, `assertApiScopes`;
  Idempotency-Key validation and fingerprint; fixed-window rate limit math and
  headers.
- `tests/rest-api-http.test.ts` (12 live-server scenarios, `RBAC_E2E=1`):
  - auth failures (missing/malformed/unknown/tampered/expired/revoked/
    deactivated-owner) with structured errors, `WWW-Authenticate`,
    `X-Request-Id`, `Cache-Control`; `/api/v1/me` with bearer and `X-API-Key`;
  - management RBAC (agent/manager 403, auditor read-only, tenant-scope
    requirement, validation errors, secrets absent from list/detail/audit);
  - scope capping and granular PATCH/message scopes (mixed payload refused;
    reopen needs `ticket.close`);
  - pagination/filtering/sorting/search, non-overlapping pages, detail
    projection and token redaction;
  - strict validation, malformed JSON, oversized 413 body cap;
  - idempotent POST/PATCH replay, 409 on payload reuse, per-key scoping,
    stored 4xx replays, invalid keys, GET ignoring the header;
  - per-key rate limits, headers, 429 + `Retry-After`, replays consuming
    quota, other keys unaffected;
  - key update/expiry/soft-revoke lifecycle and audit trail;
  - live RBAC cascade: role revocation strips key permissions, owner
    deactivation -> `owner_inactive`, re-grant + reactivation restores;
  - tenant isolation (tickets, messages, key management);
  - `restApi` kill switch with key records still manageable and clean
    re-enable behaviour.
- Full suite after 2c: **254 tests across 21 files passed** (unit + opt-in
  HTTP suites), `npx tsc --noEmit` and `npm run build` clean.

### Migration & rollback

- Apply: `npm run migrate -- up` (snapshot written to `backups/`). Applied
  locally as `0012_phase2_rest_api`.
- Roll back: `npm run migrate -- down 1` - drops `api_rate_limit_windows`,
  `api_idempotency_keys`, `api_keys` and removes the two permission codes and
  their grants; no existing table is touched.
- Feature rollback: set `FEATURE_REST_API=0` or
  `PATCH /api/settings { features: { restApi: false } }`; `/api/v1` returns
  403 `feature_disabled` and create/update are refused, while existing key
  records remain listed and revocable. Re-enabling restores existing active
  keys (previously revoked/expired keys stay dead).

### Not done yet (Phase 2c)

- **No write endpoints beyond tickets/messages**: no ticket transfer (the
  `ticket.transfer` scope is reserved), merge, attachments/upload, customers,
  contacts, agents, groups, departments, SLAs, KB or analytics via `/api/v1`.
- **No OAuth2 client-credentials flow / app installations**: API keys are
  tenant-level, created by a user and bound to that user's live RBAC; there
  are no per-integration apps, key rotation with dual-secret overlap, key
  ownership transfer, or per-key IP allowlists/audit of individual key use.
- **Idempotency**: only completed responses < 500 are stored; 5xx is not
  persisted; there is no manual purge or admin view of idempotency records
  (expired rows are pruned opportunistically). `in_progress` rows are only
  released on completion or 5xx; a crashed process leaves the row until the
  24h TTL expires (clients get 409 `idempotency_in_progress` meanwhile).
- **Rate limiting**: fixed-window per key only (no burst smoothing, per
  endpoint weighting, global tenant/IP limits, or admin override during an
  incident); windows are pruned opportunistically rather than by cron.
- **No public API docs UI / OpenAPI 3 specification / SDKs** yet; this
  document is the reference.
- **List endpoint**: single `sort` field, no cursor pagination (offset capped
  at 100,000), no field selection/expansion, no `updatedSince` sync cursor and
  no bulk operations.
- **Settings UI**: editing existing keys (scopes/rate limit/expiry/description)
  is API-only; list is not paginated; no usage chart or last-request log view
  per key.
- **HTTP hardening**: no CORS configuration (the API is server-to-server),
  no request timeout at the route layer, no ETag/conditional requests; replay
  and 429 logs are structured console lines only (no metrics/tracing sink yet).
- **Key hashing** is a fast SHA-256 of a 256-bit random secret (not
  password-style stretching); this is appropriate for high-entropy keys but
  would not protect low-entropy keys.


## 2d  -  WhatsApp Cloud API channel

### What changed

- **No new migration** (reuses the Phase 2a tables):
  - `channel_connections`  -  a `whatsapp` connection stores the phone number
    in `address`, the Meta `phoneNumberId` in `config.phoneNumberId`, and
    the `WAAccessToken` in the encrypted `secret`.
  - `channel_messages`  -  idempotency + threading ledger for inbound
    WhatsApp messages.
- **Feature flag `whatsapp`** (`FEATURE_WHATSAPP`, per-tenant
  `settings.features.whatsapp`): default off; enabled for new signups and
  the demo seed.
- **WhatsApp client** (`src/lib/channels/whatsapp.ts`, official Graph API,
  plain `fetch`, injectable `fetchImpl`):
  - `resolveWhatsAppConfig`  -  per-connection values win over
    `WHATSAPP_PHONE_NUMBER_ID` / `WHATSAPP_ACCESS_TOKEN` env vars.
  - `listWhatsAppMessages`  -  paginated `GET /{phoneNumberId}/messages`
    (cursor via `paging.next`).
  - `sendWhatsAppMessage`  -  outbound `POST /{phoneNumberId}/messages`
    with `messaging_product: whatsapp`; supports text and media payloads.
  - `normalizeWhatsAppMessage`  -  pure mapping to the GraphMessage shape
    consumed by the shared ingest pipeline; skips own messages
    (`isFromMe` or sender matching the connection address).
- **Inbound ingestion** (`src/lib/channels/whatsapp-ingest.ts`):
  - `whatsappMessagesToGraphMessages` converts raw WhatsApp messages to
    GraphMessages (dropping skipped ones).
  - `syncWhatsAppMessages` pulls all pages via the client, ingests via the
    shared `ingestMessages` pipeline (thread matching, idempotency,
    ticket creation/replies all reused from Phase 2a), and persists
    `last_sync_at` / `last_error`.
  - `syncAllWhatsAppConnections` cron entry point.
- **Channel service** (`src/lib/services/channels.ts`):
  - create/update schemas now accept `type: "whatsapp"` (address = phone
    number, `config.phoneNumberId` required, secret = access token).
  - create/update/sync enforce the `whatsapp` feature flag per tenant.
  - `syncChannelConnection` dispatches by connection type
    (email_graph → Graph ingest, whatsapp → WhatsApp ingest).
  - `serializeConnection` exposes `config.phoneNumberId`.
- **UI**: Settings → Channels form gains a channel-type selector
  (Microsoft 365 email / WhatsApp Cloud) and WhatsApp-specific fields
  (phone number, phone number id, access token).

### Configuration

```dotenv
FEATURE_WHATSAPP="1"   # env force-enable for every tenant (overrides settings.features.whatsapp)
WHATSAPP_PHONE_NUMBER_ID=""
WHATSAPP_ACCESS_TOKEN=""
```

### Tests

- `tests/whatsapp.test.ts` (12 unit): config resolution (connection/env
  precedence), normalize/skip rules, message↔GraphMessage conversion,
  paginated listing with cursor, send payload and validation errors.

### Migration & rollback

- No migration (reuses Phase 2a tables). Roll back the flag
  (`PATCH /api/settings { features: { whatsapp: false } }` or
  `FEATURE_WHATSAPP=0`); existing connection/message rows stay readable
  and disableable.

### Not done yet (Phase 2d)

- No live Meta end-to-end test (requires a real phone number id + token).
- No outbound delivery wiring: public replies on tickets are not sent
  through WhatsApp yet (only the send-message client exists).
- No webhook signature validation for WhatsApp (inbound messages arrive
  via polling sync, not webhook push).
- No per-connection rate limiting on the Graph API calls.

---

## 2i - Inbound email channel (provider-agnostic forwarding webhook)

An alternative to Microsoft Graph for workspaces that do not have an Entra
app registration: create an `email_inbound` connection for the address
customers write to, forward that mailbox (or point an email provider's inbound
webhook) at the generated webhook URL, and received mail becomes tickets and
threaded replies through the same pipeline as Graph mail.

### What changed

- **No new migration** (reuses the Phase 2a tables):
  - `channel_connections` with `type = 'email_inbound'`, `address` = the
    support mailbox, `config = {}`, and a per-connection webhook secret
    sealed with AES-256-GCM in `secret`. `client_state` is unused; Graph
    delta/subscription columns stay null.
  - `channel_messages` holds the idempotency + threading ledger
    (`UNIQUE(connection_id, external_id)`); dedupe also works within the
    shared tenant-scoped ingest query.
- **Feature flag `emailInbound`** (`FEATURE_EMAIL_INBOUND`, per-tenant
  `settings.features.emailInbound`): default off; enabled for new signups
  and the demo seed. When off, inbound webhooks are refused with 403,
  create/rotate/test-email are refused, while existing connections stay
  listed/readable and can still be disabled.
- **Provider-agnostic normaliser** (`src/lib/channels/email-inbound.ts`):
  - accepts the generic JSON shape `{ from, subject, text|html, messageId,
    inReplyTo, references, date, headers, emailId }`, Postmark inbound
    (`From`/`FromFull`/`TextBody`/`HtmlBody`/`Headers`/`MessageID`), Mailgun
    routes (`body-plain`/`body-html`/`message-headers`), and Resend-style
    `email.received` events (`{ type, data: { from, subject, text, html,
    headers, message_id, email_id } }`),
  - parses `"Name <addr>"`, bare addresses and `{ address, name }` objects,
    lowercases addresses, and normalises headers from objects, `[name, value]`
    pairs or `{ Name, Value }[]`,
  - produces the GraphMessage shape and hands it to the shared
    `ingestMessages` pipeline, so HTML-to-text, own-address/auto-reply/draft
    skip rules, customer find-or-create, ticket creation and customer replies
    are identical to Graph ingestion.
- **Idempotency keys**: provider email/message id when present, else the RFC
  `Message-ID` (`msgid:<id>`), else a SHA-256 of
  `(connectionId, sender, subject, body, receivedAt)` so webhook retries of
  a keyless payload dedupe to one ticket.
- **Threading**: `In-Reply-To` first, then `References` newest-to-oldest
  (`threadCandidateIds`), matched against stored `channel_messages`
  `internet_message_id`. A reply to a DeskNaija outbound message (which is
  not stored on this connection) still threads when the client keeps the
  original Message-ID in `References`. Graph `conversationId` remains a
  fallback for Graph mail; inbound email has no conversation id.
- **Secret handling**: create generates `inb_<base64url(24 random bytes)>`
  when no secret is supplied (or accepts a caller-provided secret of 8-1000
  chars). The plaintext is returned **once** by create/rotate and never by
  list/get/audit. Verification is constant-time (`safeEqual`) against the
  decrypted secret, read from `x-inbound-secret` (also `x-inbound-key`) or
  `?secret=`, header preferred. Missing/cleared secret fails closed (500);
  disabled channels return 410; flag off returns 403.
- **Admin actions** (`src/lib/services/channels.ts`):
  - `sendTestInboundEmail` builds a sample customer email (unique external
    id + Message-ID, `test.customer@desknaija.test`) and runs it through the
    real normalise -> ingest path, creating a customer, ticket, message and
    audit entry (`channel.test_email`). Returns the ticket ref for the UI.
  - `rotateInboundChannelSecret` replaces the secret and returns the new
    plaintext once, audited as `channel.secret_rotated` without material.
  - Inbound channels are push-only: `POST .../sync` returns 400 (use Send
    test email) and Graph subscription routes return 400 for non-Graph
    types. Disabling is a soft `status = disabled`; history is preserved.
- **Webhook route**: `POST /api/inbound/email/[connectionId]`
  - unauthenticated/bad secret -> 401; unknown/malformed id -> 404;
    payload > 1 MiB -> 413; valid secret + malformed JSON or missing sender
    -> 400; disabled -> 410; flag off -> 403.
  - Success returns `200 { ok: true, outcome, reason, summary, externalId,
    internetMessageId, ticket }` where `outcome` is `created` / `reply` /
    `duplicate` / `skipped` / `failed`; provider retries are safe.
  - Authentication happens before payload validation so unauthenticated
    probes always get 401.
- **Admin API**:
  - `POST /api/manage/channels` with `{ type: "email_inbound", name,
    address, secret? }` -> 201 `{ row }` where `row.webhookSecret` is
    present once and `row.webhookUrl` is always derived.
  - `POST /api/manage/channels/[id]/test-email` -> `{ ok, result }`.
  - `POST /api/manage/channels/[id]/rotate-secret` -> `{ row }` with the
    new `webhookSecret` once.
  - `GET/PATCH/DELETE /api/manage/channels[/id]` work as before
    (`PATCH { status }` soft enable/disable; `PATCH { name/address/secret }`
    supported).
  - `webhookUrl` is built from `INBOUND_EMAIL_URL` when set (treated as the
    full base, with `/<id>` appended), else
    `NEXTAUTH_URL + /api/inbound/email/<id>`.
- **Legacy endpoint kept for compatibility**: `POST /api/inbound/email`
  (global `INBOUND_EMAIL_SECRET`, no connection/threading/ledger) is
  unchanged and still refuses all calls when its env var is unset. New
  integrations should use the per-connection webhook above; the legacy route
  can be retired once no external forwarder targets it.
- **UI** (`src/components/channels-manager.tsx` + settings page): channel
  type "Inbound email (forwarding webhook)", optional secret field (generated
  if blank), one-time reveal panel for URL + secret after create/rotate,
  per-channel webhook URL, Send test email button with a link to the created
  ticket, Rotate secret button, Enable/Disable. The Channels tab loads when
  either `emailGraph` or `emailInbound` is on. Card/list metadata shows
  stored-credential state and last activity; Graph-only Sync/Subscribe
  controls are hidden for inbound channels.

### Configuration

```dotenv
APP_ENCRYPTION_KEY="<openssl rand -base64 32>"   # required to store secrets
NEXTAUTH_URL="https://desk.example.ng"           # base for the shown webhook URL
# INBOUND_EMAIL_URL="https://hooks.example.ng/api/inbound/email-inbound"
# FEATURE_EMAIL_INBOUND="1"                       # env force-enable
# INBOUND_EMAIL_SECRET="..."                      # legacy global endpoint only
```

Example forwarder call:

```bash
curl -X POST "https://desk.example.ng/api/inbound/email/<connectionId>" \
  -H "content-type: application/json" \
  -H "x-inbound-secret: inb_..." \
  -d '{"from":"Ada <ada@customer.ng>","subject":"Refund please","text":"I was charged twice","messageId":"<m1@customer.ng>","emailId":"evt-1"}'
```

### Tests

- `tests/email-inbound.test.ts` (20 unit): address/header parsing; generic,
  Postmark, Mailgun and Resend `email.received` normalisation; HTML fallback;
  deterministic hash id; invalid/missing sender; secret extraction from
  header/query and constant-time comparison; threading by `In-Reply-To` and
  `References` fallback, duplicate retries, and own-address/auto-reply skips
  through injected-deps `ingestMessages`.
- `tests/email-inbound-http.test.ts` (6 live-server scenarios, opt-in
  `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001`): one-time secret reveal
  and no leak in list/get/audit; validation, duplicate mailbox 409, push-only
  sync/subscription 400; webhook auth (401/404), malformed payload (400),
  Postmark-style inbound ticket creation, duplicate retry, `In-Reply-To` and
  `References` threading, HTML/plain handling, query-secret support; admin
  test-email + ticket link data and audit; secret rotation invalidating the
  old secret; skip rules; tenant isolation; flag rollback (403s, data still
  readable); soft disable/re-enable with history preserved.

### Migration & rollback

- No migration needed (reuses `channel_connections` / `channel_messages`
  from `0010_phase2_graph_email`).
- Feature rollback: `FEATURE_EMAIL_INBOUND=0` or
  `PATCH /api/settings { features: { emailInbound: false } }`; existing
  connections and tickets stay intact. Disable a channel individually with
  `DELETE /api/manage/channels/[id]` or `PATCH { status: "disabled" }`.
- Secret rotation: old webhook secret stops working immediately; update the
  forwarder/provider after rotating. Clearing `APP_ENCRYPTION_KEY` makes
  stored secrets undecryptable (fail closed) until it is restored.

### Not done yet (Phase 2i)

- No live E2E against a real email provider/forwarder (Postmark/Mailgun/
  Resend webhook delivery); provider payload shapes are covered by unit tests
  and simulated HTTP deliveries only.
- No provider-specific signature verification (for example Postmark's
  `X-Postmark-Signature` HMAC or Mailgun's signing); authentication is the
  per-connection shared secret header/query only. Do not expose the secret in
  URL query strings in production access logs  -  prefer `x-inbound-secret`.
- No attachment ingestion from inbound mail, no quoted-history/HTML
  sanitisation beyond the shared HTML-to-text helper, and no SPF/DKIM/DMARC
  validation (the forwarder is trusted once authenticated).
- No outbound reply delivery through the inbound connection: staff replies
  continue to use Graph when configured, else Resend/stub. A reply sent by
  Resend will not have its Message-ID recorded on this connection, so a
  customer reply threads via `References` (In-Reply-To alone to an unrecorded
  outbound Message-ID will not match).
- No per-connection rate limiting, replay timestamp window (the shared
  secret is the only gate; duplicate deliveries are idempotent), background
  queue (processing is synchronous inside the request), or webhook health
  metrics.
- The webhook URL uses `NEXTAUTH_URL`; in local dev on a non-default port set
  `INBOUND_EMAIL_URL` so the copied URL points at the running server.
- The legacy global `/api/inbound/email` endpoint is retained unchanged for
  compatibility and does not share the new audit/threading/idempotency
  guarantees.

---

## 2j - Workspace email settings (sender, support email, notification switches)

Per-workspace controls for outbound email so an admin can configure the sender
identity, customer support address and which lifecycle emails DeskNaija sends
without touching server environment variables or restarting.

### What changed

- **No new migration**: settings are stored in the existing
  `tenants.settings` JSONB under `email`, alongside `portal`, `sla`, `widget`
  and `features`. Existing tenants need no backfill; defaults are applied on
  read.
- **Settings model** (`src/lib/settings.ts`): `EmailSettings` (`fromName`,
  `fromEmail`, `notifications`), `EmailNotificationSettings` (`enabled`,
  `replies`, `acknowledgements`, `csat`, `agentNotifications`) and
  `DEFAULT_EMAIL_NOTIFICATIONS` (`enabled/replies/acknowledgements/csat` true,
  `agentNotifications` false - preserving pre-2j behaviour). `getSettings()`
  trims/normalises the sender fields (lower-cased email), merges partial
  notification switches with defaults and tolerates missing/malformed blocks.
- **Sender resolution** (`src/lib/services/email.ts`, pure helpers):
  - `resolveEmailSender(settings, env)` picks the From header: workspace
    `fromName`/`fromEmail` override `EMAIL_FROM`
    (fallback `DeskNaija Support <support@desknaija.demo>`). A workspace that
    sets only a sender name keeps the server address; only an email sends as a
    bare address. Malformed workspace addresses fall back to the server.
  - `parseFromHeader`, `escapeDisplayName` and `formatFromAddress` parse
    `"Name <addr>"` / bare addresses and strip CR/LF and quotes/backslashes
    from display names to prevent header injection.
  - **Support email**: `portal.supportEmail` is unchanged as the canonical
    support address and stays what the customer portal displays; it is now
    edited in the Email tab and used as the `Reply-To` for outgoing customer
    email (when it is a valid address) unless a caller passes an explicit
    `replyTo`. Microsoft Graph delivery still sends from its connected mailbox
    (From is fixed by the mailbox); Resend/stub delivery uses the resolved
    sender.
- **Notification switches** (`isEmailNotificationEnabled`):
  - `invite`, `password_reset` and `test` are transactional and **always**
    send, even when notifications are off.
  - Customer notifications obey the master switch (`enabled`) plus their own
    toggle: `reply` -> `replies`, `acknowledgement` -> `acknowledgements`,
    `csat` -> `csat`. Generic `notification` obeys the master switch only.
  - Suppressed notifications are still recorded in `email_log` with
    `status = "skipped"`, `provider = "disabled"` and an explanatory error so
    the outbox shows what was not sent.
  - New `agent_notification` kind (off by default): when `agentNotifications`
    is on, `notifyUsers` in `src/lib/services/events.ts` also emails the
    notified active agents/admins a copy of the in-app notification (with an
    absolute link to DeskNaija). Best-effort; mail failures never break the
    action that created the notification.
- **API**:
  - `GET /api/settings` (`settings.view`, tenant scoped) returns workspace
    name/slug/plan and normalised `settings` (`businessHours`, `holidays`,
    `portal`, `sla`, `widget`, `email`, `features`).
  - `PATCH /api/settings` (`settings.manage`, tenant scoped) now accepts
    `email: { fromName?, fromEmail?, notifications? }` with strict validation:
    trimmed 120-char name, trimmed lower-cased valid email or empty string to
    clear, boolean switches; partial notification updates merge with saved
    values and blank sender fields remove the override. Each change is audited
    as `settings.email.updated` (with the resolved email block; portal/support
    address changes stay in `details.portalChanged`).
  - `POST /api/settings/test-email` (`settings.manage`, tenant scoped) sends a
    test email to the signed-in admin's address through the active provider
    (Graph -> Resend -> stub), logged in the outbox as kind `test` even when
    notifications are off, and audited as `settings.email_tested` without any
    secret material. Returns `{ ok, to, status, provider, error }`.
- **UI** (`src/components/settings-manager.tsx` + settings page): the old
  "Email outbox" tab is now **Email**, with an Email settings card (sender
  name/email, support email, notification master + per-event switches, Save
  and Send test email) above the outbox. A delivery-mode banner reflects the
  resolved provider (Graph connected / Resend configured / stub). The
  duplicate support-email input was removed from the Workspace tab. The
  outbox labels `skipped`, `agent_notification` and `test` entries and shows
  the active sender default from `EMAIL_FROM`.
- **Compatibility**: no database change and no feature flag; existing
  `portal.supportEmail` values keep working in the portal and start acting as
  Reply-To; defaults match previous send behaviour.

### Configuration

No new environment variables. Existing variables still set server defaults:

```dotenv
EMAIL_FROM="DeskNaija Support <support@desknaija.demo>"  # fallback sender
RESEND_API_KEY="re_..."                                 # real value to deliver via Resend
```

Workspace overrides live in Settings -> Email (or
`PATCH /api/settings { email: { fromName, fromEmail, notifications } }` and
`portal.supportEmail`). With no Graph, SMTP or real Resend key, test and
notification emails are captured in the outbox as `stub`.

### Generic SMTP delivery (including ZeptoMail)

Outbound provider precedence is **Graph mailbox -> workspace SMTP connection
-> env SMTP -> Resend -> stub**. Workspaces connect SMTP themselves in
**Settings -> Channels -> Connect channel -> Generic SMTP (ZeptoMail, Brevo,
Mailgun, ...)**; the password/token is encrypted with AES-256-GCM and never
returned by the API or written to audit logs. The connection stores the sender
address, SMTP host, port, TLS mode and username; it can be edited, disabled and
tested from the channel card. Deployments can still set server-wide defaults
through env (used when a workspace has no active SMTP channel):

```dotenv
SMTP_HOST="smtp.zeptomail.com"   # any provider: ZeptoMail, Brevo, Mailgun, Postmark, SES, relay
SMTP_PORT="587"                  # default 587; port 465 defaults to implicit TLS
SMTP_USER="emailapikey"          # ZeptoMail uses literal "emailapikey"
SMTP_PASS="<ZeptoMail send-mail token>"
SMTP_SECURE="false"              # true = implicit TLS; default true only for port 465
SMTP_ALLOW_INSECURE="false"      # local non-TLS test relays only
SMTP_TIMEOUT_MS="15000"
```

- The dependency-free client (`src/lib/email-smtp.ts`) implements EHLO,
  STARTTLS upgrade, AUTH PLAIN/LOGIN, MAIL FROM, RCPT TO, DATA with dot
  stuffing and QUIT. STARTTLS is required by default when not using implicit
  TLS, and TLS certificates are always verified.
- Messages are multipart/alternative (plain text + HTML) built with CRLF,
  sanitized single-line headers, RFC 2047 subject encoding when needed,
  Reply-To from `portal.supportEmail`, and a generated Message-ID.
- Settings -> Email shows SMTP as the active delivery mode without exposing
  the host or credentials; the test-email action uses it and records the
  outbox entry with `provider = "smtp"`. A misconfigured SMTP setup reports a
  failed outbox entry instead of silently falling back to stub.
- Each SMTP channel has **Send test email** (`POST
  /api/manage/channels/:id/test-email`), which sends a real message through
  that connection's stored credentials, records the outbox row with
  `provider = "smtp"`, updates the channel's last status and audits
  `channel.test_email` without the password. Channel sync is rejected for
  SMTP (outbound only). Feature flag: `emailGraph` (email channels module).
- Tests: `tests/email-smtp.test.ts` (config resolution for env and stored
  connections, MIME/dot-stuff helpers, and a real local mock SMTP server
  covering AUTH PLAIN/LOGIN, envelope commands, DATA and failure handling)
  plus `tests/smtp-channel-http.test.ts` (live-server channel CRUD/RBAC,
  encrypted credentials, rotation, edit, tenant isolation and real test-email
  delivery to an in-process mock SMTP server; run the server under test with
  `SMTP_ALLOW_INSECURE=true` for that local plaintext relay only).

### Tests

- `tests/email-settings.test.ts` (21 unit, no DB/network): From header parsing
  and formatting, CR/LF + quote escaping, sender precedence over `EMAIL_FROM`,
  name-only / email-only / malformed overrides, Reply-To resolution, all
  transaction/notification gating combinations, and `getSettings()`
  normalisation/defaults.
- `tests/email-settings-http.test.ts` (7 live-server scenarios, opt-in
  `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001`): RBAC (agent and auditor
  denied PATCH/test; auditor can GET; tenant scope), defaults and cross-tenant
  isolation, validation failures (bad email, overlong name, non-boolean
  switch, invalid support email), persistence + normalisation + audit
  (`settings.email.updated`), partial merge and clearing of sender/support
  fields, built-in test email sent and audited even with notifications off,
  and transactional invite email still working when notifications are off.

### Migration & rollback

- No migration; the new block is additive JSONB. Removing the `email` key or
  ignoring it returns every tenant to the 2j defaults (notifications on for
  replies/acknowledgements/CSAT, agent email off, server `EMAIL_FROM`).
- Toggling switches or blanking the sender from Settings -> Email reverts
  behaviour immediately; no restart needed.

### Not done yet (Phase 2j)

- Live delivery with a real Resend key or Microsoft 365 mailbox was not
  exercised in tests (placeholder Resend key / stub provider only); sender
  header formatting and switches are covered by unit and live-server tests.
- Sender identity is workspace-wide, not per-channel or per-email type; Graph
  delivery keeps the connected mailbox as From and ignores `fromName` /
  `fromEmail` (the support email still applies as Reply-To).
- Notification emails are plain text rendered to simple HTML by the shared
  template; no custom per-event templates, branding editor or localization.
- Agent notification emails go to every notified active user (including the
  actor when they are in the recipient list); no per-user email preference or
  digest/quiet-hours control yet.
- No bounce/complaint handling, unsubscribe management, DKIM/SPF helper or
  rate limit on `POST /api/settings/test-email` (it only mails the signed-in
  admin).
- `GET /api/settings` exposes the normalised settings to any tenant user with
  `settings.view` (auditors included); it does not return channel secrets or
  provider credentials.

---

## 2k - Customer support portal (branded, multi-tenant ticketing)

A complete public support portal where a customer can submit a ticket, browse
the workspace's services and knowledge base, track a request with their ticket
number + email, reply, share files and rate the support - all without a staff
account. Every page and API is resolved to exactly one workspace.

### What changed

- **No new migration**. Branding lives in `tenants.settings.portal` JSONB
  (`brandName`, `tagline`, `logoUrl`, `accentColor`, `welcome`,
  `supportEmail`) next to the existing portal welcome/support address. Portal
  attachments reuse the Phase 1c `attachments` table; customer uploads keep
  `uploader_id = null` because the token-gated ticket is the credential.
  Existing tenants need no backfill and all new keys are optional.
- **Tenant resolution** (`src/lib/portal.ts`), in precedence order:
  1. explicit `x-desknija-tenant` / `x-desknaija-tenant` header, request body
     `tenant` or page `?tenant=` (slug or UUID);
  2. `desknaija_portal_tenant` cookie;
  3. `tenants.domain` or `<slug>.<host>` subdomain (never localhost/IP);
  4. `desknaija-demo`, then the first workspace.
  An explicit reference that does not resolve returns `null`: pages call
  `notFound()` and APIs return 404, so a typo or probe never falls back to
  another workspace.
- **Branding helpers** (`src/lib/portal-shared.ts`, pure/unit tested):
  accent normalisation (`#rrggbb`), safe logo URL validation (http(s) or a
  same-origin `/path`, never `javascript:`/`data:`/`//host`), HSL theme tokens
  that re-map the design-system primary/ring/foreground colours for the portal
  subtree, tenant-aware link building (`portalHref`), customer attachment
  visibility and file-size formatting.
- **Pages** (all `force-dynamic`, branded by `PortalShell`):
  - `/portal` - hero, ticket intake, track form, recent requests, service
    preview, KB search/categories and featured articles.
  - `/portal/kb` - searchable article index with category filter/sidebar.
  - `/portal/kb/[slug]` - published article, view counter, related articles,
    support CTA.
  - `/portal/services` - active service catalogue and "how it works" steps.
  - `/portal/tickets/[id]?token=` - private ticket summary (status, priority,
    type, service, custom fields, CSAT), conversation timeline (public messages
    + customer-visible events), shared files, reply form with attachments.
  - `/portal/survey/[token]` - branded CSAT page; mismatched `?tenant=`
    returns 404.
  - Recent tickets are remembered in `localStorage` per workspace
    (`desknaija.portal.recent.<slug>`, max 6) and shown on the home page.
- **Public APIs**:
  - `POST /api/portal/tickets` - JSON or `multipart/form-data` intake. Resolves
    the tenant, rate limits per client, validates the service against the
    workspace and routes the ticket to the service's department. When
    `customFields` is enabled it validates the catalogue type + custom fields
    (including required fields); otherwise only the four built-in types are
    accepted and custom-field keys are refused. Files are validated before the
    ticket is created, then stored through the shared AV pipeline.
  - `POST /api/portal/track` - tenant-scoped lookup by ticket number + the
    customer email on the ticket; returns the private token.
  - `POST /api/portal/tickets/[id]/reply` - JSON or multipart reply; reopens a
    resolved/closed ticket, notifies the assignee/followers, audits
    `ticket.customer_reply` or `ticket.reopened` with a null actor and stores
    reply attachments on the new public message.
  - `GET|POST /api/portal/tickets/[id]/attachments` - token-gated list/upload
    (max 5 files per request, flag-gated).
  - `GET|DELETE /api/portal/tickets/[id]/attachments/[attachmentId]` -
    token-gated download of customer-visible, clean files; customers may
    soft-delete only their own uploads (audited `attachment.deleted`).
  - `POST /api/portal/survey` - CSAT rating/comment; the update is atomic and
    once-only (409 on a second submission), audited `ticket.csat_received`, and
    notifies the assignee. A supplied workspace reference must own the survey.
  - All public POSTs use an in-memory fixed-window limiter
    (`src/lib/rate-limit.ts`) keyed by client address + scope.
- **Customer-visible attachments**: a file is shown when it is attached to a
  non-internal message in the public thread, or when it has no message and was
  uploaded by the customer (`uploader_id = null`). Staff-only ticket uploads
  and internal-note files stay hidden and 404 on download.
- **Admin UI + settings** (`src/components/settings-manager.tsx`,
  `src/app/dashboard/settings/page.tsx`, `PATCH /api/settings`): the Workspace
  tab now edits brand name, tagline, logo URL, accent colour (picker + hex),
  welcome copy and shows a live branded preview plus an "Open customer portal"
  link. `PATCH` validates/trims every field, lower-cases hex colours, merges
  partial updates with saved values, audits portal-only changes as
  `settings.portal.updated`, and returns the normalised portal block. The
  support email remains on the Email tab (canonical portal address + Reply-To).

### Configuration

```dotenv
ATTACHMENT_MAX_MB=10                 # per-file portal upload limit
ATTACHMENT_DIR=./uploads             # shared attachment storage
PORTAL_RATE_LIMIT_TICKETS=60         # POST /api/portal/tickets per minute/IP
PORTAL_RATE_LIMIT_TRACK=120          # POST /api/portal/track
PORTAL_RATE_LIMIT_REPLY=120          # POST /api/portal/tickets/:id/reply
PORTAL_RATE_LIMIT_SURVEY=120         # POST /api/portal/survey
PORTAL_RATE_LIMIT_ATTACHMENTS=90     # POST /api/portal/tickets/:id/attachments
```

No feature flag is required for the portal itself (it is the public entry
point). Custom fields/types obey the existing `customFields` flag and uploads
obey the existing `attachments` flag; with either off the portal falls back to
the built-in ticket types and hides the attachment UI/APIs.

### Tests

- `tests/portal.test.ts` (11 unit tests, no DB/network): accent/logo/link
  helpers, HSL theme tokens, branding defaults, attachment visibility, file
  sizes/UUIDs, fixed-window limiter + proxy address parsing, and portal
  settings normalisation.
- `tests/portal-http.test.ts` (10 live-server scenarios, opt-in
  `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001`): branded home/pages and
  unknown-tenant 404, KB/services isolation, portal intake with service
  routing/type/custom fields, tracking + replies + token-only ticket access,
  customer attachment upload/list/download/delete, multipart intake + reply
  attachments, staff-only file hiding, once-only CSAT + cross-tenant survey
  rejection, branding validation/RBAC, and custom-field/attachment flag
  gating.

### Migration & rollback

- No migration. Removing the `portal` keys returns the workspace to the
  default branding (workspace name, teal accent, default welcome); the support
  email falls back to the email settings/`EMAIL_FROM` behaviour.
- Turning off `customFields` hides catalogue types/fields from the portal and
  rejects custom-field intake; turning off `attachments` hides upload UI and
  returns 404 from portal attachment APIs. Existing ticket history is kept.

### Not done yet (Phase 2k)

- Customers authenticate with the private ticket token only: there are no
  customer accounts/passwords, email verification, portal SSO or a list of all
  past tickets across browsers (recent tickets are per-browser localStorage).
- No CAPTCHA, honeypot, spam scoring or email-domain reputation checks on
  public intake; protection is validation + in-memory per-IP rate limits
  (single process, not shared across instances/restarts).
- No live updates/polling or websocket refresh on the ticket page; customers
  refresh to see new replies.
- The portal is text-first: no rich-text editor, article feedback voting,
  search relevance tuning/analytics, localization or RTL support.
- Custom domains rely on the existing `tenants.domain` lookup; DNS
  verification and automatic TLS issuance are not automated here.
- No portal analytics dashboard (visits, search terms, deflection), no
  customer satisfaction trend reporting specific to portal intake, and no
  export of portal conversations beyond the staff ticket/audit views.
- No attachment upload progress/resume, previews, or per-file descriptions;
  scans are synchronous and reuse the Phase 1c stub/real scanner.
- No email to the customer confirming a portal reply/CSAT submission beyond
  the existing notification/CSAT email paths; no unsubscribe/preference centre.

### UI refresh (post-2k)

The portal received a visual upgrade on top of the functional 2k module. No
behaviour, routes, payloads or tests changed  -  only presentation:

- **Accent-aware brand gradients.** `.gradient-brand` / `.text-gradient` and
  the `brand` button variant now derive from the `--primary*` tokens instead
  of hard-coded teal stops, so hero surfaces, brand buttons and the brand mark
  follow the workspace accent. Outside a themed subtree the teal tokens keep
  the previous dashboard look. `portalAccentStyle` gained `--primary-deep`
  (a guaranteed-dark, slightly more saturated ramp so white hero text stays
  readable even for pale accents) and `--brand-ink` (dark ink on pale accents).
- **Portal shell.** Brand hairline, glassy sticky header with pill navigation
  and a support-email chip, and a three-column footer (brand, explore,
  support) on a soft gradient canvas.
- **Pages.** Gradient hero bands with grid texture, glow blobs and CTAs on the
  home/KB/services pages; gradient icon tiles, hover lift and numbered cards;
  refined article typography and sidebar; connected "how it works" steps.
- **Ticket page.** Gradient summary strip, status pills with dots, chip-style
  metadata, gradient support avatars with role chips, iconed timeline events
  and a composer-style reply card.
- **Forms & CSAT.** Larger rounded inputs, drag-and-drop attachment dropzones
  with file-size chips, iconed alerts, and bigger glowing stars with a
  celebratory success state.

Verified with `npx tsc --noEmit`, `npm run build`, `npx vitest run`
(267 passed) and the live `tests/portal-http.test.ts` matrix (10/10) - the
refresh is presentational only and the existing portal assertions still hold.

---

## 2h - Import / export

### What changed

- **Migration `0015_phase2_import_export`** (additive, reversible):
  - `data_transfer_jobs` - one row per import/export run: tenant, kind
    (`import` / `export`), entity (`customers` / `tickets` / `kb_articles`),
    format, filename, status (`completed` / `partial` / `failed`), row counts
    (total, created, updated, skipped), validation errors (`jsonb`), applied
    filters (`jsonb`), creator and timestamp.
  - RBAC backfill: permission catalogue rows `data.export` and `data.import`;
    `data.import` granted to the `tenant_admin` system role, `data.export`
    granted to `tenant_admin`, `department_manager` and `auditor`.
- **Pure definitions and validation** (`src/lib/data-transfer.ts`):
  - Entity definitions with ordered export columns, import header aliases,
    descriptions and the extra view/manage permission required per entity.
  - CSV row parsing for customers (upsert by email), tickets (create) and KB
    articles (upsert by slug); row-level errors carry 1-based spreadsheet row
    numbers, and structural errors (empty file, missing required headers, too
    many rows) stop the import before any writes.
  - Limits: 2 MB upload, 5,000 rows per import/export, max 20 tags per ticket,
    field length checks matching the database/service rules.
  - CSV/JSON export serialisation with spreadsheet formula-injection
    sanitising (`=`, `@`, tabs and non-numeric `+`/`-` prefixes are quoted)
    while leaving phone numbers intact.
- **Service** (`src/lib/services/data-transfer.ts`):
  - Exports are tenant-scoped and scope-aware: customers follow the caller's
    `customer.view` scope (or only customers with visible tickets), tickets
    use `listTickets(..., actor)` with `visibleTicketSql`, KB articles are
    tenant-wide. Ticket exports include the first customer message as
    `description`, tags and assignee/department/group context. Customer
    exports include total/open ticket counts. Filters: ticket status,
    priority, type, channel, department, assignee, search, sort; KB published
    state; free-text search for customers/KB.
  - Imports apply through the same staff services as the dashboard
    (`createStaffTicket` / `updateStaffTicket`) so SLA, automations,
    notifications, audit and timeline events behave identically. Ticket
    imports find-or-create the customer by email (or create from name/phone),
    resolve assignee by active tenant user email and department by id/name/
    slug; resolved/closed tickets require `ticket.close`. KB imports update by
    slug and generate unique slugs when missing.
  - Every export/import records a `data_transfer_jobs` row and an audit entry
    (`data.exported` / `data.imported`) with counts and filters.
- **API routes** (all gated by `guardPermission` and the feature flag):
  - `GET /api/manage/data` - entity counts + recent transfer history (requires
    `data.export` or `data.import`).
  - `GET /api/manage/data/export?entity=&format=csv|json&...` - downloads the
    file with `Content-Disposition`, `Content-Type` and `X-Export-Rows`.
  - `GET /api/manage/data/template?entity=` - header-only CSV template.
  - `POST /api/manage/data/import` - `multipart/form-data` (`entity` + `file`)
    or raw `text/csv` with `?entity=`; returns counts, errors and job record
    (422 when every row failed).
- **Feature flag `importExport`** (`FEATURE_IMPORT_EXPORT`, per-tenant
  `settings.features.importExport`): default off; enabled for new signups and
  the demo seed. When off, all routes return 404 and the dashboard page shows
  the enable-in-settings notice; existing transfer history is retained.
- **UI** (`/dashboard/data`, sidebar **Import / Export**): entity cards with
  live row counts, CSV/JSON export buttons, CSV upload + template download,
  import result summary with row-level error table, and transfer history.
  The existing customer import at `POST /api/customers/import` is unchanged.

### Tests

- `tests/data-transfer.test.ts` (15 unit tests, no DB/network): templates and
  alias mapping, tag splitting, filename generation, customer/ticket/KB row
  validation and defaults, structural errors, spreadsheet injection
  sanitising, CSV/JSON serialisation and the feature-flag precedence.
- `tests/data-transfer-http.test.ts` (6 live-server scenarios, opt-in
  `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001`): template downloads,
  customer import upsert + row errors + history, ticket/KB imports, CSV/JSON
  exports with tenant isolation, permission/validation failures (agent 403),
  and the `importExport` kill switch.

### Migration & rollback

- Apply with `npm run migrate -- up` (writes a pre-up snapshot to `backups/`).
- Revert with `npm run migrate -- down 1` (`0015_phase2_import_export.down.sql`
  drops `data_transfer_jobs` and removes the two permissions and their role
  grants). Imported rows remain in their entity tables and can be removed via
  the normal soft/no-hard-delete flows if desired.
- Turning the `importExport` flag off is an instant rollback that hides the UI
  and returns 404 from the routes without touching data.

### Not done yet

- No scheduled/recurring exports, cloud-storage delivery or email delivery of
  export files; downloads are synchronous request responses.
- No JSON import, XLSX parsing, column mapping UI, dry-run preview or
  background job queue for very large files (hard cap 5,000 rows / 2 MB).
- Ticket imports always create new tickets; they do not update existing
  tickets by number/id, and attachments/conversation history are not imported.
- Customer export does not include custom metadata keys beyond the profile
  fields; ticket export does not include custom fields, followers, SLA
  timestamps or full message history.

---

## 2f - SCIM 2.0 user/group provisioning

### What changed

- **Migration `0016_phase2_scim`** (additive, reversible):
  - `scim_tokens` - per-tenant bearer credentials for the SCIM API: name,
    description, `token_id` (public lookup id), `prefix` (display-safe
    `dns_<tokenId>`), `secret_hash` (SHA-256 of `tokenId.secret`), status,
    optional `expires_at`, `last_used_at`, `revoked_at`, creator. The secret
    itself is never stored.
  - `users.scim_external_id` and `teams.scim_external_id` (+ composite tenant
    indexes) - the provider-assigned `externalId` for SCIM-managed members and
    groups so filters/updates round-trip.
  - RBAC backfill: permission catalogue rows `scim.view` and `scim.manage`
    (category `identity`); `scim.manage` granted to `tenant_admin`, `scim.view`
    granted to `tenant_admin` and `auditor`.
- **Token format and verification** (`src/lib/scim/token.ts`):
  `dns_<16 hex tokenId>_<43 char base64url secret>` with a 256-bit CSPRNG
  secret. Only the SHA-256 hash is persisted, comparison is constant time, and
  the full token is returned exactly once by the create response.
- **Pure protocol layer**:
  - `src/lib/scim/protocol.ts` - SCIM content type, schema URNs, error/list
    envelopes, `startIndex`/`count` pagination (page size capped at 200),
    allow-list `sortBy`/`sortOrder` parsing and the `meta` builder.
  - `src/lib/scim/filter.ts` - RFC 7644 filter subset: `eq/ne/co/sw/ew/gt/ge/lt/
    le/pr`, `and/or/not`, parentheses, schema-qualified and value-path
    attribute names, case-insensitive comparison; unknown attributes are
    rejected at compile time (no injection into SQL).
  - `src/lib/scim/patch.ts` - PatchOp validation/normalisation and application
    to user state (`active`, `userName`/`emails`, `displayName`/`name.*`,
    `title`, `externalId`) and group state (`displayName`, `externalId`,
    `members` add/replace/remove including `members[value eq "..."]`);
    path-less object operations are expanded per attribute.
- **Token management** (`src/lib/services/scim-tokens.ts` +
  `GET/POST /api/manage/scim-tokens`, `GET/PATCH/DELETE /api/manage/
  scim-tokens/{id}`): gated by `scim.view`/`scim.manage` with tenant scope;
  revocation is soft (`status = revoked`, row and audit trail retained);
  audit actions `scim_token.created/updated/revoked`; the full token appears
  only in the create response.
- **SCIM 2.0 API** (`/api/scim/v2`, pipeline in `src/lib/scim/http.ts`):
  - Enforced order: bearer auth -> tenant `scim` flag -> 512 KiB body cap ->
    RFC 7644 error envelope. Responses are `application/scim+json` with
    `X-Request-Id`, `Cache-Control: no-store` and one structured `scim_request`
    log line; `last_used_at` is touched at most every 15 seconds.
  - Discovery: `GET /ServiceProviderConfig`, `/Schemas`, `/ResourceTypes`.
  - Users: `GET/POST /Users` and `GET/PUT/PATCH/DELETE /Users/{id}` with
    filter/sort/pagination. `userName` (case-insensitive email) and
    `externalId` uniqueness -> 409 `uniqueness`. DELETE is a soft deactivation
    (204, idempotent); the last-active-tenant-admin guard is inherited from
    `deactivateUser`.
  - Groups: `GET/POST /Groups` and `GET/PUT/PATCH/DELETE /Groups/{id}`. SCIM
    groups map to `teams` in the default department; member reconciliation goes
    through `setGroupMembers` (inactive users are excluded from the listing);
    DELETE is a soft deactivation hidden from SCIM listings.
  - Provisioned users get the legacy `agent` role, default-department
    membership and an `own`-scope agent role assignment (least privilege);
    re-assignment is done in the dashboard.
  - Every SCIM mutation is audited (`scim.user.*`, `scim.group.*`) with the
    SCIM token as the actor (`SCIM: <token name>`), so audit stays attributable
    without impersonating a person.
- **Feature flag `scim`** (`FEATURE_SCIM`, per-tenant
  `settings.features.scim`): default off; enabled for new signups and the demo
  seed. When off, every `/api/scim/v2` call returns 403 and token creation is
  refused; existing tokens stay visible and revocable for incident response.
- **UI** (Settings -> **SCIM** tab): base URL + bearer usage, token list with
  prefix/status/last-used/expiry, one-time token reveal with copy, create form
  (name/description/expiry) and revoke with confirmation. Gated by
  `scim.view`/`scim.manage`. The existing customer import and public REST API
  are untouched.

### Tests

- `tests/scim.test.ts` (19 unit tests, no DB/network): token
  generation/parse/verify, filter parsing/evaluation/normalisation/rejection,
  user and group PATCH/PUT handling (including path-less ops, member filters
  and removals), pagination/sort bounds and the error/list envelopes.
- `tests/scim-http.test.ts` (6 live-server scenarios, opt-in
  `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001`): token-management RBAC and
  secret hiding, auth failures (missing/malformed/unknown/tampered/revoked/
  expired), discovery endpoints, user CRUD + filter/sort/pagination +
  uniqueness + tenant isolation + Entra-style PATCH/PUT/DELETE, group CRUD +
  member reconciliation + soft delete, and the `scim` kill switch.

### Migration & rollback

- Apply with `npm run migrate -- up` (writes a pre-up snapshot to `backups/`).
- Revert with `npm run migrate -- down 1` (`0016_phase2_scim.down.sql` drops
  `scim_tokens`, the two `scim_external_id` columns + indexes and removes the
  two permissions and their role grants). SCIM-provisioned users/groups remain
  as ordinary workspace members/groups.
- Turning the `scim` flag off is an instant rollback: all SCIM endpoints return
  403, token creation is refused, and existing tokens can still be revoked from
  Settings without touching data.

### Not done yet

- No bulk operations, ETag/`If-Match` concurrency or `changePassword` support
  (all advertised as unsupported in `ServiceProviderConfig`).
- No automatic role/department/group mapping from IdP claims beyond the
  least-privilege defaults; Entra app-role -> RBAC role mapping stays a
  deferred identity-workstream item.
- SCIM-provisioned users have no `passwordHash`, so they cannot sign in until
  an admin resets/invites them; deactivation is soft, so ticket history and
  assignments are preserved.
- Live round-trip against a real Entra ID / Okta tenant has not been tested;
  the suite exercises the protocol surface (discovery, filters, PATCH ops)
  those providers use.

---

## 2g - Workflow builder + approvals

### What changed

- **Migration `0017_phase2_workflows`** (additive, reversible):
  - `workflow_rules` - the multi-step successor to `automation_rules`: a trigger
    `event`, a nested `conditions` group (`jsonb`), an ordered `steps` list
    (`jsonb`), `active`/`position`/`run_count` and optional department/group
    scope.
  - `workflow_runs` - one ledger row per matching rule execution: workflow +
    ticket links, event, status (`completed`/`failed`/`skipped`), per-step
    results (`jsonb`) and error text.
  - `approval_requests` - ticket-linked approval requests (refunds,
    concessions, priority overrides): title, reason, `numeric` amount, status
    (`pending`/`approved`/`rejected`/`expired`/`cancelled`), requester,
    optional `expires_at`, decider + decision note.
  - RBAC backfill: permission catalogue rows `workflow.view`, `workflow.manage`,
    `approval.view`, `approval.request`, `approval.decide`; granted to the
    existing system roles (tenant_admin + department_manager get all five,
    group_supervisor + agent get request/view, auditor gets the view pair).
- **Pure rule definitions** (`src/lib/workflows/`):
  - `conditions.ts` - nested `{ match: all|any, rules: [...] }` condition
    groups with the legacy automation operators (`is`, `is_not`, `contains`,
    `not_contains`, `in`), case-insensitive comparison, multi-value `tag`
    semantics, depth/count limits and a human-readable summariser.
  - `steps.ts` - the step registry (14 step types) with per-step config
    validation, the 12-step cap and descriptions. `approvals.ts` holds the
    status vocabulary and the expiry rule.
- **Workflow service** (`src/lib/services/workflows.ts`):
  - Scoped CRUD (`canViewScoped`/`canManageScoped`, department/group scope),
    validated conditions + steps, audit (`workflow.created/updated/deleted`).
    Deleting a workflow keeps its run history (`workflow_id` set null).
  - `testWorkflow` dry run: evaluates a saved or inline definition against a
    sample ticket context and reports the planned/skipped step plan - no
    writes, no notifications, no ledger rows.
  - `runWorkflows` engine: called from the shared ticket services (create +
    update) and the SLA monitor (at-risk/breached). Applies steps to an
    in-memory ticket, persists field changes first, then executes deferred
    side effects (notifications, internal notes, customer email, approvals) so
    a mid-run failure cannot notify for an unsaved change. Each matching rule
    writes a `workflow_runs` ledger row and bumps `run_count`; a failing rule
    is recorded and the remaining rules still run. The engine never throws
    into the ticket operation and is a no-op when the flag is off.
- **Approvals service** (`src/lib/services/approvals.ts`): request (requires
  `approval.request` + ticket visibility), list/get/decide/cancel, lazy expiry
  on read, approver discovery via the `approval.decide` permission, audit
  (`approval.requested/approved/rejected/cancelled`), requester/approver
  notifications and ticket timeline events. The workflow `create_approval`
  step reuses `recordApprovalRequest`.
- **API routes**: `/api/manage/workflows` (GET/POST),
  `/api/manage/workflows/{id}` (GET/PATCH/DELETE),
  `/api/manage/workflows/test` (POST dry run),
  `/api/manage/workflows/runs` (GET ledger), `/api/approvals` (GET/POST),
  `/api/approvals/{id}` (GET/DELETE cancel),
  `/api/approvals/{id}/decide` (POST). All gated by `guardPermission`.
- **Feature flag `workflowBuilder`** (`FEATURE_WORKFLOW_BUILDER`, per-tenant
  `settings.features.workflowBuilder`): default off; enabled for new signups
  and the demo seed. When off, management routes return 403 and the engine is
  a no-op; existing rules/approvals stay readable in the ledger.
- **UI**: `/dashboard/workflows` (sidebar **Workflows**) with a condition-group
  editor, ordered step builder, department/group scope, a dry-run tester and a
  run-history panel; `/dashboard/approvals` (sidebar **Approvals**) with
  pending/decided tabs and approve/reject/cancel; a **Approvals** panel on the
  ticket detail page to raise and decide requests in context. Timeline events
  render dedicated workflow/approval icons.

### Tests

- `tests/workflows.test.ts` (15 unit tests, no DB/network): condition
  evaluation (all/any, nesting, operators, tag multi-value, email domain),
  condition validation + depth/count limits, condition descriptions, step
  validation for every type + limits, step descriptions and approval expiry.
- `tests/workflows-http.test.ts` (6 live-server scenarios, opt-in
  `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001`): workflow RBAC, definition
  validation, dry-run without writes, runtime execution on ticket
  create/update with the ledger + disable/delete behaviour, the full approval
  request/decide/cancel/expiry flow, tenant isolation and the `workflowBuilder`
  kill switch.

### Migration & rollback

- Apply with `npm run migrate -- up` (writes a pre-up snapshot to `backups/`).
- Revert with `npm run migrate -- down 1` (`0017_phase2_workflows.down.sql`
  drops `workflow_rules`, `workflow_runs`, `approval_requests` and removes the
  five permissions and their role grants). Tickets, their history and any
  approvals already actioned are untouched by the revert itself.
- Turning the `workflowBuilder` flag off is an instant rollback: management
  routes return 403 and the engine stops firing, without touching stored rules,
  run history or approval records.

### Not done yet

- No visual drag-and-drop canvas or branching/loops - workflows are a linear
  ordered step list with a single nested condition group.
- No scheduled/cron workflows, no per-rule rate limiting or run concurrency
  controls, and no workflow versioning/rollback.
- Approvals do not yet block a downstream action automatically (e.g. pausing a
  refund until approved); they are a tracked sign-off with notifications.
- No customer/portal-facing approval flow; approvals are staff-only.

---

## 2l - Social channels (Facebook Pages, Instagram Business, X)

Inbound social messaging turned into tickets, connected the way Zoho Social
connects channels: the deployment owns one provider app per platform, an admin
authorises it with OAuth, picks which Pages / Instagram Business accounts / X
profile to add, and everything else (tokens, webhook subscriptions, signature
verification) is handled server-side. No per-channel webhook URL or secret is
ever pasted into the product.

### What changed

- **OAuth connection flow** (`src/lib/channels/social-oauth.ts`,
  `src/lib/services/social-oauth.ts`):
  - `POST /api/manage/channels/social/oauth/start` - creates a single-use,
    hashed state row (`social_oauth_states`, migration `0024_social_oauth`)
    plus an encrypted PKCE verifier for X, and returns the provider
    authorization URL.
  - `GET /api/manage/channels/social/oauth/callback` - exchanges the code
    (Meta: short-lived -> long-lived user token -> `/me/accounts`; X: OAuth 2.0
    PKCE + `/2/users/me`), normalises every eligible account, and either
    auto-connects a single account or parks the encrypted grant for the
    in-app account picker.
  - `POST /api/manage/channels/social/oauth/complete` - turns the selected
    accounts into `channel_connections` rows with AES-256-GCM encrypted token
    grants, then subscribes the app webhook to each Page (Instagram follows
    its linked Page) and to the X Account Activity environment when configured.
  - Reconnect re-runs the same flow and updates the existing connection in
    place; a cron helper (`/api/cron/social`) refreshes expiring X tokens.
- **App-level webhooks** (`/api/inbound/social/meta`, `/api/inbound/social/x`):
  one endpoint per provider authenticates with the deployment app secret
  (Meta `x-hub-signature-256`, X `x-twitter-webhooks-signature` / CRC), then
  routes each entry to the tenant connection whose provider account id matches.
  The old per-connection `/api/inbound/social/[connectionId]` route is removed.
- **Payload engine** (`src/lib/channels/social.ts`, unchanged shape): Facebook
  Messenger DMs, Page post comments, Instagram DMs/comments and X DMs/mentions
  normalise into the shared `GraphMessage` pipeline, so idempotency,
  conversation threading, customer lookup and ticket creation match email and
  WhatsApp. Own/echo messages and removals are skipped.
- **Manual setup removed**: `POST /api/manage/channels` rejects social types,
  and social `PATCH` accepts only `name`/`status` - credentials are managed
  exclusively through OAuth reconnect. Secret rotation stays inbound-email only.
- **Admin test message**: `POST /api/manage/channels/[id]/test-message` injects
  a provider-shaped sample through the real ingest pipeline and links the
  resulting ticket.
- **UI** (`src/components/channels-manager.tsx`): Connect/Reconnect buttons per
  platform, a multi-account picker for pending handshakes, and status/error
  surfacing from the OAuth callback. Admins no longer see env var names:
  provider app setup lives in the owner console and unconfigured providers show
  a single "ask your platform owner" note.

### Configuration

Provider apps are configured once per deployment by a platform owner under
**Owner console → Provider apps** (`/owner/provider-apps`). Meta App ID/secret
(+ webhook verify token) and X OAuth 2.0 client id/secret are encrypted at rest
with `APP_ENCRYPTION_KEY` in `platform_provider_apps` (migration `0038`) and are
never returned by the API. Workspace admins only see Connect/Reconnect; when a
provider is not enabled they see a single "ask your platform owner" hint instead
of environment-variable names. The rows below remain an optional fallback for
existing deployments; a saved owner-console app always wins.

```bash
# Meta app (Facebook Login + pages_messaging + Instagram messaging perms)
META_APP_ID=""
META_APP_SECRET=""
META_VERIFY_TOKEN=""            # answers hub.challenge on /api/inbound/social/meta
# META_GRAPH_BASE_URL / META_GRAPH_VERSION optional

# X app (OAuth 2.0 PKCE; tweet.read users.read dm.read offline.access)
X_CLIENT_ID=""
X_CLIENT_SECRET=""
# X_CONSUMER_SECRET defaults to X_CLIENT_SECRET (webhook signature/CRC)
# X_WEBHOOK_ENV="prod"          # enables auto-subscription; optional
# X_API_BASE_URL optional

# FEATURE_SOCIAL_CHANNELS="1"   # env force-enable; per-tenant flag otherwise
```

`GET /api/manage/channels/social/oauth/status` returns the effective
per-platform Connect availability from the backend process (saved owner config
plus backend env), and the settings page refreshes it on mount so a split
frontend/backend deployment shows the same state.

### Tests

- `tests/social.test.ts` (pure): payload extraction/normalisation for all
  three platforms, skip rules, signature/CRC helpers, token-grant
  serialisation, and the shared ingest orchestration with injected deps.
- `tests/social-oauth.test.ts` (pure): config detection, authorization URLs,
  PKCE pairs, Meta/X code exchanges with paging and linked-Instagram handling,
  long-lived token fallback, token refresh and subscription field sets - all
  against an injected fetch.
- `tests/provider-apps.test.ts` (pure): owner-console provider app validation
  (numeric Meta App IDs, X client ids, trim/blank-secret-preserves behavior).
- `tests/social-http.test.ts` (live, opt-in `RBAC_E2E=1`): the full OAuth flow
  against an in-process mock Meta/X provider - start/callback/picker/complete,
  single-use state, auto single-account connect, app-secret webhook auth,
  threading, duplicates, unknown-account routing, CRC handshake, test message,
  disable behaviour, tenant isolation and secret-free audit. Start the server
  with the mock provider env inline for the test run (see the test header);
  never save mock `META_APP_ID` values in `.env.local`, or the Connect button
  will redirect the browser to Facebook with an invalid app ID.

### Migration & rollback

- Apply with `npm run migrate -- up` (`0038_provider_apps` adds
  `platform_provider_apps`; `0024_social_oauth` adds `social_oauth_states`;
  `0023_social_channels` added the ticket channel enum values). Revert with
  `npm run migrate -- down 1`.
- Turning the `socialChannels` flag off is an instant rollback: connect
  buttons disappear, management routes 403 and webhooks for social entries are
  ignored, without touching stored connections or tickets.

### Not done yet

- Outbound replies from the agent UI to Facebook/Instagram/X are not wired up
  yet (inbound only), matching the current WhatsApp/Teams posture.
- No live Meta/X app delivery test - the live suite runs against a mock
  provider; real-app verification (App Review, production webhooks) is pending.
- X token refresh is cron-driven only; there is no on-401 lazy refresh yet.

---

