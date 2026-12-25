# DeskNaija Live Chat  -  Zoho SalesIQ Blueprint

This doc maps the ideas behind **Zoho SalesIQ** onto DeskNaija's Live Chat module,
so we can build a "SalesIQ for the Nigerian market" instead of a bare chat box.

SalesIQ in one line: **a website-connected live chat that captures visitor context,
routes conversations to the right agent, engages proactively, and turns every chat
into data (leads, tickets, analytics).**

---

## 1. The SalesIQ idea, decomposed

SalesIQ is not "a chat widget." It is four things stacked together:

| Layer | What SalesIQ does | Why it matters |
|---|---|---|
| **Capture** | Embeds a widget on any site; records every visitor (location, page, device, browsing history) *before* they chat | You know who you're talking to before they say hello |
| **Engage** | Live chat + proactive triggers + chatbots + pre-chat forms | Starts conversations at the right moment, 24/7 |
| **Route & Resolve** | Departments, routing rules, transfer, group chat, canned replies, calls/screenshare | The right human (or bot) solves it fast |
| **Measure** | Chat reports, operator performance, CSAT, lead scoring, CRM handoff | Every chat becomes leads + tickets + insight |

The backend flow is always the same:
**visitor → session → conversation → message → (agent / bot / ticket) → analytics.**
DeskNaija already has the skeleton of this (`chat_visitors`, `chat_conversations`,
`chat_messages`). SalesIQ is what you build *on top* of that skeleton.

---

## 2. Feature parity matrix

Legend: ✅ built · 🟡 partial · ❌ not built

### Capture (visitor intelligence)
| SalesIQ feature | DeskNaija | Notes |
|---|---|---|
| Embeddable website widget | ✅ | `public/widget.js` |
| Visitor session tracking | ✅ | `chat_visitors.session_id` |
| Device / browser / IP / UA | ✅ | captured on widget init |
| **Current page URL + referrer** | ✅ | `metadata.context` (currentUrl, referrer, landingPage, pageTitle) |
| **Browsing activity / page views** | ✅ | `metadata.context.pageViews` (sessionStorage-tracked) |
| **Visitor identity resolution** (known vs anonymous) | 🟡 | name/email optional; no "known customer" link |
| Pre-chat form (name/email before chat) | ❌ | lead capture |

### Engage
| SalesIQ feature | DeskNaija | Notes |
|---|---|---|
| Real-time two-way chat | 🟡 | 4-5s polling + typing; SSE push (inbox + visitor streams) shipped |
| **Typing indicator** | ✅ | both directions, `globalThis` presence registry |
| **Proactive chat triggers** (time on page, specific URL) | ❌ | behavior-based outreach |
| **Chatbot / auto-responses** | ❌ | first-line 24/7 support |
| **Offline messaging** (leave a message when closed) | ✅ | `offline` flag + `/api/chat/widget/status` availability check |
| Business hours / away state | 🟡 | uses agent `availability` field; no configurable hours yet |
| Greeting message | ✅ | widget `data-greeting` |

### Route & Resolve
| SalesIQ feature | DeskNaija | Notes |
|---|---|---|
| Agent inbox (list + detail) | ✅ | `/dashboard/chat` |
| Assign / unassign agent | ✅ | "Assign to me" |
| Resolve / reopen | ✅ | |
| **Departments + routing rules** | ❌ | round-robin / skill-based |
| **Chat transfer + group chat** | ❌ | bring in help |
| Internal notes | ✅ | `is_internal` |
| Canned replies (chat) | 🟡 | ticket canned replies exist; not wired to chat |
| **Chat → ticket conversion** | ✅ | unique DeskNaija strength |
| File / image sharing in chat | ❌ | |
| Voice notes / calls / screenshare | ❌ | ties into Phase 3 Call Center |
| Chat translation | ❌ | |

### Measure
| SalesIQ feature | DeskNaija | Notes |
|---|---|---|
| Unread / open conversation counts | ✅ | |
| **Chat CSAT** (rate this chat) | ✅ | 1–5 stars + comment after resolve; shown in agent header |
| **Email chat transcript** | ❌ | SalesIQ auto-emails transcripts |
| **Chat reports** (volume, first-response, resolution) | ❌ | extend analytics |
| **Operator performance** | ❌ | per-agent chat stats |
| **Lead scoring + CRM handoff** | ❌ | Phase 4+ |

