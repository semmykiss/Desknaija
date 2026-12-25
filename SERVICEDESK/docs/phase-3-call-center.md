# Phase 3 — Call center (cloud telephony)

This document tracks the call center module: cloud telephony with local
numbers, IVR menus and consented call recording, unified with tickets and chat.
Inspired by modern contact-center platforms; the implementation is an original
DeskNaija design (official Twilio APIs, no SDK packages, plain `fetch`).
Everything is additive, tenant-scoped, feature-flagged (`FEATURE_CALL_CENTER`,
default off) and audited. Nothing is hard-deleted.

## What shipped

### Migration `0014_phase3_call_center` (additive, reversible)
- `phone_numbers` — per-tenant E.164 number (`UNIQUE(tenant_id, e164)`),
  friendly name, Twilio IncomingPhoneNumber SID, `status` (active/disabled)
  and an optional default `ivr_menu_id`. Soft-disable only.
- `ivr_menus` — greeting text + a JSONB keypress `routes` map and `fallback`
  route, `status` (active/disabled). Soft-disable only.
- `call_log` — one row per Twilio `CallSid` (`UNIQUE(tenant_id, call_sid)`),
  direction, from/to, status, duration, consent flag, IVR path, and links to
  ticket / chat conversation / customer. Idempotent webhook ingestion.
- `call_recordings` — recording SID (unique per tenant), storage reference,
  duration and `status` (available/deleted = soft release).
- RBAC backfill: `call.view` (admin, department manager, supervisor, agent,
  auditor) and `call.manage` (admin, department manager) on existing roles.

### Feature flag + permissions
- `callCenter` flag (`FEATURE_CALL_CENTER`), enabled for new signups and the
  demo seed. Connections and dialing are refused when off; existing data stays
  readable.
- `call.view` / `call.manage` in `src/lib/authz/permissions.ts`.

### Pure telephony logic (unit-tested)
- `src/lib/telephony/signature.ts` — official Twilio request validation:
  `X-Twilio-Signature` = base64 HMAC-SHA1 over `url + sorted key+value POST
  params`, constant-time comparison, stale-timestamp guard.
- `src/lib/telephony/ivr.ts` — DTMF normalization, route resolution,
  menu/route validation and TwiML escaping. Pure, no side effects.
- `src/lib/telephony/twilio.ts` — minimal REST client via `fetch`
  (`POST /Calls.json`, `GET /Calls/{sid}`, `GET /Recordings/{sid}`) with
  injectable `fetchImpl`, account SID + auth token from server env only.

### Service (`src/lib/services/call-center.ts`)
- Tenant-scoped CRUD for numbers and IVR menus (soft-disable).
- `recordCall()` — idempotent by `(tenant, callSid)` for Twilio retries.
- `recordConsent()` — explicit consent capture, audited.
- `attachRecording()` — **refuses to store a recording unless consent was
  given**; duplicate webhooks are ignored.
- `releaseRecording()` — soft release (status = deleted, storage ref cleared).
- `createTicketFromCall()` — find-or-create customer by phone, next ticket
  number, internal transcript message, audit; unified with tickets.

### API routes
Management (RBAC `call.view` / `call.manage`):
- `GET/POST /api/manage/calls/numbers`, `PATCH /api/manage/calls/numbers/[id]`
- `GET/POST /api/manage/calls/ivr`, `PATCH /api/manage/calls/ivr/[id]`
- `GET /api/manage/calls` (with `{ rows, stats }`), `GET /api/manage/calls/[callSid]`
- `GET /api/manage/calls/[callSid]/recordings`
- `DELETE /api/manage/calls/recordings/[sid]` (soft release)
- `POST /api/manage/calls/[callSid]/ticket` (call → ticket)
- `POST /api/manage/calls/dial` (Twilio outbound call + audited log)

Public Twilio webhooks (signature-verified, tenant resolved from
`?tenant=<slug>` or `x-desknija-tenant`):
- `POST /api/telephony/voice` — IVR greeting/gather and keypress routing
  (ticket / department / sub-menu / hangup).
- `POST /api/telephony/status` — call status + duration.
- `POST /api/telephony/recording` — consent-gated recording storage.
- `POST /api/telephony/consent` — explicit "press 1 to consent" prompt.

### UI
- New **Call Center** nav item (visible with `call.view`).
- `/dashboard/calls` — `CallsManager` with tabs: Overview (stats + consent
  notice), Phone numbers (add/soft-disable), IVR menus (create/soft-disable),
  Call log (list, IVR path, convert to ticket). Calm styling consistent with
  the rest of the dashboard (`CardContent` top-padding overrides applied).

### Configuration

```dotenv
FEATURE_CALL_CENTER="1"        # env force-enable for every tenant
TWILIO_ACCOUNT_SID="AC..."     # official Twilio credentials (server-only)
TWILIO_AUTH_TOKEN="..."        # used for Basic auth + webhook signature checks
# TWILIO_API_BASE="https://api.twilio.com"  # tests only
```

Point these Twilio webhooks at your deployment:
- Voice & primary handler → `/api/telephony/voice?tenant=<your-slug>`
- Status callback → `/api/telephony/status?tenant=<your-slug>`
- Recording callback → `/api/telephony/recording?tenant=<your-slug>`

## Tests

- `tests/call-center.test.ts` (17 unit): canonical signature string, HMAC
  computation, valid/tampered/missing signatures, constant-time comparison,
  stale timestamps; DTMF normalization, route resolution, fallback/disabled
  menus, route validation, TwiML escaping; Twilio client config from env,
  outbound call payload/basic auth, non-2xx error, call metadata fetch.

## Migration & rollback

- Apply: `npm run migrate -- up` (snapshot in `backups/`). Applied locally as
  `0014_phase3_call_center`.
- Roll back: `npm run migrate -- down 1` (drops only the four new tables and
  removes the FK constraint).
- Feature rollback: set `FEATURE_CALL_CENTER=0` or
  `PATCH /api/settings { features: { callCenter: false } }`. Existing numbers,
  menus and call logs stay readable and disableable.

## Not done yet (Phase 3 call center)

- No live Twilio end-to-end test (requires a real Twilio account/number);
  provider HTTP is covered with fake `fetch` and signatures with real HMAC.
- No softphone / browser SIP client, no call transfer/bridge/conference, no
  voicemail transcription.
- IVR menus are single-level (sub-menus are separate menu records); no
  dynamic "press star" tree editor UI — routes are entered as JSON.
- No per-number/per-tenant rate limiting or spend controls.
- Recording media is never fetched by the app — only metadata/storage refs
  are kept; serving recordings to agents is a later item.
