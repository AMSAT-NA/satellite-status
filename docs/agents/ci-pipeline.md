---
type: Decision Record
title: CI Pipeline — GitHub Actions
description: Design decisions made when migrating CI from GitLab to GitHub Actions and establishing the ongoing CI strategy.
tags: [ci, github-actions, php, testing]
timestamp: 2026-06-17T00:00:00Z
---

# CI Pipeline — GitHub Actions

This document records the key decisions made when establishing the GitHub Actions CI pipeline
for this project, migrated from GitLab CI.

## Source file

[.github/workflows/ci.yml](/.github/workflows/ci.yml)

## Decisions

### What was carried forward from GitLab CI

The following jobs were translated directly:

| Job | Image | Purpose |
|---|---|---|
| `build` | ubuntu-latest | Creates a deployable tarball artifact |
| `check-php-syntax` | php:X-alpine | Lints all PHP files with `php -l` |
| `check-php-version` | ubuntu-latest | Reads X, the deploy PHP version, from the Dockerfiles (see below) |
| `check-gpdata-feed` | php:X-cli | `GPDATA_FEED_URL` repo variable is set, https, and serves a valid GP feed (retried for about a minute, since the feed is briefly a 404 while gpdata deploys); `GPDATA_SYNC_TOKEN` secret is set and ≥ 32 characters (#25) |
| `composer-platform` | php:X-cli | Validates Composer platform requirements |
| `phpunit` | php:X-cli + mariadb:11 | Runs PHPUnit integration tests (suites `api-v1` and `frontend-v1`; see below) |
| `playwright` | php:X-cli + mariadb:11 (Node and Chromium installed in the job) | Runs browser/E2E tests |
| `changes` | ubuntu-latest | Decides which suites run, from the changed paths (see below) |
| `api-v2` | node:26-bookworm-slim + mariadb:11 | api-v2 (`api/v2/`) typecheck, generated DB types check, build, Vitest, including the committed `openapi.json` check (`api-v2-stack.md`) |
| `frontend-v2` | node:26-bookworm-slim | frontend-v2 (`frontend/v2/`) generated API types check, typecheck, build, Vitest (`frontend-v2-stack.md`) |

The Auto-DevOps stages (DAST, container scanning, canary, production rollout) were **not** ported —
they were never configured and relied on GitLab-specific infrastructure.

The placeholder `test` job (a bare `echo`) and the `container_scanning` manual job were dropped.

### CI runs the deploy PHP version (Nov 2026)

Every PHP job runs on the PHP `MAJOR.MINOR` the deploy images use. `check-php-version` reads it
from `FROM php:X-apache` in `api/v1/Dockerfile` and `frontend/v1/Dockerfile`, fails if the two differ,
and passes `X` on as a job output. The other jobs use `php:X-cli` / `php:X-alpine` via
`needs.check-php-version.outputs.php`; `needs` is one of the contexts GitHub allows in
`container.image`.

**Why:** the Dockerfiles have pinned the minor version since Oct 2026 (`php:8.5-apache`), but CI
still used floating images (`php:cli`, `php:alpine`) and the Playwright job used Ubuntu's PHP 8.3.
So CI tested neither what production ran nor one consistent version. PR #65 hit this directly:
`http_get_last_response_headers()` (PHP 8.4+) passed PHPUnit on 8.5 and failed Playwright on 8.3.

**Upgrading PHP** is now only the two `FROM` lines; CI follows automatically, so a PHP bump PR is
tested on the new version before it merges.

This replaces the earlier decision (when the Dockerfile used a floating `php:apache`) to track
latest PHP in CI. That decision's rationale, that the Dockerfile is the authority on the runtime
version, still holds; CI now follows it exactly. No `PHP_VERSION` variable or repository setting is
involved: the version lives only in the Dockerfiles.

### Suites run only for what changed (Nov 2026)

The first job, `changes`, uses `dorny/paths-filter` (as `cd.yml` already did for images)
to decide which suites a push or PR needs. With v1 and v2 in one repo, a change to one
stack no longer spends CI time on the other.

Each suite runs when something it covers changed, or something it depends on.
Dependencies run one way, toward the consumers: the frontend reads through the API,
so an API change runs the frontend's tests; a frontend change doesn't run the API's.

| Suite | Runs when these change |
|---|---|
| frontend-v1 (`check-php-version`, every PHP job that needs it, Playwright, the `frontend-v1` PHPUnit suite) | `frontend/v1/**`, **`api/v1/**`**, `tests/**`, `tools/**`, `composer.json`/`.lock`, **`db/**`** |
| api-v1 (the `api-v1` PHPUnit suite) | `api/v1/**`, `tests/**`, `tools/**`, `composer.json`/`.lock`, **`db/**`** |
| `api-v2` | `api/v2/**`, **`db/**`** |
| `frontend-v2` | `frontend/v2/**`, **`api/v2/**`** |
| `migration-dry-run` | `db/**` |
| `docker-compose-smoke` | any of the above, `docker-compose.yml`, `deploy/**` |
| everything | `.github/workflows/**`, or a manual run |

- **An API change runs its frontend's tests.** `api/v1/**` runs frontend-v1 (the public
  pages read through the API, `frontend/v1/lib/status_api.php`); `api/v2/**` runs
  frontend-v2, whose API types are generated from api-v2's `openapi.json`.
