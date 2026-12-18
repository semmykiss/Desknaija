# Phase 2 — Channels, automation & Microsoft 365

This document tracks the Phase 2 uplift. Each sub-phase ships behind a
feature flag, with additive reversible migrations, tests, and rollback notes.

## Sub-phase tracker

| Sub-phase | Scope | State |
|---|---|---|
| 2a | Microsoft Graph email channel — encrypted credentials, inbound delta sync + threading, outbound delivery, webhook validation, subscriptions + cron | ✅ done |
| 2b | Signed outbound webhooks + delivery ledger | planned |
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
