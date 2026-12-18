---
type: Decision Record
title: frontend-v2 Stack and Hosting
description: What frontend-v2 is built with (React, React Router 8 in framework mode on Vite, TypeScript), how each route renders (admin in the browser, public pages server-rendered where it helps), its types from api-v2's OpenAPI, and where it's served.
tags: [frontend, frontend-v2, react, react-router, typescript, security, architecture, agents]
timestamp: 2026-12-18T00:00:00Z
---

# frontend-v2 Stack and Hosting

frontend-v2 replaces the PHP frontend in `frontend/v1/`. It is **one app**:
the admin pages (Issue #75) ship first, and the public pages are added to
the same codebase later (`api-v1-v2-dividing-line.md` section 4).
Decided 2026-12-18.

| Piece | Choice |
|---|---|
| UI library | React |
| Framework | React Router 8, framework mode |
| Build tool and dev server | Vite (what React Router builds with) |
| Language | TypeScript, strict (same flags as api-v2) |
| Tests | Vitest + Testing Library for components; Playwright for end-to-end |
| API types | Generated from api-v2's OpenAPI document (`/api/v2/docs/json`) |
| Served by | Its own Node container (`satellite-status-frontend-v2`) behind Traefik |

## Why React Router, not Next.js or a plain Vite app

The public pages need server rendering on some routes; the admin needs
none. React Router lets each route choose, in one app.

- **The public pages need a server on some routes.** Status and
  spacecraft pages get shared in Discord and forums; a link preview and a
  first paint with data need the page rendered on the server. A plain
  Vite single-page app can't do that, so choosing it would mean a rework
  when the public pages are built.
- **The admin needs no server rendering.** It's behind sign-in. Its routes
  load data in the browser (`clientLoader`), so they're never rendered on
  the server.
- **api-v2 stays the only backend.** Route loaders fetch from api-v2 and
  nothing else. Next.js is built around its own server layer (server
  actions, API routes), which would compete with api-v2 as "the API".
- **Vite and Vitest**, the same tool family api-v2 tests with.
- **Self-hosts as a plain Node server**, like api-v2; nothing assumes a
  particular hosting platform.
- Considered: **Next.js** (largest ecosystem and contributor pool, but a
  second backend by design and more server-side surface by default) and
  **plain Vite + React** (no frontend server at all, but no server
  rendering for the public pages).

## Security rules

Both React Router and Next.js have had security advisories in 2025 and
2026, some rated high or critical. They're server-side JavaScript that
parses untrusted requests, so the frontend server is kept small:

- **The frontend server holds no secrets and never touches the
  database.** It only calls api-v2's public endpoints. Sign-in, sessions,
  validation and anything secret (WildApricot's client secret, #44) stay
  in api-v2 (`admin-auth.md`).
- **Loaders and actions only.** No React Server Components (experimental
  in React Router) and no server-side form handling that writes data:
  writes go from the browser to api-v2, where the CSRF and session checks
  live.
- **Admin routes render only in the browser,** so admin data never passes
  through the frontend server.
- **Server-render only the public routes that need it** (status and
  spacecraft pages). Others are prerendered at build time or rendered in
  the browser.
- **Dependencies stay current:** `frontend/v2` gets a Dependabot entry
  when the app is scaffolded, and patch and minor updates auto-merge like the rest of the repo
  (amsat-it-infra `IMAGE-UPDATES.md`, `REPO-SECURITY.md`). A React Router
  security release is applied promptly, not batched.
- The container runs as a non-root user, like api-v2.

## Hosting

- `frontend/v2/` builds into its own image, `satellite-status-frontend-v2`,
  running React Router's Node server. Traefik routes to it by container
  labels, like api-v2.
- **Same origin as api-v2** (`status.amsat.org`). The session cookie is
  first-party and `SameSite=Strict`, and no CORS is needed
  (`admin-auth.md`). The browser calls `/api/v2` directly; server-rendered
  public pages call api-v2 over the internal Docker network.
- **The admin takes over `/admin` at the release** that retires
  `frontend/v1/admin/` (#75). Until then frontend-v2 isn't routed in
  production; it runs locally through `docker compose`, with Vite's dev
  server proxying `/api` to api-v2.
- The public pages' paths, and when they replace frontend-v1's `/`, are
  decided when they're built.

## Not decided here

- **Linting (ESLint):** left out for now, like api-v2, until
  `typescript-eslint` supports TypeScript 7 (#101). React's hook rules
  are the main loss; revisit with #101.
- **Component library and styling.** Decide when the first admin pages
  are built. Mobile-friendly is a requirement (#75).
