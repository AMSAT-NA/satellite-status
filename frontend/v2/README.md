# frontend-v2 (`frontend/v2/`)

The replacement for the PHP frontend in `frontend/v1/`: one React app,
built with React Router 8 in framework mode on Vite. It talks only to
api-v2 (`api/v2/`), never to the database. The admin pages come first
(Issue #75); the public pages follow. Stack, rendering and security rules:
[`docs/agents/frontend-v2-stack.md`](../../docs/agents/frontend-v2-stack.md).
Sign-in and sessions: [`docs/agents/admin-auth.md`](../../docs/agents/admin-auth.md).

In production it shares `/admin` with v1's admin: only the v2 pages below
(and `/assets/`) are routed here; `/admin/` and the satellite pages are
still v1's (`docs/agents/frontend-v2-stack.md`, "Sharing /admin with v1").

## Run locally

```sh
# From the repo root: MariaDB + api-v2 on :8082. SITE_URL is the origin the
# browser sees, the dev server's, because passkeys are bound to it.
SITE_URL=http://localhost:5173 docker compose up -d db api-v2
cd frontend/v2
npm ci
npm run dev                         # http://localhost:5173/admin/dashboard
```

The dev server forwards `/api` to api-v2 (`API_PROXY_TARGET`, default
`http://localhost:8082`), so the browser sees one origin, as it does
behind Traefik in production. Passkeys work on `localhost` over plain
http; anywhere else browsers require https.

Sign-in is passkeys only. To get your first one, add an admin to the
local database and print an enrollment link for them with the
break-glass command (the same one used on the server):

```sh
docker compose exec -T db mariadb -usatellite -psatellite satellite_status -e \
  "INSERT INTO users (username, password, email, is_admin) VALUES ('admin', '!', 'admin@example.com', 1)"
docker compose exec api-v2 node dist/cli/enrollment-link.js admin
```

Open the link, create a passkey (your device's own, a phone, a security
key, or Chrome DevTools' WebAuthn panel's virtual authenticator), and
you're signed in.

## Pages

| Path | What |
|---|---|
| `/admin/sign-in` | Sign in with a passkey (returns to the page that asked) |
| `/admin/enroll#<token>` | Set up a passkey from a one-time link |
| `/admin/dashboard` | Where the admin starts: report, catalog and user counts, the last GP data sync |
| `/admin/gpdata-sync` | GP data sync: Sync now (replaces v1's button), the last run in full, recent runs |
| `/admin/users` | Users: list; add (`/admin/users/new`); edit details, admin and disabled; passkeys and sign-in links (`/admin/users/:id`) |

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
