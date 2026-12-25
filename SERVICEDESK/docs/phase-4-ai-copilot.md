# AI copilot (Phase 4-A)

DeskNaija's AI copilot helps support agents answer faster without ever sending
anything on their behalf. Every suggestion is grounded in the workspace's own
published knowledge-base articles plus the ticket or live-chat transcript, and
is returned to the agent UI for review, editing and manual insertion.

The module is dark by default at the tenant level (`aiCopilot` feature flag),
permission-gated (`ai.use`), tenant-scoped and audited. A deterministic **mock
provider** is the default when no live provider key is configured, so local
development, demos and tests work offline.

## Scope

- **Ticket reply drafting** - pick a tone (`friendly | concise | formal`) and
  optional instruction; get a draft grounded in the ticket transcript and
  matching KB articles, with source citations. Insert/append into the reply
  composer; the agent still presses Send.
- **Ticket summaries** - concise summary, suggested next step and risk
  (`low | medium | high`) parsed from a labelled response, with sources.
- **Live-chat drafting** - improve the agent's in-progress message or draft one
  from scratch, grounded in the conversation transcript and KB. Inserts into
  the chat input; the agent still sends manually.
- **KB answers** - answer an agent's question using only the tenant's
  published KB articles. If nothing matches, returns `found: false` and a
  plain "could not find" answer without calling a provider.
- **Safety rails** - inbound text is redacted (bearer tokens, API keys,
  `password=...`, card-like numbers) and clamped before it leaves the app;
  prompts treat ticket/chat/KB content as untrusted data; internal notes are
  included for context but the prompt forbids quoting them in customer drafts.

Nothing is auto-sent, auto-replied or persisted as a ticket message/chat
message by any copilot endpoint.

## HTTP API

All routes require an authenticated session with `ai.use` **and** the tenant
`aiCopilot` flag enabled. When the flag is off the module is dark (404).
Request bodies are validated strictly with zod.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/ai/status` | Availability, safe provider metadata (`provider`, `model`, `mode`), capabilities and rate-limit window. Never returns keys. |
| POST | `/api/ai/ticket/[id]/reply` | Draft a ticket reply. Body: `{ tone?, instruction? }`. Requires ticket access with `ticket.reply`. |
| POST | `/api/ai/ticket/[id]/summary` | Summarise a ticket. Requires ticket access with `ticket.view`. |
| POST | `/api/ai/chat/[id]/reply` | Draft/improve a live-chat reply. Body: `{ draft?, instruction?, tone? }`. Requires `chat.reply` and conversation access. |
| POST | `/api/ai/kb/answer` | Answer a question from published KB. Body: `{ question }` (3-800 chars). Requires `kb.view` in addition to `ai.use`. |

Ticket access respects department/group scope and restricted departments; a
ticket or conversation outside the actor's scope returns 404. Cross-tenant
lookups always return 404. Invalid ids return 404; invalid bodies return 400.

Example:

```bash
curl -X POST http://localhost:3001/api/ai/ticket/<ticket-id>/reply \
  -H 'content-type: application/json' \
  -H 'cookie: <session-cookie>' \
  -d '{"tone":"formal","instruction":"Mention the 3-5 day bank timeline"}'