---

## 3. Recommended build order

### Tier 1  -  "SalesIQ feel" (do this next; highest value / effort ratio)
1. **Visitor context panel**: capture `currentUrl`, `referrer`, `landingPage`, page-view
   count in the widget → show in the agent's visitor sidebar. (Big perceived upgrade.)
2. **Real-time via SSE** (Server-Sent Events) to replace 8s polling  -  instant agent replies.
3. **Typing indicator** (both directions).
4. **Offline messaging**: when no agent is online/within hours, widget shows "leave a
   message" → creates a conversation flagged `offline` + emails the transcript.
5. **Chat CSAT**: after resolve, widget prompts 1–5 stars → stored + shown in analytics.

### Tier 2  -  Engagement & routing
6. **Pre-chat form** (optional name/email) for lead capture.
7. **Departments + routing rules** (reuse the teams table; round-robin to online agents).
8. **Proactive chat triggers** (e.g., "visitor on /pricing for 30s → invite to chat").
9. **Canned replies wired into chat** + **chat transfer / group chat**.
10. **File sharing** in chat.

### Tier 3  -  Advanced (SalesIQ differentiators)
11. **Chatbot / auto-responses** (keyword + KB-article based first).
12. **Chat translation**, **voice notes**, **conversation summary** (AI).
13. **Monitoring / whisper mode** for agent training.

### Tier 4  -  Channels & analytics
14. **Messaging channels** (WhatsApp, etc.) → aligns with Phase 4.
15. **Chat reports + operator performance** dashboards.
16. **Lead scoring + CRM handoff.**

---

## 4. What makes DeskNaija different from SalesIQ (keep these)

- **Chat → ticket conversion** is a first-class flow (SalesIQ treats chat and tickets as
  separate products; DeskNaija unifies them). Lean into this.
- **Nigerian-market focus**: Naira pricing, local payment channels (Phase 4), low-bandwidth
  widget, WhatsApp-first (the channel Nigerians actually use).
- **3-in-1**: ticketing + chat + call center in one workspace  -  SalesIQ is chat-only and
  needs Zendesk/Sell for tickets and calls.

---

## 5. Suggested next step

Start with **Tier 1 items 1–3** (visitor context + SSE realtime + typing indicator).
That single batch makes the module *feel* like SalesIQ without a huge rewrite, and it
builds directly on the schema we already have.

---

## 6. Build log

### Batch 1  -  Tier 1 core (DONE ✅)
- **Visitor intelligence**: widget now captures `currentUrl`, `pageTitle`, `referrer`,
  `landingPage`, `pageViews`, `screen`, `language` into `visitor.metadata.context`
  (deep-merged on revisit). Agent sidebar shows a full "Visitor context" panel
  (current page, referrer, landing page, page views, device, location, session).
- **Typing indicators** (both directions): `src/lib/chat-presence.ts`  -  a `globalThis`
  singleton registry (Next.js bundles routes separately, so module-level state is NOT
  shared; `globalThis` is). Widget pings on input (throttled 1.8s); agent sidebar shows
  animated "visitor is typing…"; widget shows animated "agent is typing…".
- **Faster polling**: widget 4s, agent 5s (was 8s).
- **Verified**: `scripts/salesiq-e2e.mjs` 7/7, `scripts/chat-e2e.mjs` 10/10, smoke 14/14,
  production build green.

### Batch 2  -  Offline messaging + Chat CSAT (DONE ✅)
- **Schema**: added `offline`, `csat_rating`, `csat_comment`, `csat_at` to
  `chat_conversations` (raw-SQL migration via `scripts/migrate-chat-csat.mjs`  - 
  `drizzle-kit push` chokes on the team_members composite PK).
- **Offline messaging**: `GET /api/chat/widget/status` reports live agent count; the
  widget shows an "we're offline  -  leave a message" banner when no agents are online
  and flags the conversation `offline`. Agent inbox/header shows an "Offline message" badge.
- **Chat CSAT**: after an agent resolves a chat, the widget shows a 5-star + comment
  prompt → `POST /api/chat/widget/conversations/[id]/csat`. Ratings render as stars in
  the agent header (with the comment as a tooltip).
