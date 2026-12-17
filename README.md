# DeskNaija

**One inbox. Every conversation.** A premium, multinational-standard service desk built for African businesses — **ticketing + live chat + call center** in one platform.

> Status: **Phase 1 — Ticketing core** is implemented and runnable. Live Chat and Call Center are scaffolded and land in later phases.

---

## What's implemented (Phase 1)

- **Multi-tenant SaaS foundation** - workspaces, plan, settings, row-level `tenant_id` isolation
- **Auth** - credentials login, JWT sessions, route middleware; deactivated users are rejected immediately
- **Enterprise RBAC (Phase 0)** - tenant > department > group hierarchy, permission catalogue bundled into roles, per-assignment scopes (`own` / `group` / `department` / `tenant`), restricted departments, scoped SLA/canned/automation configuration, logged department transfers, append-only audit log, deactivate-instead-of-delete. See [docs/phase-0-rbac.md](docs/phase-0-rbac.md)
- **Ticketing engine** — create, list, filter, detail, status & priority, assignment, public replies vs internal notes, tags
- **SLA engine** — first-response & resolution targets, Nigerian business-hours aware (Mon–Fri, 09:00–18:00 WAT), on-track / at-risk / breached / met
- **Customer portal** — no-login ticket submission, help-article browsing
- **Knowledge base** — seeded articles, portal surfacing
- **Notifications & audit log** — in-app notifications on new tickets, full audit trail
- **Analytics** — volume, first-response, resolution, SLA compliance
- **Seeded Nigerian demo data** — realistic tickets, customers (Lagos, Kano, Abuja, PH…), macros

## Roadmap

| Phase | Scope | State |
|---|---|---|
| 0 | Foundations, auth, multi-tenancy + enterprise RBAC (departments, groups, scoped permissions) | ✅ |
| 1 | Ticketing core | ✅ |
| 2 | Live chat (widget, realtime inbox, visitor tracking) | ✅ |
| 3 | Call center (Twilio softphone, IVR, recording) | Planned |
| 4 | WhatsApp, USSD/SMS, AI copilot, payments | Planned |
| 5 | Hardening, NDPA compliance, pilot | Planned |

See [docs/gap-matrix.md](docs/gap-matrix.md) for a comparison with Freshdesk, Zendesk and Zoho Desk.

---

## Tech stack

- **Next.js 15** (App Router) · **TypeScript** · **Tailwind CSS** · shadcn-style UI
- **PostgreSQL** + **Drizzle ORM**
- **NextAuth** (credentials/JWT) with RBAC
- **Resend** for email (placeholder), **Twilio** & **Meta WhatsApp** for later phases

---

## Getting started

### 1. Install dependencies

```bash
npm install
```

### 2. Start a database

Pick one:

**Zero-setup embedded Postgres** (great for a quick first run — no Docker needed)
```bash
npm run db:local   # starts an embedded Postgres on 127.0.0.1:5432, keep this terminal open
```
Uses `.env.local`'s `DATABASE_URL` (`postgres://postgres:postgres@127.0.0.1:5432/desknaija`).

**Local Docker**
```bash
docker compose up -d
```

**Or a hosted Postgres** (recommended for production), e.g. [Neon](https://neon.tech) — copy its connection string into `DATABASE_URL`.

### 3. Configure environment

```bash
cp .env.example .env.local
```
Edit `.env.local` and set `DATABASE_URL` (and `NEXTAUTH_SECRET`). Placeholders are fine for the rest.

### 4. Create tables & seed demo data

```bash
npm run migrate -- up   # apply migrations (schema + Phase 0 backfill)
npm run db:seed         # seed the DeskNaija Demo workspace
```

`npm run migrate -- status` shows applied migrations; `-- down` / `-- down N`
roll back; each run takes a JSON snapshot in `backups/` (set `MIGRATE_BACKUP=0`
to skip). New workspaces created through signup get the RBAC structure
automatically.

### 5. Run

```bash
npm run dev
```

Open http://localhost:3000.

**Demo login:** `admin@desknaija.demo` / `password123`

The customer portal lives at http://localhost:3000/portal (no login required).

---

## Project layout

```
src/
  app/
    (auth)/login, signup        # auth screens
    dashboard/                  # agent workspace (sidebar + topbar)
      tickets, tickets/[id], tickets/new
      customers, knowledge, analytics, settings
    portal/                     # customer-facing portal
    api/                        # signup, tickets, ticket reply/patch, portal intake, auth
  components/                   # UI primitives + app components
  lib/
    db/                         # Drizzle schema + client
    auth/                       # NextAuth options, session guards, password
    services/                   # tickets + SLA business logic
  middleware.ts                 # protects /dashboard
scripts/seed.ts                 # demo data
```

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start dev server |
| `npm run build` | Production build |
| `npm run db:generate` | Generate Drizzle migrations |
| `npm run db:push` | Push schema to DB (legacy path; prefer `migrate`) |
| `npm run db:seed` | Seed demo workspace |
| `npm run migrate -- up\|status\|down [N]\|backup` | SQL migrations + ledger + snapshots |
| `npm test` | Unit tests (policy matrix; HTTP suite skipped unless `RBAC_E2E=1`) |
| `npm run test:e2e` | End-to-end smoke scripts against a running dev server |

---

## Notes & conventions

- All tenant-scoped queries filter by `tenantId` — keep this invariant as modules are added.
- SLA calculation lives in `src/lib/services/sla.ts` and is business-hours aware; extend with tenant holiday calendars there.
- The portal currently targets the first workspace for the demo; multi-workspace portal routing (custom domains) is a Phase 2+ item.
- Never commit `.env.local`.
