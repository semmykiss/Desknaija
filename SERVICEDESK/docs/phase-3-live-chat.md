# Phase 3  -  Live chat vision (SalesIQ-inspired, original design)

This document tracks the proactive/intelligent live chat uplift. The idea is
inspired by modern customer-engagement platforms; the implementation is an
original DeskNaija design  -  no vendor code, SDKs or exact UI replication.
Everything is additive, tenant-scoped, feature-flagged (`FEATURE_LIVE_CHAT`)
and audited. No hard deletes.

## Shipped in this batch

### 1. Proactive engagement triggers
- **Migration `0013_phase3_live_chat_vision`** (additive, reversible):
  - `chat_engagement_triggers`  -  per-tenant rules (`time_on_page`,
    `scroll_depth`, `exit_intent`, `page_views`, `url_match`) with a JSONB
    `config`, invitation `message`, `priority`, and `status`
    (`active`/`disabled`). Soft-disable only.
  - `chat_engagement_fires`  -  per-visitor dedupe ledger
    (`UNIQUE(trigger_id, visitor_id, page_url)`) so a trigger fires at most
    once per visitor/page.
- **Pure engine** (`src/lib/chat-engagement.ts`): `evaluateTrigger`,
  `selectEngagementTrigger` (lowest priority value wins), `wildcardMatch`,
  `validateTriggerConfig`, `isAvailabilityOnline`  -  all dependency-free and
  covered by unit tests with faked signals.
- **Service** (`src/lib/services/chat-engagement.ts`): tenant-scoped CRUD with
  audit (`chat.trigger.created`, `chat.trigger.updated`,
  `chat.trigger.disabled`) and fire-recording with `onConflictDoNothing()`.
- **API**:
  - `GET/POST /api/manage/chat/triggers` (chat.view / chat.manage)
  - `PATCH/DELETE /api/manage/chat/triggers/[id]` (soft-disable)
  - `POST /api/chat/widget/engagement` (public; widget reports
    `secondsOnPage`, `scrollPercent`, `exitIntent`, `pageViews`, `pageUrl`
    and receives `{ triggered, message }`).

### 2. Agent availability states
- `users.availability` now supports `online | away | busy | in_meeting |
  focus` (a varchar  -  no migration). Unset/null counts as online.
- `countOnlineAgents()` treats only available states as online, so the widget
  correctly falls back to offline messaging when everyone is in a meeting or
  focus time.
- `setAgentAvailability()` in the service is audited
  (`chat.availability.updated`).

### 3. CSAT wired end-to-end
- The ChatWindow's post-resolution star prompt now POSTs to
  `POST /api/chat/conversations/[id]/csat` (agent-side, `chat.manage`) and
  persists the rating via `setChatCsat()`  -  no more TODO.
- The existing public `POST /api/chat/widget/conversations/[id]/csat` remains
  for visitor-submitted ratings.

### 4. KB co-pilot suggestions
- **Pure scorer** (`src/lib/chat-copilot.ts`): `extractTerms`,
  `scoreArticle` (title matches weight 3x, body 1x), `suggestArticles`,
  `buildExcerpt`. No external model or SDK.
- `GET /api/manage/chat/copilot?draft=...` (chat.reply) returns the top 3
  published KB articles for an in-progress agent draft. Suggestions are never
  auto-sent.

### 5. Skill-based routing hints
- **Pure helper** (`src/lib/chat-routing.ts`): `inferDepartmentHint` with
  generic keyword rules (billing / technical / sales).
- `convertChatToTicket` now uses the hint to pre-select a matching department
  by name (falls back to the tenant default), tags the ticket
  `routed:<department>`, and stores `routingHint` in ticket metadata. Always
  best-effort; never blocks conversion.

### 6. Widget appearance config
- `GET /api/chat/widget/config` (public) returns tenant `settings.widget`
  values with env overrides: `theme` (light/dark/auto), `position`
  (bottom-right/left/bottom-left/top-right), `title`, `greeting`,
  `offlineMessage`, `accentColor`, `proactiveEnabled`, `prechatFields`.

### 7. Real-time SSE push (Tier 3)
Polling for the agent inbox, widget availability and visitor
presence is replaced by Server-Sent Events while keeping the existing
per-conversation streams working.

- **Replayable event bus** (`src/lib/chat-events.ts`): in-memory bus on
  `globalThis` shared by all route bundles (single-process; swap for Redis
  pub/sub when running multiple instances). New buffered channels
  `inbox:<tenantId>` and `visitor:<tenantId>:<sessionId>` carry monotonic
  event ids and keep the last 2 minutes / 200 events per channel so a
  reconnecting `EventSource` with `Last-Event-ID` catches up without gaps.
  `subscribeChannel` replays missed events in order before attaching the live
  listener. Existing conversation/tenant fan-out APIs are unchanged.
