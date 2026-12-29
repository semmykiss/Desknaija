# WhatsApp service desk — deployment guide (Phase 6)

This is the code-side deployment preparation for the WhatsApp service desk.
It complements [`whatsapp-launch-checklist.md`](whatsapp-launch-checklist.md),
which tracks the external Meta/domain/data-protection work that cannot be
done by code alone.

> **Status:** templates, not a tested production rollout. Docker/Compose
> could not be exercised in the development environment (no Docker installed);
> verify every step against your target platform before go-live.

## 1. Choose a deployment shape

| Shape | Backend | Worker | Database | Redis | Storage |
|---|---|---|---|---|---|
| Managed (recommended) | PaaS container (Fly/Render/Railway/ECS) | Same or separate container | Managed Postgres 16 | Managed Redis 8 | S3 / R2 / B2 / MinIO |
| Self-hosted | Docker (`Dockerfile`) | Docker (`worker/Dockerfile`) | `docker-compose.yml` db service | compose redis service | compose MinIO (profile `storage`) |
| Local-like prod | `docker compose up` | compose worker | compose db | compose redis | compose MinIO |

The worker is a small separate process (BullMQ + Socket.IO). It must reach
the backend over HTTP (`APP_INTERNAL_URL`) and share `WORKER_INTERNAL_SECRET`.

## 2. Environment

1. Copy `.env.example` to `.env.production` (backend) and
   `worker/.env.example` to `worker/.env.production`.
2. Fill in, at minimum:
   - `DATABASE_URL`, `REDIS_URL`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`
   - `APP_ENCRYPTION_KEY` (openssl rand -base64 32) — **required**, channel
     tokens cannot be stored without it
   - `WORKER_INTERNAL_SECRET` (openssl rand -hex 32) — identical in both
     backend and worker
   - `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`
   - Meta app ids for Embedded Signup: `META_APP_ID`, `META_APP_SECRET`,
     `META_EMBEDDED_SIGNUP_CONFIG_ID`
   - Storage: `ATTACHMENT_STORAGE_DRIVER=s3` + `STORAGE_S3_*` (or keep local
     disk with a persistent volume)
   - Feature flags: `FEATURE_WHATSAPP=1` (or per-tenant flag)
3. Never commit `.env.production`. Use your platform's secret manager.

## 3. Database and migrations

- Apply migrations **before** rolling out a new image:
  `node scripts/migrate.mjs up` (compose: `docker compose run --rm migrate`).
- Migrations 0033–0036 create the WhatsApp ledger, routing, media, template,
  consent tables and indexes. They are additive; rollback is supported
  (`migrate.mjs down`) but test on a copy first.
- Use a least-privilege DB role for the app; the migration role may be the
  owner.

## 4. Build and run

```bash
# Backend image
docker build -t desknaija-backend .
docker run --env-file .env.production -p 4100:4100 desknaija-backend

# Worker image
docker build -t desknaija-whatsapp-worker ./worker
docker run --env-file worker/.env.production -p 4200:4200 desknaija-whatsapp-worker
```

Health probes: `GET /api/health` (backend), `GET /health` (worker).

## 5. Domain, TLS and Meta webhook

1. Point your public domain (e.g. `desk.example.ng`) at the backend ingress
   with TLS (Cloudflare Tunnel is fine until the domain is live).
2. In the Meta app dashboard set the webhook callback URL to
   `https://<domain>/api/inbound/whatsapp`, verify token =
   `WHATSAPP_VERIFY_TOKEN`, and subscribe to `messages`.
3. Set `NEXTAUTH_URL`, `APP_INTERNAL_URL`, `WORKER_ALLOWED_ORIGINS` and
   `WHATSAPP_SIGNUP_REDIRECT_URL` to the real domain.
4. The app verifies `X-Hub-Signature-256` against the exact raw body with
   `WHATSAPP_APP_SECRET`; Meta retries are deduped by payload hash.

## 6. Embedded Signup (onboarding customer numbers)

1. Confirm the Meta app has an Embedded Signup configuration id
   (`META_EMBEDDED_SIGNUP_CONFIG_ID`) and the required permissions
   (`whatsapp_business_messaging`, `whatsapp_business_management`,
   `catalog_management`, `business_management`).
2. Add the callback origin to the app's OAuth redirect settings:
   `https://<domain>/api/manage/channels/whatsapp/embedded-signup/callback`.
3. A company admin opens Settings → WhatsApp → **Connect WhatsApp number** →
   *Start Embedded Signup*, authenticates in Meta's dialog and picks the
   phone number. The token is stored encrypted; reconnecting refreshes it.
4. Until Embedded Signup is live, admins can still paste a phone number id +
   access token manually under Channels (existing flow).

## 7. Worker operations

- The worker sweeps the DB outbox every `WHATSAPP_OUTBOX_INTERVAL_MS`
  (default 2s) and triggers the retention sweep every
  `WHATSAPP_RETENTION_INTERVAL_MS` (default 24h).
- Failed jobs land in `whatsapp-dlq` after 5 attempts; the source row is
  marked `failed`. Inspect via BullMQ UI or the DLQ queue.
- Run at least two worker instances only after confirming idempotency in
  production (stable BullMQ job ids + DB uniqueness make this safe by
  design, but load-test first).

## 8. Storage

- Local driver: persistent volume for `ATTACHMENT_DIR`; back it up.
- S3 driver: private bucket, no public access, lifecycle rules optional
  (the app enforces retention itself), CORS not required (server-side only).
- The retention sweep deletes objects and redacts message bodies for
  WhatsApp tickets resolved past `whatsapp.retention.months` (default 24).

## 9. Backups and recovery

- Nightly Postgres dumps (or managed snapshots) with a tested restore.
- Redis is queue/cache state; losing it is survivable (durable DB outbox
  re-drives work) but Socket.IO pub/sub state is lost.
- Object storage: cross-region replication or versioning if media matters.

## 10. Go-live gates (do not skip)

- [ ] DPO/legal sign-off recorded (launch blocker; see checklist §3).
- [ ] Meta business verification + Tech Provider onboarding complete.
- [ ] Real-credential smoke test: webhook delivery, one inbound ticket, one
      staff reply, one template send, one media round-trip.
- [ ] Pen test / security review of the deployed surface
      (see `whatsapp-production-security.md`).
- [ ] Monitoring: webhook 2xx rate, queue depth, DLQ size, send failure
      rate, retention sweep audit entries.
