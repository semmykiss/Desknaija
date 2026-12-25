# Phase 3 - Call center (Twilio + generic Nigerian SIP trunks)

This document tracks the call center module: cloud telephony with Twilio or
any generic SIP trunk (Nigeria-first), a web dialer, local numbers, IVR menus,
consented call recording, call timelines and ticket conversion. Everything is
additive, tenant-scoped, feature-flagged (`FEATURE_CALL_CENTER`, default off)
and audited. Nothing is hard-deleted.

## What shipped

### Migrations

`0014_phase3_call_center` (original):
- `phone_numbers`, `ivr_menus`, `call_log`, `call_recordings` - tenant-scoped,
  unique where needed, soft-disable / soft-release only.
- RBAC backfill: `call.view` and `call.manage` on existing roles.

`0029_call_center_complete` (module completion):
- `sip_trunks` - per-tenant generic SIP trunk profile: provider
  (`generic_sip`), country (default `NG`), SIP server/port/transport,
  outbound proxy, auth username, encrypted `auth_password`, caller ID,
  `did_numbers` JSONB, codec list, optional HTTP SIP bridge
  `gateway_url` + encrypted `gateway_secret`, webhook signing secret,
  status, last test result. Names are unique per tenant.
- `phone_numbers` - adds `provider` (`twilio` default, or `sip_trunk`) and
  `sip_trunk_id`.
- Migration `0030_call_center_controls`: per-number outbound guardrails
  (`max_calls_per_hour`, `max_calls_per_day`, `monthly_spend_cap_cents`,
  `cost_per_minute_cents`) and `voicemail_messages` (voicemail recording
  reference plus transcription state/transcript).
- `call_log` - adds `trunk_id`, `handled_by`, `disposition`, `notes`,
  `ended_at`.
- `call_events` - append-only call timeline (dialed, inbound, answered, DTMF,
  call controls, consent, recording, ticket creation, notes updates, ended).

### Feature flag + permissions
- `callCenter` flag (`FEATURE_CALL_CENTER`), enabled for new signups and the
  demo seed. Dialing and provider connections are refused when off.
- `call.view` / `call.manage` in `src/lib/authz/permissions.ts`.

### Pure telephony logic (unit-tested)
- `src/lib/telephony/phone.ts` - Nigeria-first E.164 normalization
  (`08012345678` -> `+2348012345678`, `234...`, `00234...`), country defaults
  (NG, GH, KE, ZA, GB, US), Nigerian number detection and display formatting.
- `src/lib/telephony/sip.ts` - SIP trunk validation/normalization (host, port,
  transport, outbound proxy, encrypted-safe fields, caller ID, DIDs, codecs,
  bridge URL), random webhook secret generation, HMAC-SHA256 signing and
  constant-time verification, public webhook URL builder.
- `src/lib/telephony/sip-bridge.ts` - HTTP SIP bridge client with injectable
  `fetch`: originate, control actions, hangup, health check, and a lightweight
  SIP signalling reachability probe (DNS for UDP, TCP/TLS socket connect).
- `src/lib/telephony/ivr.ts` - DTMF normalization, route resolution and
  validation now include a `forward` route (phone number or `sip:` URI).
- `src/lib/telephony/twilio.ts` - REST client via `fetch` including
  `endCall` (`POST /Calls/{sid}.json` with `Status=completed`).
- `src/lib/telephony/webhook.ts` - Twilio signature verification (clones the
  request body so route handlers can still read it), IVR/message TwiML and
  `dialTwiML` for `forward` routes. Accepts `x-desknaija-tenant` and the
  legacy `x-desknija-tenant` header.
- `src/lib/telephony/signature.ts` - official Twilio request validation.
- `src/lib/telephony/policy.ts` - pure per-number dial policy: rolling-hour /
  rolling-day call limits, calendar-month spend cap (estimated from billed
  seconds x `costPerMinuteCents`), validation and naira formatting.
- `src/lib/telephony/twilio-token.ts` - HS256 Twilio Voice SDK access-token
  signing (incoming voice grant, optional outgoing TwiML-app grant).
