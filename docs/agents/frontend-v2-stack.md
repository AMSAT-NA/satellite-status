---
type: Decision Record
title: frontend-v2 Stack and Hosting
description: What frontend-v2 is built with (React, Vite, TypeScript), how it gets api-v2's types, and where it is served (same origin as api-v2, its own container).
tags: [frontend, frontend-v2, react, typescript, architecture, agents]
timestamp: 2026-12-13T00:00:00Z
---

# frontend-v2 Stack and Hosting

frontend-v2 replaces the PHP frontend in `frontend/v1/`. Its admin pages
ship first (`api-v1-v2-dividing-line.md` section 4, Issue #75); the public
pages follow. Decided 2026-12-13: React, as settled in the v2 design notes.

| Piece | Choice |
|---|---|
| UI library | React |
| Build tool and dev server | Vite |
| Language | TypeScript, strict (same flags as api-v2) |
| Routing | React Router |
| Tests | Vitest + Testing Library for components; Playwright for end-to-end |
| API types | Generated from api-v2's OpenAPI document (`/api/v2/docs/json`) |
| Served by | Its own container, static files behind Traefik |

## Why

- **React** was settled in the v2 design. It has the largest pool of
  volunteer contributors, and it's what the 2026-06 restructure already
  planned for (`RESTRUCTURE_NOTES.md`: "React/Vite").
- **Vite** builds a static bundle, so production needs no Node server for
  the frontend: only api-v2 runs Node.
- **Types come from api-v2, not by hand.** api-v2 validates every request
  and response with TypeBox schemas and publishes them as OpenAPI. The
  frontend generates its client types from that document, so a changed
  endpoint shows up as a TypeScript error in the frontend, the same way a
  schema change shows up in api-v2 (`api-v2-stack.md`).
- **Same origin as api-v2.** The admin is served from `status.amsat.org`,
  like `/api/v2`. The session cookie is then first-party and
  `SameSite=Strict`, and no CORS is needed (`admin-auth.md`).

## Hosting

- `frontend/v2/` builds into its own image,
  `satellite-status-frontend-v2`, which serves the static files. Traefik
  routes to it by container labels, like api-v2.
- **The admin takes over `/admin` at the release** that retires
  `frontend/v1/admin/` (#75). Until then frontend-v2 isn't routed in
  production; it runs locally through `docker compose`, with Vite's dev
  server proxying `/api` to api-v2.
- The public pages' paths are decided when they're built.

## Not decided here

- **Linting (ESLint):** left out for now, like api-v2, until
  `typescript-eslint` supports TypeScript 7 (#101). React's hook rules
  are the main loss; revisit with #101.
- **Component library and styling.** Decide when the first admin pages
  are built. Mobile-friendly is a requirement (#75).
