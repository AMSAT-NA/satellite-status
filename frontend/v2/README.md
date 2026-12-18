# frontend-v2 (`frontend/v2/`)

The replacement for the PHP frontend in `frontend/v1/`: one React app,
built with React Router 8 in framework mode on Vite. It talks only to
api-v2 (`api/v2/`), never to the database. The admin pages come first
(Issue #75); the public pages follow. Stack, rendering and security rules:
[`docs/agents/frontend-v2-stack.md`](../../docs/agents/frontend-v2-stack.md).
Sign-in and sessions: [`docs/agents/admin-auth.md`](../../docs/agents/admin-auth.md).

Not routed in production yet: the admin takes over `/admin` at the release
that retires `frontend/v1/admin/`.

## Run locally

```sh
docker compose up -d db api-v2      # from the repo root: MariaDB + api-v2 on :8082
cd frontend/v2
npm ci
npm run dev                         # http://localhost:5173/admin
```

The dev server forwards `/api` to api-v2 (`API_PROXY_TARGET`, default
`http://localhost:8082`) and presents api-v2's own origin, so the session
cookie and api-v2's Origin check work as they do behind Traefik.

To sign in you need an admin in the local database. Every account that
existed before the users migration is an admin; for a fresh database, add
one with a bcrypt hash (this one is the password `password`, which api-v2
accepts for existing accounts but won't let you set):

```sh
docker compose exec -T db mariadb -usatellite -psatellite satellite_status -e \
  "INSERT INTO users (username, password, email, is_admin) VALUES ('admin', '\$2y\$10\$HAEfSuuDdryK.SjjOmBiv.iJzhtDQUtvJmjYqCeRQz05RW5h0mG9e', 'admin@example.com', 1)"
```

## Pages

| Path | What |
|---|---|
| `/admin/sign-in` | Sign in (returns to the page that asked) |
| `/admin` | Dashboard (placeholder until the catalog pages) |
| `/admin/users` | Users: list; add (`/admin/users/new`); edit details, admin, disabled and password (`/admin/users/:id`) |

Admin pages load their data in the browser (`clientLoader` /
`clientAction`); the server only renders a loading placeholder for them.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload on :5173 |
| `npm run typecheck` | Route type generation + strict TypeScript |
| `npm test` | Vitest (jsdom) |
| `npm run build` | Production build in `build/` |
| `npm start` | Serve the production build (`PORT`, default 3000) |
| `npm run api:types` | Regenerate `app/api/schema.d.ts` from `api/v2/openapi.json` |

**API types are generated, never written by hand.** After changing an
api-v2 route's schema, run `npm run openapi` in `api/v2`, then
`npm run api:types` here, and commit both files. CI fails if either is
stale.
