# Agents — Design Decisions & Guidance

Concept documents in this directory record decisions made about how this project is built, tested,
and deployed. They give future agents (and humans) the *why* behind choices that aren't obvious
from reading the code or git history alone.

This repository is public. AMSAT's org-wide infrastructure docs are in a private repository: call it
"AMSAT IT Internal repo" here, in docs, comments, workflows and PRs, and don't name or link it.

# Concepts

* [ci-pipeline.md](ci-pipeline.md) - GitHub Actions CI pipeline design decisions, plus CodeQL code scanning and the Dependabot-secret rule
* [deploy-versioning.md](deploy-versioning.md) - Deploy-time commit SHA / timestamp surfaced on the frontend and API
* [changelog-convention.md](changelog-convention.md) - How agents should update the root CHANGELOG, and why it isn't CI-enforced
* [api-v1-v2-dividing-line.md](api-v1-v2-dividing-line.md) - api-v2 in TypeScript; what still goes into v1; paging for the grid's full window; v2 admin first
* [issue-convention.md](issue-convention.md) - Issue title prefixes (api-v1, api-v2, frontend-v1, frontend-v2, db, docs) and their matching labels
* [api-v2-stack.md](api-v2-stack.md) - What api-v2 is built with (Node 26, Fastify, TypeBox, Kysely, Vitest) and why; generated database types
* [frontend-v2-stack.md](frontend-v2-stack.md) - What frontend-v2 is built with (React Router 8 framework mode on Vite, TypeScript), why not Next.js, its security rules, where it's served, and how it shares /admin with v1's admin
* [admin-auth.md](admin-auth.md) - api-v2 passkey sign-in, enrollment links and break-glass, sessions, admin guard, CSRF and rate limits; the users table changes
* [wildapricot-auth.md](wildapricot-auth.md) - Member sign-in with WildApricot (launch.amsat.org): the flow, who may sign in, what's stored, why it never opens the admin, the app registration and config
* [gpdata-sync.md](gpdata-sync.md) - The v2 admin's Sync now: api-v2 runs v1's gpdata-sync over the internal network, so the sync has one implementation
* [db-iterations.md](db-iterations.md) - The order of v2's database migrations (utf8mb4, users, passkeys, then the #26 catalog split) and the rules every production migration follows
* [monitoring.md](monitoring.md) - The Uptime Kuma monitors for status.amsat.org (site, api-v1 freshness, api-v2; frontend-v2 deferred) and the exact fields to type in