- `src/lib/telephony/recording-media.ts` - server-side recording media fetch
  from Twilio (Basic auth) or the SIP bridge (Bearer), proxy response headers
  and capped in-memory reads for transcription.
- `src/lib/ai/transcription.ts` - OpenAI-compatible speech-to-text
  (`/audio/transcriptions`) with safe mock mode when `TRANSCRIPTION_PROVIDER=mock`.

### Services
- `src/lib/services/call-center.ts`
  - SIP trunk CRUD (`listSipTrunks`, `createSipTrunk`, `updateSipTrunk`,
    `rotateSipTrunkWebhookSecret`, `testSipTrunk`). Passwords and bridge
    tokens are encrypted with `APP_ENCRYPTION_KEY` and never returned by the
    API; webhook secrets are returned only to callers with `call.manage`.
    Connection changes reset the last test result.
  - Phone number CRUD with Nigeria normalization and provider/trunk/IVR
    ownership validation.
  - IVR CRUD with target normalization and ownership checks for departments,
    menus and forward targets.
  - `recordCall` (idempotent by tenant + callSid), `updateCallStatus`,
    `appendCallEvent`, `updateCall`, `getCallDetail` (timeline + recordings),
    `recordConsent`, `attachRecording` (refuses without consent),
    `releaseRecording` (soft release).
  - `createTicketFromCall` with optional department override, and
    `getCallCenterStats` (numbers, menus, trunks, calls, live calls,
    inbound/outbound, calls today).
- `src/lib/services/call-dialer.ts`
  - `placeOutboundCall` uses the selected number's provider: Twilio REST or
    the trunk's SIP bridge. Destination numbers are normalized Nigeria-first.
    It first enforces the number's outbound policy (429 + audit `call.blocked`
    when a call/hour, call/day or spend cap is reached); the same guard runs
    for Twilio browser-softphone outbound calls.
  - `performCallAction` supports `hangup` (Twilio and SIP bridge) plus
    `hold`, `resume`, `mute`, `unmute`, `transfer`, `conference` and `dtmf`
    for SIP trunk calls through the bridge. Every action updates the call log,
    timeline and audit trail.
- `src/lib/services/call-softphone.ts` - short-lived browser softphone sessions:
  Twilio Voice SDK tokens (workspace client identity) or SIP bridge WebRTC
  credentials for SIP trunk numbers (credentials never persisted).
- `src/lib/services/call-voicemail.ts` - idempotent voicemail creation from
  callbacks/SIP events, listing, status updates (`new`/`read`/`archived`),
  authenticated media fetch and speech-to-text (auto + manual retry, with
  `unavailable`/`failed` states and audit/timeline events).

### API routes
Management (RBAC `call.view` / `call.manage`):
- `GET/POST /api/manage/calls/trunks`,
  `PATCH /api/manage/calls/trunks/[id]`,
  `POST /api/manage/calls/trunks/[id]` (`{ "action": "rotate-webhook-secret" }`),
  `POST /api/manage/calls/trunks/[id]/test`
- `GET/POST /api/manage/calls/numbers`, `PATCH /api/manage/calls/numbers/[id]`
- `GET/POST /api/manage/calls/ivr`, `PATCH /api/manage/calls/ivr/[id]`
- `GET /api/manage/calls` (filters: `limit`, `status`, `direction`, `trunkId`;
  returns `{ rows, stats }`)
- `GET/PATCH /api/manage/calls/[callSid]` (detail with `events` and
  `recordings`; PATCH `disposition`, `notes`, `handledBy`)
- `POST /api/manage/calls/[callSid]/actions`
  (`hangup`, `hold`, `resume`, `mute`, `unmute`, `transfer`, `conference`,
  `dtmf`)
- `GET /api/manage/calls/[callSid]/recordings`
- `DELETE /api/manage/calls/recordings/[sid]` (soft release)
- `POST /api/manage/calls/[callSid]/ticket` (call -> ticket, optional
  `subject`, `body`, `departmentId`)
- `POST /api/manage/calls/dial` (`to`, `phoneNumberId` or legacy `from`)
- `GET/POST /api/manage/calls/softphone/session` (`phoneNumberId`; returns a
  Twilio Voice token or SIP bridge WebRTC session, audited)
