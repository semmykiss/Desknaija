# DeskNaija vs Freshdesk / Zendesk / Zoho Desk — gap matrix

This matrix compares DeskNaija's Phase 1 scope against the three leading
multi‑tenant support platforms (Freshdesk, Zendesk, Zoho Desk) and against
the project roadmap.

Legend: ✅ = implemented (Phase 0 / ticketing core / live chat / Phase 1‑F
foundations uplift) · ◑ = partially implemented · ❌ = not implemented (later
roadmap phase). See [docs/phase-0-rbac.md](phase-0-rbac.md) and
[docs/phase-1-foundations.md](phase-1-foundations.md).

## Feature matrix

| Feature | DeskNaija | Freshdesk | Zendesk | Zoho Desk |
|---|---|---|---|---|
| Ticketing (create, list, filter, detail, status/priority/type, assign, tags, follow‑ups) | ✅ | Ticketing | Support | Tickets |
| SLA policies (first‑response & resolution targets, business hours, holidays, pause on pending, stored SLA status) | ✅ | SLA policies | SLA policies | SLA policies |
| SLA multi‑policy precedence (group > department > tenant) + at‑risk warnings + breach escalation | ✅ 1‑F | SLA per brand | SLA per group | Rules |
| Automation rules (event triggers incl. `sla.at_risk`/`sla.breached`, actions: assign, tag, reply…) | ✅ | Automations (playbooks) | Triggers & automations | Blueprints / automations |
| Canned replies | ✅ | Canned responses | Macros | Macros |
| Macros (multi‑step actions on a ticket) | ✅ | — (via playbook actions) | Macros | Macros |
| Knowledge base (articles, drafts, slug, view counts, categories) | ✅ (categories 1‑F) | Knowledge base | Guide | Knowledge base |
| Teams, agents, assignments, role gating (owner/admin/agent) | ✅ (superseded by Phase 0 RBAC) | Teams, agents | Groups, agents | Teams, agents |
| Departments → groups hierarchy (tenant > department > group) | ✅ Phase 0 | — (department add‑on) | Organizations/groups | Departments |
| Permission‑based RBAC with scopes (own/group/department/tenant), deny by default | ✅ Phase 0 | Roles & permissions | Roles (per‑product) | Roles & rules |
| Restricted departments (member‑only visibility, requester excluded) | ✅ Phase 0 | — | — | — |
| Transfers between departments/groups, logged (`ticket_transfers` + audit) | ✅ Phase 0 | — | — | — |
| Scoped configuration (SLA/canned/macro/automation per department/group) | ✅ Phase 0 | SLA per brand | Triggers per group | Rules |
| Deactivate‑instead‑of‑delete for members/groups/departments with history | ✅ Phase 0 | — | — | — |
| Append‑only audit log (DB trigger) + login/SSO/MFA auditing | ✅ (login audit 1‑F) | Audit log | Audit (Enterprise) | Audit trail |
| Invites (accept‑by‑token signup, role + scope captured) | ✅ | — | — | — |
| Customer portal (multi-tenant branding, ticket intake, tracking, replies/reopen, attachments, CSAT, KB surf, service catalogue) | ✅ (services 1‑F, portal 2k) | Customer portal | Customer portal | Portal |
| Customer records (contacts, ticket counts, chat visitor intelligence, search, audited contact editing via `customer.edit`) | ✅ | Contacts | Contacts / Users | Contacts |
| CSAT surveys (rating + comment via token link) | ✅ | CSAT | CSAT | CSAT |
| Inbound email channel (Microsoft Graph mailbox delta sync or provider-agnostic forwarding webhook with per-connection secret → threaded tickets; Resend/stub fallback) | ✅ 2‑F (Graph 2a, inbound webhook 2i) | Email channel | Email channel | Email channel |
| Outbound email via tenant mailbox (Graph sendMail, threaded replies) | ✅ 2-F | Email channel | Email channel | Email channel |
| Workspace email settings (sender name/address, support email + Reply-To, notification switches, test email, outbox) | ✅ 2j | Email settings / Reply-To / test email | Support address & triggers | Email settings |
| Live chat | ✅ | Live chat | Chat | Chat |
| Call center / softphone / IVR | ✅ 3-CC (numbers, IVR, consented recording, ticket/chat unified; no softphone) | — | — | — |
| WhatsApp / USSD / SMS channels | ❌ | — | — | — |
| Merge (combine duplicate tickets) | ✅ 1‑F | Merge | Merge | Merge |
| Parent/child tickets + duplicate detection on create | ✅ 1‑F | Merge/duplicates | — | — |
| Attachments (file upload on tickets, virus‑scan gate, soft delete) | ✅ 1‑F | Attachments | Attachments | Attachments |
| Two‑factor authentication (TOTP MFA, optional) | ✅ 1‑F | 2FA | 2FA | 2FA |
| Single sign‑on (Entra ID / OIDC) | ✅ 1‑F (Entra OIDC; SAML later) | SSO | SSO | SSO |
| Time tracking for agents | ❌ | Time tracking | — | — |
| Webhooks / marketplace apps | ✅ 2‑F (webhooks; no marketplace) | Webhooks, marketplace | Webhooks, marketplace | Marketplace |
| Custom fields / field values + editable ticket types | ✅ 1‑F | Custom fields | Custom fields | Custom fields |
| Shared queues (department‑scoped saved views) | ✅ 1‑F | Views | Views | Views |
| Service catalogue (portal‑facing, tickets tagged by service) | ✅ 1‑F | — | — | — |
| Reporting & dashboards (volume, SLA compliance, CSAT distribution) | ✅ | Analytics & reporting | Analytics & reporting | Analytics |
| Cross‑tenant isolation test matrix | ✅ 1‑F | — | — | — |

