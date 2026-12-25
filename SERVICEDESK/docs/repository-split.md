# Frontend / backend repository split

DeskNaija is being split into two repositories so the UI and the API/data layer can be maintained, released and deployed independently. The split is **incremental**: the app keeps running after every phase.

| Repository | Path (local) | Owns |
|---|---|---|
| `desknaija-frontend` | `C:\dev\SERVICEDESK` | Next.js pages, components, styles, dashboard, customer portal, owner console, public widget assets, frontend middleware, browser-side helpers, end-to-end browser scripts |
| `desknaija-backend` | `C:\dev\desknaija-backend` | `/api/*` route handlers, NextAuth options and callbacks, RBAC/authorisation, domain services, Drizzle schema and client, SQL migrations, local DB / migrate / seed scripts, backend unit and HTTP tests |

## Runtime topology (phase 1)

```
browser ──► http://localhost:3000  (desknaija-frontend)
              │  pages, components, /api/* rewritten to BACKEND_URL
              │
              ├─ proxy /api/:path* ──► http://127.0.0.1:4100  (desknaija-backend)
              │                            /api/* handlers, NextAuth, services
              │
              └─ server components ──► ../desknaija-backend/src/lib/*  (temporary direct import)
                                           │
                                           ▼
                                   PostgreSQL 127.0.0.1:5432
```

- The **backend** is an API-only Next.js app. It has no UI routes: `GET /` returns service metadata and `GET /api/health` is a health probe. It listens on port `4100`.
- The **frontend** keeps the existing public origin (`http://localhost:3000`). `next.config.ts` rewrites `/api/:path*` to `BACKEND_URL` so cookies, NextAuth callbacks, webhooks, SSE and client fetches all keep working against the same origin. Auth cookies are issued by the backend through the proxy, so no cross-origin cookie configuration is required in phase 1.
- Both processes currently share one database and the same `NEXTAUTH_SECRET`.
- The local embedded Postgres (`npm run db:local` in the backend repo) accepts multiple connections (`PGLITE_MAX_CONNECTIONS`, default 20) so both processes can connect.

## Transitional coupling (to be removed in later phases)

During phase 1, frontend server components still import data/services directly from the backend source tree instead of calling the API:

- `tsconfig.json` maps `@/lib/*` to `../desknaija-backend/src/lib/*`.
- `next.config.ts` sets `turbopack.root` to the parent directory, enables `experimental.externalDir`, and adds a webpack alias for `@/lib`.
- The frontend `.env.local` therefore still contains the shared `DATABASE_URL` and backend feature variables in addition to `BACKEND_URL`.

This is intentional: it lets all 49 pages keep rendering without a big-bang rewrite. It does mean the frontend build currently reads source files from the sibling checkout, so the two repositories must sit next to each other until the phases below are complete. The frontend also keeps copies of shared presentational types (for example `src/types` and `src/lib/portal-types.ts` in the backend) and pure helpers under `src/components` or re-exported through the backend lib.

Ownership rules going forward:

- API routes, auth, RBAC, database schema, migrations, seeds and service code change **only** in `desknaija-backend`.
- Pages, components, styling, client state and browser UX change **only** in `desknaija-frontend`.
- New server pages should fetch data through backend HTTP APIs (or shared `fetch` helpers) rather than adding new `@/lib` service imports.

## Next phases

| Phase | Goal | Exit criteria |
|---|---|---|
| 1 (done) | Extract API, data layer, migrations, seeds and tests into `desknaija-backend`; run it as a separate process; proxy `/api/*` from the frontend | Backend health probe, login, dashboard, tickets, customers, chat, settings, portal and widget demo all return 200 through the frontend; both repos build and typecheck; a backend git repository exists |
| 2 | Add a typed backend HTTP client to the frontend and migrate read-only server pages (dashboard overview, lists, settings pages) off direct `@/lib` imports | No server page imports `@/lib/services` for reads; pages behave identically; frontend needs only `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `BACKEND_URL` |
| 3 | Migrate mutating server actions and route-adjacent helpers to API calls; move any remaining shared pure helpers into a small shared package or duplicate intentionally | Frontend has no direct database or backend source access |
| 4 | Remove the `@/lib/*` path alias, `externalDir`, webpack alias and shared `DATABASE_URL` from the frontend; deploy frontend and backend independently | Independent CI, builds, releases and environment configuration per repo |

Each phase should end with the app running and the smoke checks passing before the next one starts.

## Local commands

Backend (`C:\dev\desknaija-backend`):

```bash
npm run db:local      # embedded Postgres on 127.0.0.1:5432
npm run dev           # API server on http://localhost:4100
npm run migrate -- up
npm run db:seed
npm test
npm run build
```

Frontend (`C:\dev\SERVICEDESK`):

```bash
npm run dev           # UI + /api proxy on http://localhost:3000
npm run build
npm run test:e2e
```

See each repository's `README.md` for environment variables and deployment notes.
