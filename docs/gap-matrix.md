# DeskNaija vs Freshdesk / Zendesk / Zoho Desk — gap matrix

This matrix compares DeskNaija's Phase 1 scope against the three leading
multi‑tenant support platforms (Freshdesk, Zendesk, Zoho Desk) and against
the project roadmap.

Legend: ✅ = implemented in DeskNaija Phase 1 · ◑ = partially implemented ·
❌ = not implemented (roadmap Phase 2+)

## Feature matrix

| Feature | DeskNaija Phase 1 | Freshdesk | Zendesk | Zoho Desk |
|---|---|---|---|---|
| Ticketing (create, list, filter, detail, status/priority/type, assign, tags, follow‑ups) | ✅ | Ticketing | Support | Tickets |
| SLA policies (first‑response & resolution targets, business hours, holidays, pause on pending, stored SLA status) | ✅ | SLA policies | SLA policies | SLA policies |
| Automation rules (event triggers, actions: assign, tag, reply, escalate…) | ✅ | Automations (playbooks) | Triggers & automations | Blueprints / automations |
| Canned replies | ✅ | Canned responses | Macros | Macros |
| Macros (multi‑step actions on a ticket) | ✅ | — (via playbook actions) | Macros | Macros |
| Knowledge base (articles, drafts, slug, view counts) | ✅ | Knowledge base | Guide | Knowledge base |
| Teams, agents, assignments, role gating (owner/admin/agent) | ✅ (superseded by Phase 0 RBAC) | Teams, agents | Groups, agents | Teams, agents |
| Departments → groups hierarchy (tenant > department > group) | ✅ Phase 0 | — (department add‑on) | Organizations/groups | Departments |
| Permission‑based RBAC with scopes (own/group/department/tenant), deny by default | ✅ Phase 0 | Roles & permissions | Roles (per‑product) | Roles & rules |
| Restricted departments (member‑only visibility, requester excluded) | ✅ Phase 0 | — | — | — |
| Transfers between departments/groups, logged (`ticket_transfers` + audit) | ✅ Phase 0 | — | — | — |
| Scoped configuration (SLA/canned/macro/automation per department/group) | ✅ Phase 0 | SLA per brand | Triggers per group | Rules |
| Deactivate‑instead‑of‑delete for members/groups/departments with history | ✅ Phase 0 | — | — | — |
| Append‑only audit log (DB trigger) | ✅ Phase 0 | Audit log | Audit (Enterprise) | Audit trail |
| Invites (accept‑by‑token signup, role + scope captured) | ✅ | — | — | — |
| Customer portal (track by email/number, public replies, reply forms, KB surf) | ✅ | Customer portal | Customer portal | Portal |
| CSAT surveys (rating + comment via token link) | ✅ | CSAT | CSAT | CSAT |
| Inbound email channel (via Resend placeholder, logged to `emailLog`) | ◑ (provider is a placeholder) | Email channel | Email channel | Email channel |
| Live chat | ❌ | Live chat | Chat | Chat |
| Call center / softphone / IVR | ❌ | — | — | — |
| WhatsApp / USSD / SMS channels | ❌ | — | — | — |
| Merge (combine duplicate tickets) | ❌ | Merge | Merge | Merge |
| Attachments (file upload on messages/tickets) | ❌ | Attachments | Attachments | Attachments |
| Two‑factor authentication (2FA) | ❌ | 2FA | 2FA | 2FA |
| Single sign‑on (SAML/OIDC) | ❌ | SSO | SSO | SSO |
| Time tracking for agents | ❌ | Time tracking | — | — |
| Webhooks / marketplace apps | ❌ | Webhooks, marketplace | Webhooks, marketplace | Marketplace |
| Custom fields / field values | ❌ | Custom fields | Custom fields | Custom fields |
| Reporting & dashboards (volume, SLA compliance, CSAT distribution) | ✅ | Analytics & reporting | Analytics & reporting | Analytics |
| Audit log (now append‑only with DB trigger, Phase 0) | ✅ | Audit log | Audit log | Audit log |

## Roadmap alignment

| Roadmap phase | DeskNaija scope | Status |
|---|---|---|
| 0 — Foundations, auth, multi‑tenancy, design system + enterprise RBAC | Departments/groups hierarchy, permission catalogue, scoped role assignments, restricted departments, audit trigger, migrations + backfill | ✅ (see [docs/phase-0-rbac.md](phase-0-rbac.md)) |
| 1 — Ticketing core | SLA, automations, canned replies, macros, KB, agents/teams/invites, portal tracking/replies/CSAT, inbound email, settings, analytics | ✅ |
| 2 — Live chat (widget, realtime inbox, visitor tracking) | Live chat, visitor tracking, chat inbox | Next |
| 3 — Call center (Twilio softphone, IVR, recording) | Call center, softphone, IVR, call recording | Planned |
| 4 — WhatsApp, USSD/SMS, AI copilot, payments | WhatsApp/USSD/SMS channels, AI copilot, payment methods | Planned |
| 5 — Hardening, NDPA compliance, pilot | 2FA, SSO, attachments, merge, webhooks, custom fields, time tracking, real inbound email provider, compliance | Planned |

## Deliberate Phase 1 exclusions (documented gaps)

These are intentionally out of scope for Phase 1 and tracked in the roadmap:

- **Merge** of duplicate tickets.
- **Attachments** on messages/tickets.
- **2FA / SSO**.
- **Agent time tracking**.
- **Real inbound email provider** (Resend key is a placeholder; inbound email endpoint validates a shared secret and creates tickets, but no provider integration yet).
- **Live chat / call center** (Phases 2–3).
- **WhatsApp / USSD / SMS** (Phase 4).
- **Webhooks / marketplace**.
- **Custom fields**.

Engineering notes:

- The embedded local database (`npm run db:local`, PGlite socket server) only
  accepts a single connection, so the app DB client is capped at
  `max: 1` (`src/lib/db/index.ts`). Concurrent queries are serialized by the
  postgres.js pool instead of opening extra sockets.
- The analytics page uses `::timestamptz` casts for interpolated timestamps
  because raw `sql` chunks cannot serialize `Date` parameters for PGlite.
