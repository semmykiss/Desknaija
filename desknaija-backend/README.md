# DeskNaija Backend

Backend API, authentication, data layer and database tooling for DeskNaija.

This repository is one half of a two-repository split:

- **`desknaija-backend`** (this repo) — Next.js API routes, NextAuth, RBAC, domain services, Drizzle schema, migrations, seed scripts and backend tests.
- **`desknaija-frontend`** (sibling directory, currently `../SERVICEDESK`) — Next.js pages, components, styles, customer portal, dashboard and public widget assets.

## Requirements

- Node.js 20 or later
- PostgreSQL 14 or later, or the bundled embedded PGlite server for local development
- npm

## Local setup

1. Install dependencies:

```bash
npm install
```

2. Configure the environment:

```bash
cp .env.example .env.local
```

Set at least `DATABASE_URL`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL` (the public frontend origin, e.g. `http://localhost:3000`) and `APP_ENCRYPTION_KEY`. Placeholder values are enough for local development.

3. Start a database. Either run the embedded Postgres in its own terminal:

```bash
npm run db:local
```

The embedded server accepts multiple connections (default 20, override with `PGLITE_MAX_CONNECTIONS`) so the frontend and backend dev servers can both use the single embedded database.

Or start Docker Postgres:

```bash
docker compose up -d
```

Hosted Postgres (Neon, Supabase, Railway or similar) also works. Point `DATABASE_URL` at the instance.

4. Apply the schema, migrations and demo data:

```bash
npx drizzle-kit push
npm run migrate -- up
npm run db:seed
```

`npm run migrate -- status` lists applied migrations. `npm run migrate -- down` and `npm run migrate -- down 2` roll back. Each migration run writes a snapshot to `backups/` unless `MIGRATE_BACKUP=0` is set.

5. Start the API server:

```bash
npm run dev
```

The backend listens on **http://localhost:4100** by default. The frontend proxies `/api/*` to this process, so browser-facing requests still use the frontend origin (`http://localhost:3000`).

Health checks:

- `GET http://localhost:4100/` — service metadata
- `GET http://localhost:4100/api/health` — health probe
- `GET http://localhost:3000/api/health` — same probe through the frontend proxy

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the API server on port 4100 (Turbopack) |
| `npm run dev:webpack` | Start the API server on port 4100 (webpack) |
| `npm run build` | Production build (writes to `.next-build`) |
| `npm start` | Start the production build on port 4100 |
| `npm run db:local` | Start embedded Postgres on 127.0.0.1:5432 |
| `npm run db:generate` | Generate Drizzle migration files |
| `npm run db:push` | Push the Drizzle schema to the database |
| `npm run migrate -- up\|status\|down [N]` | Apply, inspect or roll back migrations |
| `npm run db:seed` | Seed the demo workspace |
| `npm test` | Run unit and HTTP tests with Vitest |

## Project layout

```
src/
  app/
    api/                    REST endpoints, webhooks, cron jobs, NextAuth
    route.ts                Service metadata for GET /
  lib/
    db/                     Drizzle schema and client
    auth/, authz/           NextAuth options, sessions, RBAC
    services/               ticket, SLA, chat, billing, platform services
    ai/, api/, scim/, ...   feature modules
migrations/                 SQL up/down migrations
scripts/                    local DB, migrations, seed, build wrapper
tests/                      Vitest suites (unit + live HTTP)
uploads/                    Local attachment storage (ignored by git)
backups/                    Logical DB snapshots (ignored by git)
```

## Repository split status

This is **phase 1** of an incremental split. The backend is already a separate repository and a separately running process, and it owns all `/api/*` routes, auth, the data layer, migrations and seed tooling.

During the transition, frontend server components still import backend modules from `src/lib/*` directly (resolved through a tsconfig path and `externalDir` in the frontend) so pages keep rendering while the API is extracted. Later phases will convert those pages to call the backend API and remove the direct source import and shared database credentials from the frontend.