- **Verified**: `scripts/csat-e2e.mjs` 9/9, salesiq 7/7, chat 10/10, smoke 14/14, build green.

### Remaining Tier 1
- ~~Offline messaging~~ ✅ (Batch 2)
- ~~Chat CSAT~~ ✅ (Batch 2)
- ~~SSE realtime (replace polling)~~ ✅ Tier 3: `/api/chat/inbox/stream`, `/api/chat/widget/stream`, per-conversation stream; slow fallback polling remains as safety net.
- Email transcript on offline messages / resolution.

### Tier 1 is now COMPLETE. Next: Tier 2 (pre-chat forms, departments/routing, proactive triggers, canned replies in chat, transfer/group chat, file sharing).

### Tier 2  -  Routing & proactive triggers (DONE ✅)
- **Per-tenant routing rules** (`chat_routing_rules`, migration `0018_chat_routing`):
  keyword and/or page-URL glob conditions (`any_match`/`all_match`), optional
  department hint + agent group, `round_robin`/`least_loaded` strategy,
  priority ordering, status active/disabled (soft-disable only), audit trail.
- **Round-robin cursors + decision ledger**: `chat_routing_cursors` remembers
  each agent's last assignment per rule so rotation survives restarts;
  `chat_routing_decisions` records who got which chat and why  -  including
  "No rule matched the visitor", "No online agent" and kill-switch cases.
- **Runtime**: new widget conversations are routed best-effort (a routing
  outage never fails conversation creation); the widget response now carries
  the assigned conversation. Online agents = active staff with `online`/null
  availability, optionally narrowed to the rule's group.
- **Management UI** (`/dashboard/chat/routing`, sidebar *Chat Routing*): rule
  builder with conditions, department/group scope, strategy and status, plus
  a recent-decisions panel. Feature flag `chatRouting` (on for signups + demo
  seed) is an instant kill switch: routes 403 and auto-assignment stops.
- **Unmatched chats**: by default a conversation no rule matches stays in the
  shared unassigned queue and the reason is recorded in the decision ledger.
  Admins can opt in to round-robin auto-assignment with the *Auto-assign to an
  online agent* toggle (tenant setting `chatRouting.autoAssignUnmatched`,
  managed through `GET/PATCH /api/manage/chat/routing`).
- **Proactive triggers** were already configurable (5 kinds). Tier 2 makes
  them routing-aware: a matching rule can set the department hint carried into
  chat → ticket conversion.
- **Verified**: `tests/chat-routing.test.ts` 14/14 unit,
  `tests/chat-routing-http.test.ts` 6/6 live, chat E2E 10/10, chat-engagement
  15/15, RBAC + workflows live suites green, build green.

### Batch 3  -  Full widget build + demo page (DONE ✅)
Turned the widget into a complete, production-shaped customer chat and the demo page
into an interactive showcase.

**Widget (`public/widget.js`) now has:**
- **Pre-chat welcome screen**  -  name + email + optional opening question, with
  "Start conversation" / "Continue as guest". Captured details flow to the visitor
  record and conversation (agents see who they're talking to). Returning visitors
  skip pre-chat (name/email remembered in localStorage).
- **Proactive chat invitation**  -  a dismissible bubble appears after ~9s inviting
  the visitor to chat (SalesIQ's signature engagement move).
- **Emoji picker**  -  32-emoji panel in the composer.
- **Polished header**  -  gradient bar, avatar with live online/offline dot, close button.
- **Better messages**  -  author line ("You" / agent name), timestamps, avatar on typing row.
- **Launcher** morphs chat↔close icon; panel + proactive bubble animate in.
- All Tier 1 features retained (visitor context, typing, offline, CSAT, polling).

**Demo page (`/widget-demo`) now has:**
- Interactive **test controls** (client component): open widget, refresh session ID,
  reset to a fresh visitor, link to agent inbox + how-to tips (offline, CSAT, pre-chat, context).
- Feature grid, 3-step "how it works", and a full embed snippet with config options.

**Verified:** widget.js `node --check` clean; pre-chat API flow tested (name/email/context
reach the agent); salesiq 7/7, chat 10/10, csat 9/9, smoke 14/14; build green.