- **Pure helpers** (`src/lib/chat-stream.ts`): SSE framing
  (`encodeSseEvent`, `SSE_HEADERS`, `SSE_HEARTBEAT`), `Last-Event-ID`/`?after=`
  parsing (`parseLastEventId`), restricted-agent visibility filtering
  (`inboxEventVisibleTo`), visitor presence key encoding and active-session
  extraction. `src/lib/chat-presence.ts` gains `activeKeysWithPrefix`.
- **Inbox stream** `GET /api/chat/inbox/stream` (signed-in agent with
  `chat.view`; restricted agents without tenant-scoped visibility only receive
  unassigned or own conversations):
  - `ready` { `unreadCount`, `agentsOnline`, `activeSessions`,
    `restrictToUserId` }
  - `conversation.created` (new widget chat, includes visitor name/email/
    session), `conversation.updated` (assign/status), `message` (lightweight
    preview with `conversationId`, `assigneeId`, author/body), `typing`,
    `agent.updated` (availability changes) and periodic `presence`
    (active visitor sessions). Heartbeat comments keep idle connections alive;
    listeners clean up on abort/cancel.
- **Visitor stream** `GET /api/chat/widget/stream?sessionId=...&tenant=...`
  (public; tenant can be passed as a query param because `EventSource` cannot
  send custom headers; validates the visitor session):
  - `ready` and `status` { `agentsOnline`, `online`, `unavailable` } pushed
    when any agent changes availability (or the workspace is blocked by its
    licence)
  - `engagement` { `message`, `triggerId`, `triggerName`, `pageUrl` } pushed
    when a proactive trigger fires. Each open visitor stream refreshes the
    visitor presence key every 10s.
- **Publish points**: conversation create/assign/status and message creation
  (`src/lib/services/chat.ts`), agent and visitor typing routes,
  `PATCH /api/chat/availability`, `POST /api/chat/widget/engagement`, and
  widget visitor/session routes (presence marks). All publishing is
  best-effort and never breaks the underlying request.
- **Inbox UI** (`src/app/dashboard/chat/chat-inbox.tsx`): subscribes to the
  inbox stream, shows live/reconnecting state, real visitor online/offline
  dots, typing indicator, agent online count, and debounced refetching on
  events with a 15s fallback poll while reconnecting.
- **Widget** (`public/widget.js`): opens the visitor stream at init (before a
  conversation exists) for engagement prompts + agent availability, sends
  `tenant` in stream URLs (existing per-conversation stream route accepts the
  query fallback), ignores duplicate prompts already returned by the signal
  POST, and slows fallback polling to 60s for status.

## Frontend surfacing (batch 2)

The backend above is now exposed in the agent console and admin settings:

- **Agent availability menu** (`src/components/availability-menu.tsx`) in the
  Live Chat inbox and conversation headers. `GET/PATCH /api/chat/availability`
  lets an agent set their own state (`online | away | busy | in_meeting |
  focus`); the service audit (`chat.availability.updated`) records every
  change. Only `online` counts towards the widget's online agents.
- **Engagement triggers manager** at `/dashboard/chat/triggers`
  (`src/components/chat-triggers-manager.tsx`, linked from the inbox header):
  list, create, enable/disable (soft) triggers with per-kind config fields,
  message and priority. Backed by `/api/manage/chat/triggers`.
- **KB co-pilot in the chat composer** (`src/components/chat-window.tsx`):
  typing a draft (3+ chars, debounced) calls
  `/api/manage/chat/copilot?draft=...` and shows up to 3 suggested KB articles
  above the input; "Use article" inserts the article body into the draft for
  the agent to edit and send (never auto-sent). Dismissable per draft.
  The copilot endpoint now also returns each suggestion's `body`.
- **Routing hint preview** in the chat right-hand Actions panel: shows the
  inferred department (same pure rules as conversion), and the conversion
  toast reports the applied `routingHint` from the ticket metadata.
- **Widget settings** under Settings → Live chat (gated by `liveChat`):
  edit title, greeting, offline message, accent colour, theme, position and
  proactive toggle (`PATCH /api/settings { widget }`, audited as
  `settings.widget.updated`), plus a ready-to-paste embed snippet and a link
  to `/widget-demo`.
