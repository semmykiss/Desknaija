# Phase 3 — Live chat vision (SalesIQ-inspired, original design)

This document tracks the proactive/intelligent live chat uplift. The idea is
inspired by modern customer-engagement platforms; the implementation is an
original DeskNaija design — no vendor code, SDKs or exact UI replication.
Everything is additive, tenant-scoped, feature-flagged (`FEATURE_LIVE_CHAT`)
and audited. No hard deletes.

## Shipped in this batch

### 1. Proactive engagement triggers
- **Migration `0013_phase3_live_chat_vision`** (additive, reversible):
  - `chat_engagement_triggers` — per-tenant rules (`time_on_page`,
    `scroll_depth`, `exit_intent`, `page_views`, `url_match`) with a JSONB
    `config`, invitation `message`, `priority`, and `status`
    (`active`/`disabled`). Soft-disable only.
  - `chat_engagement_fires` — per-visitor dedupe ledger
    (`UNIQUE(trigger_id, visitor_id, page_url)`) so a trigger fires at most
    once per visitor/page.
- **Pure engine** (`src/lib/chat-engagement.ts`): `evaluateTrigger`,
  `selectEngagementTrigger` (lowest priority value wins), `wildcardMatch`,
  `validateTriggerConfig`, `isAvailabilityOnline` — all dependency-free and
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
  focus` (a varchar — no migration). Unset/null counts as online.
- `countOnlineAgents()` treats only available states as online, so the widget
  correctly falls back to offline messaging when everyone is in a meeting or
  focus time.
- `setAgentAvailability()` in the service is audited
  (`chat.availability.updated`).

### 3. CSAT wired end-to-end
- The ChatWindow's post-resolution star prompt now POSTs to
  `POST /api/chat/conversations/[id]/csat` (agent-side, `chat.manage`) and
  persists the rating via `setChatCsat()` — no more TODO.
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

## Configuration

```dotenv
FEATURE_LIVE_CHAT="1"     # env force-enable for every tenant
WIDGET_THEME="auto"       # light | dark | auto
WIDGET_POSITION="bottom-right"
```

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

- No real-time push for engagement prompts — the widget polls the endpoint.
- No per-tenant custom routing rules UI (rules are code constants for now);
  routing is a department hint only, never an individual auto-assignment.
- KB co-pilot is keyword overlap, not an embedding/semantic search or LLM.
- No message retract/edit, message reactions, or co-browsing.
- No A/B testing or analytics funnel for trigger effectiveness.
- No live browser E2E of the widget (API + pure logic are unit-tested).
