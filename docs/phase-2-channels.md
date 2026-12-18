# Phase 2 — Channels, automation & Microsoft 365

This document tracks the Phase 2 uplift. Each sub-phase ships behind a
feature flag, with additive reversible migrations, tests, and rollback notes.

## Sub-phase tracker

| Sub-phase | Scope | State |
|---|---|---|
| 2a | Microsoft Graph email channel — encrypted credentials, inbound delta sync + threading, outbound delivery, webhook validation, subscriptions + cron | ✅ done |
| 2b | Signed outbound webhooks + delivery ledger | ✅ done |
| 2c | Public REST API (scoped API keys, idempotency, rate limits) | planned |
| 2d | WhatsApp Cloud API channel | planned |
| 2e | Microsoft Teams (bot / message extension) | planned |
| 2f | SCIM 2.0 user/group provisioning | planned |
| 2g | Workflow builder + approvals | planned |
| 2h | Import / export | planned |

---

## 2a — Microsoft Graph email channel

### What changed

- **Migration `0010_phase2_graph_email`** (additive):
  - `channel_connections` — per-tenant channel config (type, mailbox,
    non-secret config, AES-256-GCM encrypted secret, Graph delta cursor,
    subscription id/expiry, `clientState` for webhook verification, sync state).
  - `channel_messages` — idempotency + threading ledger (`UNIQUE(connection_id,
    external_id)`), linking each provider message to its ticket.
  - `email_log.provider` — delivery provider (`graph` / `resend` / `stub`).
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
    own-mailbox filtering — all pure functions.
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
  soft disable (`status = disabled`), never a hard delete. Every mutation is
  audited (`channel.created`, `channel.updated`, `channel.disabled`,
  `channel.synced`, `channel.subscribed`, `channel.unsubscribed`).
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

## 2b — Signed outbound webhooks + delivery ledger

### What changed

- **Migration `0011_phase2_webhooks`** (additive):
  - `webhooks` — per-tenant endpoint (name, URL, description, subscribed
    `events` JSONB, AES-256-GCM encrypted `secret`, `status` =
    `active` / `disabled`, `created_by`).
  - `webhook_deliveries` — delivery ledger, one row per (event, webhook)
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
