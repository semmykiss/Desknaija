# WhatsApp service desk — production security review (Phase 6)

Security posture of the WhatsApp implementation as built, plus the operational
checks that must happen before go-live. Code-level controls listed here are
implemented and covered by tests; operational items are checkboxes for the
deployment team.

## 1. Implemented in code (verified by tests)

### Inbound webhook (`/api/inbound/whatsapp`)
- `X-Hub-Signature-256` verified with HMAC-SHA256 over the **exact raw body**
  before JSON parsing; constant-time compare; missing/invalid signature → 401.
- 5 MB request body cap; oversized payloads rejected before parsing.
- Verify-token GET handshake for app subscription.
- Payload-hash dedupe (`whatsapp_webhook_events.payload_sha256` unique):
  Meta retries cannot create duplicate tickets or media jobs.
- Connection routing fails closed: a `phone_number_id` must map to exactly
  one active tenant connection; ambiguity is dropped, never guessed.

### Tenant isolation
- Every WhatsApp table carries `tenant_id` (+ `connection_id` where
  relevant); all queries are tenant-scoped. DB e2e suites
  (phases 3–6) assert cross-tenant reads/writes/toggles fail.
- Platform-admin console cannot access message content or impersonate
  tenants (product rule enforced by separate auth surfaces).

### Secrets
- Channel access tokens encrypted at rest with AES-256-GCM
  (`APP_ENCRYPTION_KEY`, per-secret salt, scrypt KDF); rotation invalidates
  old ciphertext (fails closed).
- Tokens sent to Meta via `Authorization: Bearer` header only — never in
  URLs, never logged. Embedded Signup tokens follow the same path.
- `WORKER_INTERNAL_SECRET` (≥16 chars) bearer-guards every
  `/api/internal/whatsapp/*` endpoint; fail-closed.
- Webhook event rows store the raw provider payload (needed for signature
  retries) but no deployment secrets.

### Outbound
- Staff replies never sent inline from web requests; durable outbox
  (`whatsapp_messages`) with 24-hour window enforcement server-side (409).
- Only approved + enabled templates can be queued/sent; parameter validation
  (positional text, 1–1024 chars) before send.
- Send-time consent re-check: template sends fail permanently for contacts
  who replied STOP after queueing.
- Max 5 send attempts with exponential backoff; terminal failures marked and
  dead-lettered (`whatsapp-dlq`), audited (`ticket.whatsapp_reply_failed`).

### Media
- Download allow-list: Meta CDN hosts + configured Graph base + explicit
  `WHATSAPP_MEDIA_ALLOWED_HOSTS`; userinfo/credential URLs rejected; manual
  redirects re-checked against the allow-list.
- Hard byte cap (`WHATSAPP_MEDIA_MAX_MB`, default 16) enforced during
  download; declared-size pre-check against the cap.
- MIME allow-list + extension agreement; SHA-256 verified against Meta's
  declared hash; MIME mismatch fails permanently.
- Stored objects are private (local dir under `ATTACHMENT_DIR` or private
  S3 bucket); no public URLs; downloads go through authorized API routes.
- Uploaded media passes the existing attachment scan pipeline
  (`ATTACHMENT_AV_COMMAND` in production; fails closed if scanner errors).

### Consent (Phase 5)
- Whole-message STOP/UNSUBSCRIBE/OPT OUT blocks all business-initiated
  messaging (templates, after-hours auto-replies, bot menu) per business
  number; customer-initiated conversations still work.
- Consent restore is an audited, tenant-scoped admin action.

### Bot triage (Phase 5)
- Bot never messages opted-out contacts; handover events audited
  (`ticket.whatsapp_bot_handover`).

### Authorization
- All management APIs use the shared permission guard
  (`channel.view` / `channel.manage` / `settings.manage` / `ticket.*`);
  deny-by-default; RBAC v2 assignments with legacy-role fallback.
- Ticket actions require ticket-level authorization (assignment/department/
  supervisor rules); template sends require `ticket.reply` on the ticket.

