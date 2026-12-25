# DeskNaija

DeskNaija is a multi-tenant customer support platform for support teams. It combines a shared ticket queue, customer portal, knowledge base, live chat widget, call centre, email and messaging channels, workflows, reporting and role-based access control.

## Requirements

- Node.js 20 or later
- npm
- A running DeskNaija backend (`../desknaija-backend`) on port 4100 and its database

## Repository layout

DeskNaija is split into two repositories:

- **Frontend** (this repository) — Next.js pages, components, styles, dashboard, customer portal, owner console and public widget assets.
- **Backend** (`../desknaija-backend`) — `/api/*` routes, NextAuth, RBAC, domain services, Drizzle schema, migrations, seed scripts and backend tests.

The frontend proxies `/api/*` to the backend process. See [docs/repository-split.md](docs/repository-split.md) for the architecture, ownership boundaries and the phased migration plan.

> **Transition note:** during phase 1, frontend server components still import the backend's `src/lib/*` modules through a tsconfig path (`../desknaija-backend/src/lib/*`) and both processes share the same database. This keeps the app working while server-rendered pages are migrated to backend API calls in later phases.

## Local setup

1. Start the backend first by following `../desknaija-backend/README.md` (database, migrations, demo seed, `npm run dev` on port 4100).

2. In this repository, install dependencies and configure the environment:

```bash
npm install
cp .env.example .env.local
```

Set `NEXTAUTH_SECRET`, `NEXTAUTH_URL` (`http://localhost:3000`) and `BACKEND_URL` (`http://127.0.0.1:4100`). During the transition, server-rendered pages also need the same `DATABASE_URL`, `NEXTAUTH_SECRET` and backend feature variables as the backend — copying the backend `.env.local` and adding `BACKEND_URL` is the simplest option.

3. Start the frontend:

```bash
npm run dev
```

Open http://localhost:3000. Both the frontend (3000) and backend (4100) processes, plus the database, must be running.

Demo accounts:

- Workspace admin: `admin@desknaija.demo` / `password123`
- Platform owner: `owner@desknaija.demo` / `password123` at http://localhost:3000/owner/login
- Customer portal: http://localhost:3000/portal
- Widget demo: http://localhost:3000/widget-demo

## Configuration

All configuration lives in `.env.local`. See `.env.example` for the full list and comments.

Core frontend variables:

| Variable | Purpose |
|---|---|
| `BACKEND_URL` | Base URL of the backend process (default `http://127.0.0.1:4100`); `/api/*` is proxied here |
| `NEXTAUTH_URL` | Public base URL of the app (`http://localhost:3000` locally) |
| `NEXTAUTH_SECRET` | Must match the backend session secret |
| `NEXT_PUBLIC_CHAT_WIDGET_KEY` | Public chat widget key |

During phase 1 the frontend's server components still read backend data directly, so copy the backend `.env.local` (including `DATABASE_URL`, `APP_ENCRYPTION_KEY`, feature flags, channel and integration credentials) and add `BACKEND_URL`. Once server pages are migrated to API calls in later phases, those backend-only variables move out of this repository. See `../desknaija-backend/.env.example` for the full backend variable list.

## Deployment

1. Deploy the backend first (`../desknaija-backend`): run migrations, configure backend secrets and channel integrations, and expose its API.
2. In this repository, set `BACKEND_URL` to the backend origin, plus `NEXTAUTH_URL` and `NEXTAUTH_SECRET` (same secret as the backend). During phase 1 also set the shared backend variables from `.env.example`.
3. Build and start the frontend:

```bash
npm run build
npm start
```

The build uses `.next-build` so it can run while a development server is using `.next`.

When the platform console is enabled, configure wildcard DNS for `*.<PLATFORM_ROOT_DOMAIN>` so each workspace is served on its own subdomain. Terminate TLS at the proxy and forward the original host header.

Point `NEXTAUTH_URL`, any provider callback URLs and the cron endpoints at the public HTTPS domain (the frontend proxies `/api/*` to the backend, so the public origin serves both UI and API).

## Tests

Backend unit and HTTP tests live in `../desknaija-backend` (`npm test` there). This repository keeps the scripted browser-level checks:

```bash
npm run test:e2e
```

`npm run test:e2e` runs the smoke and chat/call-centre scripts against a running frontend on port 3000 (with the backend on 4100). Run `npm run build` as the type/build check for this repository.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the frontend development server on port 3000 |
| `npm run build` | Production build |
| `npm start` | Start the production build |
| `npm run test:e2e` | Run end-to-end browser scripts against a running app |

Database, migration, seed and backend test commands live in `../desknaija-backend`.

## Project layout

```
src/
  app/
    (auth)/                 login, signup, password reset
    dashboard/              workspace UI (tickets, chat, calls, settings, ...)
    portal/                 customer portal and knowledge base
    owner/                  platform owner console
  components/               UI primitives and feature components
  types/                    frontend type declarations
  middleware.ts             session-cookie gate for /dashboard
scripts/                    end-to-end browser checks
docs/                       product and architecture documentation
```

Backend code (`/api/*` routes, `src/lib`, migrations, seeds and tests) lives in `../desknaija-backend` and is imported through the `@/lib/*` tsconfig path during phase 1.

## Known limitations

- Embedded Postgres and the in-process rate limiter and chat presence store are intended for single-instance local development. Use managed Postgres and a shared store when running more than one app instance.
- Billing uses the bundled deterministic mock payment provider. A live payment provider adapter (Paystack, Flutterwave or another PSP) still needs to be implemented in `../desknaija-backend/src/lib/billing-provider.ts`.
- The AI copilot falls back to a deterministic mock provider when `AI_API_KEY` is unset or still a placeholder.
- Virus scanning for ticket attachments runs `ATTACHMENT_AV_COMMAND` when set. Without it, the development stub accepts uploads and records that no scanner was configured.
- Microsoft Graph, WhatsApp, Teams and Twilio integrations require public webhook URLs and provider credentials to receive live traffic.
- The email sending path falls back to logging when no email provider key is configured, so password reset and notification emails are not delivered until a provider is set.
- Workspace subdomains depend on wildcard DNS and proxy forwarding of the original host. Plain localhost and IP hosts keep the single-workspace development fallback.
