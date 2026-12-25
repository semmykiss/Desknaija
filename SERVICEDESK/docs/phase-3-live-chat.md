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