- **Demo data**: `scripts/seed.ts` now seeds the default widget settings and
  five engagement triggers. `scripts/seed-chat-demo.mjs` idempotently applies
  the same to an existing demo tenant and fills missing visitor-intelligence
  fields (device, browser, location, IP, plan tier, lead score, opportunity,
  source, time on page, scroll depth) so the dossier renders populated.

- `tests/chat-stream.test.ts` (18 unit): SSE framing/escaping, headers and
  heartbeat, `Last-Event-ID` parsing, restricted-agent visibility filtering,
  visitor presence key encoding/listing, existing bus fan-out and buffered
  channel replay (ids, isolation, caps, TTL expiry, cleanup).
- `tests/chat-stream-http.test.ts` (4 live-server tests, opt-in
  `RBAC_E2E=1`): stream auth guards, inbox push of conversation/message/
  typing/availability/presence events, `Last-Event-ID` replay vs live-only
  fresh connections, visitor engagement + availability push and per-session
  isolation.

## Agent side: chat forks and quoted replies

- **Quoted replies**: `POST /api/chat/conversations/[id]/messages` accepts
  `replyToMessageId` (UUID) for the same conversation. The target must belong
  to that conversation/tenant; system entries cannot be quoted, and a
  customer-visible reply may never quote an internal note. Message listings
  and real-time pushes return an enriched `replyTo` preview
  (`id`, `authorName`, `authorType`, `body`, `isInternal`). In the agent
  composer, hover a non-internal message and click Reply to show a quote bar
  with a cancel action; sent replies render the quote block, and the widget
  renders non-internal quotes for the visitor. Pure rules live in
  `src/lib/chat-replies.ts`.
- **Chat forks**: `POST /api/chat/conversations/[id]/fork` with optional
  `{ messageId }` creates a new conversation for the same visitor containing
  the transcript up to and including that message (or the whole transcript
  when omitted), links it via `forked_from_conversation_id` /
  `forked_from_message_id`, assigns it to the acting agent, copies priority
  and offline state, preserves message authors/timestamps/internal flags and
  remaps quoted-reply links onto the copied messages. Permissions: `chat.reply`
  plus access to the source chat. The Chat header has a **Fork** button, each
  message has a hover **Fork from here** action, and forked chats show a
  banner linking back to the original. Audited as `chat.forked`; the inbox
  receives `conversation.created`.
- **Schema**: migration `0025_chat_fork_reply` adds the nullable links
  (`chat_conversations.forked_from_conversation_id`,
  `chat_conversations.forked_from_message_id`,
  `chat_messages.reply_to_message_id`) with indexes; rolling back drops only
  those columns/indexes and leaves conversations/messages intact.
- **Tests**: `tests/chat-replies.test.ts` (8 pure) covers preview building,
  target validation and fork cutoff/remap; `tests/chat-fork-reply-http.test.ts`
  (live, `RBAC_E2E=1`) covers quoted replies end to end, internal-note
  protection, widget visibility, fork-at-message and whole-chat copy, quote
  remapping, RBAC, tenant isolation and audit entries.

## Configuration

```dotenv
FEATURE_LIVE_CHAT="1"     # env force-enable for every tenant
WIDGET_THEME="auto"       # light | dark | auto
WIDGET_POSITION="bottom-right"
```

Note: the SSE bus is in-memory and single-process. For horizontal scaling,
replace the `globalThis` bus in `src/lib/chat-events.ts` with a shared
pub/sub (e.g. Redis) while keeping the same channel/event API.

## Tests

- `tests/chat-engagement.test.ts` (15 unit): all trigger kinds, disabled
  triggers, priority selection, dedupe-skip, config validation, wildcard
  matching, availability states, KB term extraction/scoring/suggestions and
  routing inference.

## Migration & rollback

- Apply: `npm run migrate -- up` (snapshot written to `backups/`).
- Roll back: `npm run migrate -- down 1` (drops only the two new tables).
- Feature rollback: set `FEATURE_LIVE_CHAT=0` or
  `PATCH /api/settings { features: { liveChat: false } }`. Existing
  conversations, triggers and their fire history stay readable.

## Not done yet (Phase 3 vision)

- No per-tenant custom routing rules UI (rules are code constants for now);
  routing is a department hint only, never an individual auto-assignment.
- SSE bus is single-process in-memory (no Redis pub/sub for multi-instance
  deployments yet).
- KB co-pilot is keyword overlap, not an embedding/semantic search or LLM.
- No message retract/edit, message reactions, or co-browsing.
- No A/B testing or analytics funnel for trigger effectiveness.
- No live browser E2E of the widget (API + pure logic are unit-tested).