- **A frontend-only change skips the API's tests.** PHPUnit has two suites in
  `tests/phpunit.xml`: `api-v1` (tests of the API alone, listed by file) and
  `frontend-v1` (everything else, including tests that span both). A
  `frontend/v1`-only change runs `--testsuite frontend-v1`; anything else runs both.
  New test files land in `frontend-v1` by default, the suite that runs on every v1
  change, so forgetting to list a test can't cause it to be skipped.
- **`db/` runs both APIs and frontend-v1,** because all three read the shared schema
  (frontend-v1's admin pages still query the database directly). api-v2's generated
  types (`api/v2/src/db/types.ts`) are checked against `db/schema.sql`, so a schema
  change that breaks api-v2 fails CI even when no api-v2 file changed. frontend-v2
  talks only to the API, so `db/` doesn't run it.
- **`tests/`, `tools/` and Composer** are shared by every v1 PHP job, so they run both
  v1 suites.
- **Docs-only changes** (`docs/**`, `CHANGELOG`, `README.md`) run only `changes` and `build`.
- The v1 PHP jobs are gated through `check-php-version`, which they all need: when it's
  skipped, they are too. It keys on the frontend-v1 output, which every v1 change sets.
- The repo's ruleset requires a PR but no specific status checks, so skipped jobs don't
  block merging.

### MariaDB service health checks

Both `phpunit` and `playwright` use MariaDB 11 as a service container. The health check uses
`healthcheck.sh --connect --innodb_initialized`, which is bundled in the MariaDB 11 image.
A secondary `until mysql ... do sleep 1; done` loop in the job steps guards against the rare case
where the health check passes before the user/database is fully provisioned.
These service containers have no `MYSQL_HOST`, so `healthcheck.sh` works there. The compose
stack used by `docker-compose-smoke` is different: its `db` has `MYSQL_HOST: db`, like
production, and uses the TCP healthcheck from `deploy/docker-compose.yml` (see `CD_NOTES.md`,
"`db` healthcheck").

### Branch protection

`main` is protected — all changes go through a branch and PR. CI runs on all branches and all
pull requests (trigger: `push: branches: ["**"]` and `pull_request: branches: ["**"]`).

## Open questions / future work

- Consider pinning the Playwright image version once a regular update cadence is established.
- Evaluate whether `check-php-version` is worth keeping as a standalone job once the project is
  fully containerized (it becomes redundant with the Dockerfile).

## Update: CD now exists

The line above about CD not being implemented is no longer true — it shipped in
[.github/workflows/cd.yml](/.github/workflows/cd.yml) and has deployed to production (azure193)
multiple times since. The `build` job's tarball artifact predates CD and remains unconsumed by it;
CD builds and pushes its own Docker images independently rather than using that artifact.

Full CD decision history (trigger scope, path-gating, ACR push, Traefik integration, `SITE_URL`
handling, deploy-time versioning) lives in [CD_NOTES.md](/CD_NOTES.md) and
[RESTRUCTURE_NOTES.md](/RESTRUCTURE_NOTES.md) at the repo root rather than duplicated here — this
bundle covers judgment calls specific to the CI *gate* (this doc) and to deploy-time versioning
(see [deploy-versioning.md](deploy-versioning.md)); the root-level notes files are the CD system of
record.

## Update: code scanning (CodeQL) and secret scanning

[.github/workflows/codeql.yml](/.github/workflows/codeql.yml) runs CodeQL (`security-extended` queries) for
`actions` and `javascript-typescript` on every PR, on `main` and weekly. Results show on the PR and under
Security → Code scanning. It follows the org standard in the AMSAT IT Internal repo
(`docs/agents/REPO-SECURITY.md`)
and its template; change the template there first.

- **PHP isn't covered.** CodeQL has no PHP support, so api/v1 and frontend/v1 are scanned only through
  Dependabot alerts on their Composer dependencies. `check-php-syntax` and PHPUnit remain the PHP gate.
- **Separate from the CI gate.** CodeQL is its own workflow, not a job in `ci.yml`, so Dependabot auto-merge
  (which waits for `ci.yml`) doesn't wait for it. It isn't a required check yet; fix a new high or critical
  alert before merging.
- **Advanced setup only.** Leave CodeQL default setup off in the repo settings: GitHub rejects the
  workflow's uploads while it's on.
- **Secret scanning and push protection** are repo settings an admin turns on (same doc).
- **Dependabot secrets:** jobs that read secrets fail on Dependabot PRs unless the secret also exists as a
  *Dependabot* secret. `check-gpdata-feed` needs `GPDATA_SYNC_TOKEN` there.

## Update: openapi.json is regenerated on PRs

`api/v1/openapi.json` is generated from `api/v1/openapi_spec.php` (`composer openapi`) and committed, and
`composer-platform` fails if the committed copy is stale. That check failed on most PRs that touched the
spec or the API version (#57, #64, #71, the paging branch) and on the swagger-php 7 bump (#93), because the
file wasn't regenerated, or was regenerated with a different swagger-php or PHP version.

[.github/workflows/openapi-sync.yml](/.github/workflows/openapi-sync.yml) now runs on every same-repo PR that
changes `api/v1/`, `composer.json` or `composer.lock`. It regenerates the file in the same `php:X-cli` image as
CI (X read from `api/v1/Dockerfile`), and if it changed, commits it to the branch as `github-actions[bot]` and
dispatches `cd.yml` on the new commit (a `GITHUB_TOKEN` push doesn't start workflows). Decided 2026-12-12.

- **The check stays.** `composer-platform` is still the gate; the first CI run on a stale commit fails, and the
  dispatched run on the regenerated commit passes.
- **Pull before pushing again** after the bot commits, or the push is rejected.
- **Still regenerate locally when you can** (`composer openapi`), and review the generated diff: the
  committed file is what API consumers read.
- **Dependabot PRs:** a swagger-php update that changes the output gets the regenerated commit, but
  `dependabot-automerge.yml` waits for the PR's original CI run, which failed, so it leaves the PR for a person.
  That's intended: a change to the published document deserves a look. Dependabot also stops rebasing a branch
  someone else has pushed to; comment `@dependabot recreate` if it needs a fresh one.
- **"Action required" runs on the bot's commit are expected.** GitHub records the `pull_request` runs for a
  commit pushed by `github-actions[bot]` as waiting for approval instead of running them. Don't approve them:
  the dispatched `cd.yml` run on the same commit supplies the checks. CodeQL doesn't re-run on that commit,
  which only changes generated JSON.
- **Forks** can't be pushed with `GITHUB_TOKEN`; contributors from forks still regenerate by hand.