```

Response includes `draft`, `tone`, `sources` (`id`, `title`, `slug`,
`excerpt`), `provider`, `model`, `mode` (`mock | live`), `usage` and
`latencyMs`.

## Providers

Configuration is read from environment variables (see `.env.example`):

| Variable | Default | Notes |
|---|---|---|
| `AI_PROVIDER` | `mock` | `openai`, `anthropic`, `ollama` or `mock` |
| `AI_API_KEY` | - | Required for OpenAI/Anthropic; placeholder values force mock |
| `AI_MODEL` | per-provider | OpenAI `gpt-4o-mini`, Anthropic `claude-3-5-haiku-latest`, Ollama `llama3.1`, mock `desknaija-copilot-mock` |
| `AI_BASE_URL` | per-provider | Override base URL (e.g. OpenAI-compatible gateway); trailing slashes trimmed |
| `AI_TIMEOUT_MS` | `20000` | Clamped to 1000-60000 ms |
| `AI_RATE_LIMIT` | `30` | Requests per user, per task, per 5-minute window (1-500) |

- **OpenAI** - `POST {base}/chat/completions` with bearer auth.
- **Anthropic** - `POST {base}/v1/messages` with `x-api-key` and
  `anthropic-version`; system prompt is sent separately.
- **Ollama** - `POST {base}/api/chat`, non-streaming; needs no API key.
- **Mock** - deterministic local templates built from the same grounded
  context (KB match, tone, instruction). No network call.

Provider transport errors, empty completions and timeouts surface as HTTP 502
with a friendly message. Every completion stores token usage when the provider
reports it.

## Grounding pipeline

1. **KB retrieval** - load up to 200 published articles for the tenant only,
   score them against a query built from the ticket subject + recent customer
   messages (plus instruction), or the chat draft + last visitor message +
   subject, using the shared keyword scorer in `src/lib/chat-copilot.ts`. Top
   3-4 articles are included with redacted, clamped bodies.
2. **Prompt assembly** (`src/lib/ai/prompts.ts`) - system guardrails plus a
   user block containing ticket/chat metadata, the last 12 ticket messages or
   20 chat messages (with overflow trimming), matched KB articles and agent
   instructions. All untrusted text is redacted/clamped.
3. **Completion** (`src/lib/ai/provider.ts`) - live provider call or mock
   fallback.
4. **Post-processing** - summary responses parsed into `summary`, `nextAction`
   and `risk`; sources reduced to safe public metadata (id/title/slug/excerpt).

## Data model & privacy (migration `0021_ai_copilot`)

- New table `ai_interactions` records **metadata only** for each copilot
  attempt: tenant, user, kind (`ticket_reply | ticket_summary | chat_reply |
  kb_answer`), optional entity type/id, provider, model, status
  (`succeeded | failed`), error text, latency, prompt/completion token counts,
  source count and source ids. Prompts, drafts, transcripts and KB bodies are
  never stored.
- New permission `ai.use` granted by migration to existing system roles that
  draft/answer tickets: `tenant_admin`, `department_manager`,
  `group_supervisor`, `agent`. `auditor` and requester roles do not receive it.
  New tenants receive it through `ROLE_DEFS`.
- The `aiCopilot` feature flag (`FEATURE_AI_COPILOT` env override) is
  included in the trial seed/signup settings and in Pro/Enterprise plan
  features, not Starter. It is toggled per workspace in Settings → Features.
- Audit actions written through the append-only audit log:
  `ai.reply_suggested`, `ai.ticket_summarized`, `ai.chat_draft`,
  `ai.kb_answer`. Details include ticket number/kind, provider, model, source
  ids and latency - never draft text.
- Migration is additive and reversible (`0021_ai_copilot.up.sql` /
  `.down.sql`).

## Rate limiting

Fixed-window in-process limiter keyed by `tenant:user:task` (default 30
requests per 5 minutes; configured by `AI_RATE_LIMIT`). Excess requests return
HTTP 429 with the approximate wait time. The limiter resets when the server
restarts and is intended as a light guard; distributed enforcement can move to
a shared store later.

## UI

- **Ticket detail** (`src/components/ticket-detail.tsx`) - when the workspace
  flag is on and the actor has `ai.use` + ticket reply access, a **AI assist**
  toggle appears on the public reply composer. The panel offers tone and
  instruction inputs, **Draft reply** (preview with KB source chips, Insert /
  Append / Dismiss) and **Summarize ticket** (summary, next step, risk,
  sources).
- **Chat window** (`src/components/chat-window.tsx`) - when enabled, a sparkle
  button next to Send drafts from the current input + conversation; the draft
  preview can be inserted into the input or dismissed. Existing keyword
  chat-copilot suggestions remain unchanged.
- When disabled, both surfaces hide the copilot controls entirely.

## Tests

- `tests/ai-copilot.test.ts` (pure): provider config resolution and
  placeholder fallback, OpenAI/Anthropic/Ollama transport parsing, error/abort
  mapping, redaction, clamping/instruction sanitising, KB matching, prompt
  grounding and guardrails, deterministic mock replies/summaries/KB answers,
  summary parsing, rate limiter, feature flag and role grants.
- `tests/ai-copilot-http.test.ts` (live): status metadata/no secrets, ticket
  draft + no auto-send, validation, summary, chat draft + no auto-send, KB
  answers incl. unpublished exclusion, RBAC (auditor 403, agent 200),
  restricted-department scope, cross-tenant isolation, audit entries with no
  draft content, and the per-tenant kill switch (404 when off, restore when
  on). Run with:

```bash
RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/ai-copilot-http.test.ts
```

## Production notes

- The shipped provider defaults to the deterministic mock. Set `AI_PROVIDER`
  and a real `AI_API_KEY` (and optionally `AI_MODEL` / `AI_BASE_URL`) to use a
  live model; no code changes are needed.
- The rate limiter and run store are in-process. For multi-instance
  deployments, move the limiter to a shared store (Redis/Postgres) and review
  provider data-residency/DPA requirements before sending customer text to a
  third-party model.
- Redaction is best-effort pattern matching; agents should still avoid pasting
  secrets into tickets and chats.