- `GET /api/manage/calls/voicemails` (`status`, `limit`),
  `GET/PATCH /api/manage/calls/voicemails/[id]` (`status`: `new`, `read`,
  `archived`), `GET /api/manage/calls/voicemails/[id]/media` (authenticated
  audio proxy), `POST /api/manage/calls/voicemails/[id]/transcribe`
  (speech-to-text retry), `GET /api/manage/calls/voicemails/config` (safe
  transcription mode)
- `GET /api/manage/calls/recordings/[sid]/media` (authenticated recording
  audio proxy; Twilio Basic auth or SIP bridge Bearer)

Public Twilio webhooks (signature-verified, tenant resolved from
`?tenant=<slug>` or `x-desknaija-tenant` / legacy `x-desknija-tenant`):
- `POST /api/telephony/voice` - IVR greeting/gather; keypress routing to
  ticket, department, sub-menu, forward (Twilio `<Dial>`), voicemail
  (`<Record>` to `/api/telephony/voicemail`), ring browser softphones
  (`<Dial><Client>`) or hangup.
- `POST /api/telephony/voicemail` - Twilio `<Record>` action; creates the
  voicemail row (idempotent on `RecordingSid`) and triggers transcription.
- `POST /api/telephony/softphone` - Twilio Voice SDK TwiML App endpoint:
  enforces the selected number's dial policy, logs the outbound call and
  bridges it to the destination.
- `POST /api/telephony/status` - call status + duration, appends timeline.
- `POST /api/telephony/recording` - consent-gated recording storage.
- `POST /api/telephony/consent` - explicit "press 1 to consent" prompt.

Public SIP webhook:
- `POST /api/telephony/sip?tenant=<slug>&trunk=<trunkId>`
  - JSON body signed with `x-desknaija-signature` (or `x-sip-signature`):
    `sha256=<hex hmac-sha256(trunk.webhookSecret, rawBody)>`; the `sha256=`
    prefix is optional. Unsigned or tampered requests get 403.
  - Events (optional `call.` prefix): `inbound` (creates/updates the call and
    returns IVR greeting/gather), `answered`, `status`, `dtmf`, `completed`
    (alias `hangup`/`ended`), `consent`, `recording`, `voicemail` (save a
    recording SID/duration and trigger transcription).
  - DTMF decisions are returned as JSON `{ action, ... }`:
    - `gather` with the next `menu` and `greeting` for sub-menus,
    - `forward` with `target` (E.164 number or `sip:` URI) and `callerId`,
    - `ticket` with `ticketId` / `ticketNumber` (route type `ticket` or
      `department`; the department id is used when given),
    - `voicemail` with `message` and `maxLengthSeconds` (bridge records the
      message, then posts a signed `voicemail` event with `recordingSid` and
      duration),
    - `client` with `message` (bridge rings registered browser WebRTC
      endpoints; also used when serving its own softphone registrations),
    - `hangup` with `message`.
  - Identification fields: `callId` (also accepts `callSid` or `id`), `from`,
    `to`, `direction`, `status`, `duration`/`durationSeconds`, `digits`/
    `digit`, `consent`, `recordingSid`/`recordingId`/`recording_id`,
    `recordingUrl`, `recordingDuration`, `metadata`.

### HTTP SIP bridge contract