## Roadmap alignment

| Roadmap phase | DeskNaija scope | Status |
|---|---|---|
| 0 — Foundations, auth, multi‑tenancy, design system + enterprise RBAC | Departments/groups hierarchy, permission catalogue, scoped role assignments, restricted departments, audit trigger, migrations + backfill | ✅ (see [docs/phase-0-rbac.md](phase-0-rbac.md)) |
| 1 — Ticketing core | SLA, automations, canned replies, macros, KB, agents/teams/invites, portal tracking/replies/CSAT, inbound email, settings, analytics | ✅ |
| 2 — Live chat (widget, realtime inbox, visitor tracking) | Live chat, visitor tracking, chat inbox | ✅ |
| 1‑F — Enterprise foundations uplift | SLA monitor (warnings/escalation), ticket types + custom fields, attachments + AV, merge/parent‑child/duplicates, shared queues, Entra SSO + TOTP MFA, service catalogue + KB categories, login auditing, isolation matrix | ✅ (see [docs/phase-1-foundations.md](phase-1-foundations.md)) |
| 2‑F — Channels & M365 uplift | Microsoft Graph email channel (encrypted credentials, inbound delta sync, threaded outbound), provider-agnostic inbound email webhook, signed webhooks, REST API, WhatsApp Cloud API, Teams, SCIM, workflow builder, import/export | In progress (2a ✅, 2b ✅, 2c ✅, 2d ✅, 2e ✅, 2i ✅, 2j ✅, 2k ✅) |
| 3 — Call center (Twilio softphone, IVR, recording) | Call center, softphone, IVR, call recording | In progress (3-CC: Twilio Voice, IVR, consented recording done; softphone planned) |
| 4 — WhatsApp, USSD/SMS, AI copilot, payments | WhatsApp/USSD/SMS channels, AI copilot, payment methods | Planned |
| 5 — Hardening, NDPA compliance, pilot | Signed webhooks, time tracking, rate limiting, SAML, compliance | Planned |

## Remaining documented gaps (after Phase 1‑F)

Still intentionally out of scope and tracked in the roadmap:

- **Agent time tracking**.
- **Native inbound email provider webhooks** - delivery via Microsoft Graph (2a) and a provider-agnostic forwarding webhook (2i) shipped; direct Postmark/Mailgun/Resend signature verification and inbound attachments remain roadmap.
- **Call center** (Phase 3) and **WhatsApp / USSD / SMS** (Phase 4).
- **Webhook marketplace / app directory** (outbound webhooks shipped in 2b; no third-party app marketplace).
- **SAML** (Entra OIDC shipped in 1‑F; SAML stays a later identity item).
- **Entra role/group mapping** (app roles → RBAC roles, SCIM groups → app groups) — deferred identity workstream, as agreed in Phase 0.

Engineering notes:

- The embedded local database (`npm run db:local`, PGlite socket server) only
  accepts a single connection, so the app DB client is capped at
  `max: 1` (`src/lib/db/index.ts`). Concurrent queries are serialized by the
  postgres.js pool instead of opening extra sockets.
- The analytics page uses `::timestamptz` casts for interpolated timestamps
  because raw `sql` chunks cannot serialize `Date` parameters for PGlite.
