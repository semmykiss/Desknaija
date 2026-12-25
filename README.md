# DeskNaija

Multi-tenant customer support platform for support teams: shared ticket queue, customer portal, knowledge base, live chat, call centre, email/messaging channels, workflows, reporting and role-based access control.

This repository contains both applications that make up DeskNaija:

| Folder | Role |
|---|---|
| [`SERVICEDESK/`](SERVICEDESK) | Next.js frontend on port `3000`: pages, components, styles, dashboard, customer portal, owner console, public widget assets, frontend middleware and browser-side helpers. Proxies `/api/*` to the backend. |
| [`desknaija-backend/`](desknaija-backend) | API-only Next.js backend on port `4100`: `/api/*` route handlers, NextAuth, RBAC/authorisation, domain services, Drizzle schema and client, SQL migrations, local database/migrate/seed scripts and backend tests. |

## Repository layout note

The frontend and backend are still in the transitional phase of the repository split. `SERVICEDESK/tsconfig.json` maps `@/lib/*` to `../desknaija-backend/src/lib/*`, so the two folders must remain named `SERVICEDESK` and `desknaija-backend` and sit side by side at the repository root. Keep this layout when cloning.

## Quick start

Requirements: Node.js 20+, npm, and PostgreSQL 14+ or the bundled embedded PGlite server.

1. Install and configure the backend:

```bash
cd desknaija-backend
npm install
cp .env.example .env.local
# Set DATABASE_URL, NEXTAUTH_SECRET, NEXTAUTH_URL and APP_ENCRYPTION_KEY
npm run db:local        # terminal 1: embedded PostgreSQL on 127.0.0.1:5432
npm run migrate -- up   # apply migrations
npm run db:seed         # seed demo data
npm run dev             # terminal 2: API on http://localhost:4100
```

2. Install and run the frontend:

```bash
cd SERVICEDESK
npm install
cp .env.example .env.local
# Set BACKEND_URL=http://127.0.0.1:4100 and the shared auth/database values
npm run dev             # UI on http://localhost:3000
```

See [`SERVICEDESK/README.md`](SERVICEDESK/README.md), [`desknaija-backend/README.md`](desknaija-backend/README.md), and [`SERVICEDESK/docs/`](SERVICEDESK/docs) for configuration, architecture, RBAC, channels, call centre and testing details.

## Security

Environment files (`.env`, `.env.local`), local databases, uploads, backups, dependencies and build output are intentionally ignored. Use the `.env.example` files as templates and never commit real credentials.