Raw SIP signalling and media stay in an external SIP bridge (FreeSWITCH,
Asterisk, Kamailio, or your ITSP's adapter). DeskNaija talks to it over HTTP
and never ships SIP credentials to the browser. Every request sends
`Authorization: Bearer <bridge token>`.

- `POST {gatewayUrl}/calls` - originate a call.
  Request body includes `command: "originate"`, `trunkId`, `to`, `from`,
  `callerId`, `sip` (`server`, `port`, `transport`, `outboundProxy`,
  `username`, `password`, `codec`), `webhookUrl` (the signed inbound URL for
  this trunk) and `metadata`. Response: `{ callId, status }`.
- `POST {gatewayUrl}/hangup` - `{ callId }`; any 2xx ends the call.
- `POST {gatewayUrl}/calls/{callId}/actions` - `{ action, target?, digits? }`
  where `action` is `hold`, `resume`, `mute`, `unmute`, `transfer`,
  `conference` or `dtmf`. Response may include `{ status }`.
- `GET {gatewayUrl}/health` - readiness probe used by "Test" in the UI.
- `POST {gatewayUrl}/webrtc/session` - temporary browser WebRTC credentials.
  Request: `{ trunkId, userId, numberE164, callerId, identity, webhookUrl }`.
  Response: `{ wsUrl, sipUri, username, password, displayName?, iceServers?,
  expiresAt? }`. `wsUrl` must be `wss://` (plain `ws://` is accepted only for
  localhost/127.0.0.1/::1). Credentials are short-lived and never stored.
- `GET {gatewayUrl}/recordings/{recordingSid}?callId=...` - stream recording
  media for proxy playback/transcription (bridge validates the Bearer token).

The bridge posts call lifecycle events back to the signed `webhookUrl`
returned when the call is originated.

### UI
- New **Call Center** nav item (visible with `call.view`).
- `/dashboard/calls` tabs:
  - **Overview** - stats cards (active numbers, active SIP trunks, IVR menus,
    total calls, live calls, calls today, inbound/outbound/voicemails),
    telephony
    readiness (Twilio, SIP trunks, credential encryption), recent calls and
    quick actions.
  - **Softphone** - browser WebRTC softphone: pick an active caller ID,
    start/stop (requests microphone access), dial, answer/decline incoming,
    mute/unmute, hold/resume (SIP WebRTC) and hang up. Twilio numbers use the
    Twilio Voice SDK; SIP trunk numbers connect with SIP.js over WSS to the
    trunk bridge's WebRTC session endpoint.
  - **Dialer** - pick an active caller ID, see its provider/trunk, dial a
    Nigerian or international destination with an on-screen keypad. Shows
    clear warnings when a trunk has no bridge or is disabled.
  - **SIP trunks** - add/edit/test/enable/disable generic SIP trunks, copy
    the signed inbound webhook URL and webhook secret, rotate the secret.
    Credentials are write-only in the UI.
  - **Phone numbers** - assign each DID to Twilio or a SIP trunk, choose its
    inbound IVR menu, soft-disable/enable, and set optional outbound
    guardrails (calls per hour, calls per day, monthly spend cap in naira,
    cost per minute in naira). Blank limits are unlimited.
  - **IVR menus** - visual keypress builder with actions: create ticket,
    route to department, sub-menu, forward to number / SIP URI, ring browser
    softphone, take voicemail (with spoken label as greeting), hang up, plus
    a fallback route and spoken labels.
  - **Voicemails** - list/filter by status, play audio through the
    authenticated API proxy, read the transcript, mark heard/new, archive,
    and re-run speech-to-text. Shows the configured transcription mode.
  - **Call log** - searchable/filterable table; call-detail dialog with
    summary, IVR path, metadata, live controls (hangup, hold/resume,
    mute/unmute, transfer, conference, DTMF), disposition/owner/notes,
    recordings (proxied audio player/release), voicemail transcript/audio,
    ticket conversion with department choice and the full event timeline.

### Configuration

```dotenv
FEATURE_CALL_CENTER="1"        # env force-enable for every tenant
TWILIO_ACCOUNT_SID="AC..."     # official Twilio credentials (server-only)
TWILIO_AUTH_TOKEN="..."        # used for Basic auth + webhook signature checks
# TWILIO_API_BASE="https://api.twilio.com"  # tests only
# APP_ENCRYPTION_KEY="..."     # required to store SIP passwords / bridge tokens
# SIP_WEBHOOK_BASE_URL="https://api.yourcompany.ng" # defaults to NEXTAUTH_URL
# Browser WebRTC softphone (Twilio Voice SDK):
# TWILIO_TWIML_APP_SID="AP..."  # TwiML App whose Voice URL is /api/telephony/softphone?tenant=<slug>
# TWILIO_CLIENT_IDENTITY_PREFIX="tenant"
# Voicemail speech-to-text (OpenAI-compatible /audio/transcriptions):
# TRANSCRIPTION_PROVIDER="openai"   # openai | mock
# TRANSCRIPTION_API_KEY="sk-..."    # falls back to AI_API_KEY
# TRANSCRIPTION_MODEL="whisper-1"
# TRANSCRIPTION_BASE_URL="https://api.openai.com/v1"
# TRANSCRIPTION_TIMEOUT_MS="25000"
```

Point Twilio webhooks at your deployment:
- Voice & primary handler -> `/api/telephony/voice?tenant=<your-slug>`
- Status callback -> `/api/telephony/status?tenant=<your-slug>`
- Recording callback -> `/api/telephony/recording?tenant=<your-slug>`
- Softphone TwiML App Voice URL -> `/api/telephony/softphone?tenant=<your-slug>`
- IVR voicemail `<Record>` action -> `/api/telephony/voicemail?tenant=<your-slug>`

For generic SIP trunks, add the trunk in **Call center > SIP trunks** and use
the webhook URL + secret shown there.

## Tests

- `tests/call-center.test.ts` (17 unit): Twilio signature validation, IVR
  engine, Twilio outbound client.
- `tests/call-center-sip.test.ts` (22 unit): Nigeria-first phone
  normalization; SIP trunk validation and host normalization; webhook secret
  generation, signing and verification; webhook URL building; SIP bridge
  originate/control/hangup/health with fake `fetch` (including bearer auth,
  error mapping, URL encoding); IVR forward validation, resolution and TwiML;
  Twilio hangup.
- `tests/call-center-controls.test.ts` (22 unit): per-number call limits and
  spend cap policy; speech-to-text config resolution, mock mode and
  multipart provider request; Twilio Voice token signing/grants; Twilio and
  SIP bridge recording media fetch/headers/error mapping; SIP bridge WebRTC
  session credential validation; voicemail/client TwiML and IVR routes.
- Provider HTTP is covered with injected fakes; live provider calls were not
  exercised against real Twilio/SIP accounts.

## Migration & rollback

- Apply: `npm run migrate -- up` (snapshot in `backups/`). Applied locally:
  `0014_phase3_call_center`, `0029_call_center_complete` and
  `0030_call_center_controls`.
- Roll back the controls migration: `npm run migrate -- down 1` (drops
  `voicemail_messages` and the number policy columns).
- Roll back the completion migration: `npm run migrate -- down 1` (drops
  `sip_trunks`, `call_events` and the added columns).
- Feature rollback: set `FEATURE_CALL_CENTER=0` or
  `PATCH /api/settings { features: { callCenter: false } }`. Existing data
  stays readable and disableable.

## Known gaps / limitations

- No raw SIP stack or media handling on DeskNaija servers. Generic SIP trunks
  still require an HTTP SIP bridge (FreeSWITCH/Asterisk/etc.) for outbound
  calls, in-call controls and, for browser SIP calling, the WebRTC bridge
  endpoint + recording media endpoint described above.
- Browser softphone requires microphone permission and a secure context
  (HTTPS or localhost). Twilio browser outbound calling needs
  `TWILIO_TWIML_APP_SID` and a TwiML App pointing at
  `/api/telephony/softphone`; browser incoming calls ring via an IVR `client`
  route or Twilio Studio/voice routing to the workspace client identity.
- Voicemail transcription requires `TRANSCRIPTION_API_KEY` (or mock mode);
  without it voicemails are still recorded/playable and marked
  `unavailable` for later retry. Audio size is capped at 25 MB.
- Spend caps are estimates from call duration x the number's configured
  `costPerMinuteCents`, not live provider billing; rate limits are rolling
  hour / rolling 24h counts checked at dial time (including softphone
  outbound), not provider-side hard limits.
- Recording media is fetched on demand through the authenticated API proxy;
  DeskNaija does not archive recording audio itself. Recordings still require
  explicit consent before attachment.
- No live Twilio or live SIP provider end-to-end test in this environment;
  provider clients are unit-tested with fake HTTP and the SIP webhook flow is
  verified with signed requests.
- "Test" on a UDP trunk only verifies DNS resolution; true UDP reachability /
  registration is checked by the SIP bridge health endpoint or a test call.