### Audit
- Audited events: routing decisions, transfers, template sync/updates/queues,
  media saved/failed, delivery failures, consent opt-out/restore, bot
  handovers, retention sweeps, Embedded Signup start/connect, settings
  changes. Audit writes are tenant-scoped.

### Retention (Phase 5)
- Per-tenant months-after-resolution (default 24, 1–120); sweep deletes
  private media objects + redacts message bodies; idempotent, bounded,
  audited; dry-run supported.

## 2. Operational review checklist (deployment team)

### Transport and headers
- [ ] TLS everywhere (backend, worker, Socket.IO) with modern ciphers;
      HSTS at the ingress/proxy.
- [ ] `WORKER_ALLOWED_ORIGINS` pinned to the real frontend origin(s);
      Socket.IO requires credentialed sessions.
- [ ] Proxy/ingress request body limits ≥ 5 MB for the webhook path only;
      tighten elsewhere.

### Secrets and access
- [ ] `APP_ENCRYPTION_KEY` and `WORKER_INTERNAL_SECRET` in a secret manager,
      rotated on personnel change; never in the repo or logs.
- [ ] Least-privilege DB role for the app; migration role separate.
- [ ] Meta app: App Secret rotated if exposed; webhook verify token strong;
      app in Live mode only after App Review.
- [ ] Admin MFA enforced for accounts with `channel.manage`
      (existing MFA feature; require it for admins).

### Network
- [ ] Worker reachable only from the backend/network fabric (internal
      network or private link); `/internal/emit` and
      `/api/internal/whatsapp/*` never exposed publicly.
- [ ] Redis and Postgres not publicly reachable; auth enabled
      (Redis `requirepass`, Postgres password + TLS).
- [ ] Object storage bucket private; no public policy; optional bucket
      policy deny for non-TLS.

### Application hardening
- [ ] Rate limiting at the ingress for `/api/inbound/whatsapp` (Meta retries
      are deduped by payload hash, but cap abuse): e.g. 60 req/min/IP with
      burst, while keeping legitimate Meta delivery intact (Meta sends from
      known ranges — allow-list if your ingress supports it).
- [ ] Dependency audit: `npm audit` / `npm ci` pinned lockfiles (worker
      versions are pinned); patch cadence agreed.
- [ ] `NODE_ENV=production`, console stripped in builds (already configured
      in `next.config.ts`).
- [ ] Security headers (CSP, X-Frame-Options, Referrer-Policy) reviewed at
      the ingress for the dashboard and widget.

### Monitoring and response
- [ ] Alerting: webhook non-2xx rate, queue depth, DLQ growth, send failure
      rate, media failure rate, retention sweep audit entries.
- [ ] Log shipping without secrets (the app never logs tokens; verify at
      the ingress/worker level too).
- [ ] Incident runbook: how to rotate a leaked channel token (Channels →
      rotate secret / Embedded Signup reconnect), disable a tenant's
      WhatsApp flag (kill switch), and replay DLQ jobs.
- [ ] Backup + tested restore for Postgres and attachment storage.

### Compliance
- [ ] DPO/legal sign-off recorded (launch blocker): lawful basis, privacy
      notice, DPIA, retention (24 months default), hosting region,
      cross-border transfers, data-subject export/deletion workflow
      including private media objects.
- [ ] Meta platform terms: business verification, Tech Provider onboarding,
      App Review for `whatsapp_business_messaging` /
      `whatsapp_business_management`, messaging limits reviewed.

## 3. Known limitations (accepted for now)

- Webhook payloads are stored raw for signature-retry safety; they contain
  customer message content. Retention of `whatsapp_webhook_events` rows is
  not yet automated — add it to the retention sweep once the DPO confirms
  the window (tracked in the launch checklist).
- The bot treats media messages as unrecognised replies (placeholder bodies);
  product decision pending.
- Socket.IO live updates are best-effort; the durable ledger is the source
  of truth.
- No per-tenant IP allow-list for the webhook yet (Meta does not publish
  stable source ranges); rely on signature verification + payload dedupe.
