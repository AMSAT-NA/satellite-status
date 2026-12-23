# CD Notes — build, push to ACR, deploy to azure193

This document covers the `cd/azure193-deploy` branch: a CD pipeline that
builds `frontend/v1` and `api/v1` images, pushes them to ACR, and deploys the
stack to azure193, mirroring the working `amsat-discord-bot` CI/CD workflow.
It flags every decision that diverged from the task brief or needs repo-owner
confirmation before the first real deploy.

---

## Trigger: broader than the brief's literal snippet

The task brief suggested:

```yaml
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
```

`cd.yml` instead uses `branches: ["**"]` for both `push` and `pull_request`,
matching the existing `ci.yml` convention already in this repo. Reasoning:
with the brief's literal trigger, pushing to a feature branch without opening
a PR would never fire the workflow at all — but this task explicitly calls
for pushing commits to `cd/azure193-deploy` with no PR and confirming the CI
gate and Docker build test jobs run on that branch. Restricting the trigger
to `main` only would make that unverifiable. Deploy-related jobs (push,
configure-env, deploy) are still gated to `main` via per-job `if:` conditions
exactly as in the discord bot workflow — only the *trigger* is broader, not
the deploy blast radius.

## CI gate: made `ci.yml` a reusable workflow instead of duplicating it

`ci.yml`'s own `push`/`pull_request` triggers were removed and replaced with
`workflow_call:` only. `cd.yml` now calls it as job `ci` via
`uses: ./.github/workflows/ci.yml`. This avoids running the full CI suite
twice per push (once standalone, once nested inside CD) while still
satisfying "CD never runs if CI is broken" — every other job in `cd.yml`
transitively depends on `ci` succeeding. `cd.yml` is now the sole entry point
for both CI and CD; the underlying CI job names still show up individually in
the Actions UI, nested under the CD run.

## Path-gating implementation

A dedicated `changes` job runs `dorny/paths-filter@v3` (after the CI gate)
and exposes `frontend`/`api` boolean outputs, shared by both the Docker build
test job and the push-to-ACR job:

- **Job 2 (docker-build-test)**: job-level `if` skips entirely unless
  `frontend/v1/**` or `api/**` changed (`api/v1/**` before #38 widened the
  API build context to `./api`). When it runs, it builds **both**
  images unconditionally (matching the brief).
- **Job 3 (push)**: gates per-image at the *step* level — each
  `docker/build-push-action` step has its own `if: needs.changes.outputs.X
  == 'true'`. If only `frontend/v1/**` changed, only the frontend image is
  built and pushed; the `api` step is skipped. The job itself still runs (it
  doesn't skip wholesale) so its per-step gating stays fine-grained.
- **Jobs 4–5 (configure-env, deploy)** are *not* path-gated at all — they
  always run on a `main` push (subject to upstream success), because the
  `.env` or `deploy/docker-compose.yml` may need to ship even when no image
  changed. `docker compose pull && docker compose up -d` is a safe no-op for
  any service whose image digest didn't change.

One subtlety worth documenting: a job-level `if` skip and an upstream-failure
skip both report `result == 'skipped'` — they're indistinguishable by that
field alone. So jobs 3–5 don't just check "was the previous job skipped or
successful"; each also independently checks `needs.ci.result == 'success' &&
needs.changes.result == 'success'` (neither of which are ever legitimately
skipped on a triggered `main` push) before proceeding. This is what prevents
a CI failure from silently letting a stale deploy through just because the
path filter also happened to report "skipped".

## `deploy/docker-compose.yml` vs. root `docker-compose.yml`

Two separate files, deliberately:

- **Root `docker-compose.yml`** — local dev and the CI smoke-test job. Uses
  `build:` contexts, bind-mounts source code, exposes host ports
  (`8080`/`8081`/`3307`), and hardcodes dev credentials via `environment:`.
- **`deploy/docker-compose.yml`** — what actually runs on azure193. Uses
  `image:` references to ACR (`amsatorg.azurecr.io/satellite-status-*:latest`),
  no bind mounts (production images are immutable), no host port exposure
  (Traefik is the only ingress), and `env_file: .env` sourced from GitHub
  Secrets/Variables at deploy time instead of hardcoded values.

Collapsing these into one parameterized file was considered and rejected —
the local/CI file needs `build:` + bind mounts + exposed ports for iteration
and smoke testing, none of which belong anywhere near production. Two small,
readable files beat one file trying to serve both purposes via profiles or
overrides.

## `--force-recreate`: omitted

The discord bot's deploy step uses `docker compose up -d --force-recreate`,
which restarts every container on every deploy regardless of whether its
image digest changed. That's fine for a single-container bot with no
persistent user-facing state to disrupt mid-request. This stack has three
containers — `frontend`, `api`, and `db` — where `db` unconditionally
restarting on every deploy (even ones that only change the frontend image)
would briefly drop DB connectivity for both other services and is pure
downside with no corresponding benefit. `docker compose up -d` (no flag)
already recreates any container whose image or config changed and leaves
the rest running, which is the correct behavior here.

## Database init on first deploy — resolved: schema mounted, init-once by design

**Decision (confirmed by repo owner): the DB should only be initialized if
it doesn't already exist.** That's exactly MariaDB's built-in behavior for
`/docker-entrypoint-initdb.d/` — those scripts only run when the data
directory is empty (i.e. `db-data` has never been initialized). So mounting
`db/schema.sql` there is safe on every deploy, not just the first one: on a
fresh volume it seeds the schema; on every subsequent deploy the volume is
already initialized and MariaDB skips the directory entirely, so the mount
is inert.

`deploy/docker-compose.yml` now mounts:
```yaml
- ./db/schema.sql:/docker-entrypoint-initdb.d/001-schema.sql:ro
```
matching the root compose file's pattern. `db/schema.sql` isn't part of the
repo checkout on the server, so the `configure-env` job now also ships it
via `scp` to `/opt/services/satellite-status/db/schema.sql` alongside the
compose file and `.env` (the service directory now includes a `db/`
subdirectory, created in the "Ensure service directory exists on server"
step).

`db/seed.sql` is still deliberately **not** shipped or mounted — it's
test/demo fixture data, not appropriate for production regardless of the
init-timing question above.

## Secrets and vars — what's new vs. already exists

Per the discord bot convention, already exist at the org or repo level and
are reused as-is (no action needed):

- `secrets.HOST_DEPLOY_KEY`
- `secrets.AZURE_ACR_CLIENT_SECRET`
- `vars.AZURE_ACR_CLIENT_ID`, `vars.AZURE_TENANT_ID`,
  `vars.AZURE_SUBSCRIPTION_ID`, `vars.AZURE_ACR_NAME`,
  `vars.HOST_ADDRESS`, `vars.HOST_USER`

New — need to be added to this repo's Actions settings before the first
deploy:

- `secrets.MYSQL_PASSWORD` — app DB user password
- `vars.SITE_URL` — `https://status.amsat.org`
- `vars.MYSQL_HOST` — `db`
- `vars.MYSQL_USER` — e.g. `satellite`
- `vars.MYSQL_DATABASE` — `satellite_status`

There is intentionally **no root password secret**. The `db` service uses
`MARIADB_RANDOM_ROOT_PASSWORD=yes` (hardcoded in the workflow, not a var —
it should always be true for this stack). This is a single-purpose compose
stack with no shared DB container and no port exposed on `db`, so a
privileged root account with a known password isn't needed. The only
credential in play anywhere is the app user (`MYSQL_USER`/`MYSQL_PASSWORD`).

---

## Verification status

Pushed to `cd/azure193-deploy` (no PR opened) and confirmed on GitHub Actions
across two runs:

**First push** (workflow files + notes only, nothing under `frontend/v1/**`
or `api/v1/**`): the CI Gate passed and the path filter correctly determined
neither image needed rebuilding, so `Docker Build Test` (and everything after
it) reported `skipped` — proof the path-gating works as intended rather than
building unconditionally.

**Second push** (trivial comment added to both `frontend/v1/Dockerfile` and
`api/v1/Dockerfile`, specifically to exercise the gated path): 
- **CI Gate** (`ci.yml` called via `workflow_call`) passed — PHPUnit,
  Playwright, and the docker-compose smoke test all green. (One transient
  `phpunit` failure from a Docker Hub pull timeout on the runner, unrelated
  to any code here — a re-run of just that job passed cleanly, and it's
  worth noting the failure correctly cascaded to skip every job after it,
  confirming the "CD never runs if CI is broken" gate works both ways.)
- **Detect changed paths** correctly flagged both `frontend` and `api` as
  changed.
- **Docker Build Test** built both `frontend/v1` and `api/v1` images
  successfully with `push: false` — no images were pushed anywhere.
- **Push to ACR**, **Configure Server Environment**, and **Deploy** all
  correctly reported `skipped`, since `github.ref` isn't `refs/heads/main`.

No deploy to azure193 has been attempted from this branch. The repo owner
will add the new secrets/vars above, resolve the DB-init question, and
trigger the first real deploy by merging to `main`.

## MariaDB bumped 11.4 → 12.3 LTS

`docker-compose.yml` and `deploy/docker-compose.yml` now pin `mariadb:12.3`
instead of `mariadb:11.4`. 11.4 was the current LTS when these files were
first written; 12.3 LTS was released May 29, 2026 and is now the current
LTS (maintained for three years), so 12.3 is the correct pin going forward.

This also happens to address a production issue: on 11.4, healthcheck user
creation was failing with `MARIADB_RANDOM_ROOT_PASSWORD=yes` set, despite the
official MariaDB docs showing that combination as supported. Root cause on
11.4 wasn't tracked down — the version bump resolves it either way, so it
wasn't worth further investigation.

The azure193 server was fully wiped (`/opt/services/satellite-status/`
deleted, `db-data` volume destroyed) before this change, so the next deploy
is a genuinely clean first-boot init on 12.3 — no migration path from an
11.4 data directory needs to be considered.

## `db` healthcheck: TCP to `127.0.0.1`, in both compose files

The first production deploy to azure193 surfaced a `db` healthcheck
failure: every `healthcheck.sh` call was refused with "Access denied for
user 'healthcheck'", from the container's bridge IP (observed as
`172.20.0.2`). Ruled out during investigation: the MariaDB version (11.4
and 12.3), volume state (fresh `db-data`), `MARIADB_RANDOM_ROOT_PASSWORD=yes`
and `healthcheck.sh --su-mysql`.

**Root cause** (found 2026-12-19, during gpdata's first deploy, and
reproduced on a GitHub runner and locally; see the AMSAT IT Internal repo's
`docs/agents/GOTCHAS.md`, "`MYSQL_HOST=db` in the shared `.env` redirects
the `mariadb` client inside the `db` container"): `db` reads the same
`.env` as the apps (`env_file: .env`), so it has `MYSQL_HOST=db` in its
environment. The `mariadb` client, which `healthcheck.sh` uses, takes
`MYSQL_HOST` as its default host. Inside `db`, a client call without `-h`
therefore connects over TCP to `db`, i.e. to itself through the bridge IP,
instead of through the socket. The image creates the `healthcheck` user
only for `localhost`, `127.0.0.1` and `::1`, so that login is refused.

An earlier version of this section blamed azure193's Docker networking
("`docker exec` routes connections through the bridge IP regardless of
the socket"). That was wrong: nothing about azure193 is involved, and any
host shows the same failure once `db` has `MYSQL_HOST` set.

**Fix**: the `db` healthcheck connects over TCP to `127.0.0.1` as the app
user, which works whatever `MYSQL_HOST` says:

```yaml
healthcheck:
  test: ["CMD", "mariadb", "-h", "127.0.0.1", "-u", "${MYSQL_USER}", "-p${MYSQL_PASSWORD}", "--silent", "-e", "SELECT 1;"]
```

`deploy/docker-compose.yml` has used this since the first deploy. The root
`docker-compose.yml` (local dev and the CI smoke test) now does too, with
the local credentials, and gives `db` `MYSQL_HOST: db`, so CI runs under
the production condition instead of hiding it. (Until 2026-12-19 the root
file kept `healthcheck.sh` and had no `MYSQL_HOST` in `db`, on the belief
that only azure193 needed the workaround.)

**Other effects of `MYSQL_HOST` in `db`**:

- `db/schema.sql` and `db/seed.sql` are `.sql` init files, which the
  entrypoint runs over the socket, so the first-boot init is unaffected.
  Don't add a `.sh` init script without connecting with `-hlocalhost`
  (`MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb -uroot -hlocalhost`): without
  it the script fails, Compose restarts `db`, and the entrypoint skips the
  rest of the init on a half-made volume while `db` still turns healthy.
- A root command run by hand in `db` needs `-hlocalhost`. Dumps, loads and
  migrations as the app user work either way (`docs/agents/db-iterations.md`).
- The production database initialized correctly and needs no rebuild.

As part of the same fix, `MARIADB_AUTO_UPGRADE=1` is now set for `db` in both
compose files (via `.env` for `deploy/docker-compose.yml`, generated in
`cd.yml`'s `configure-env` job; via the `environment:` block for the root
`docker-compose.yml`). It was tried during the azure193 investigation as a
possible healthcheck-recovery mechanism and didn't fix the connection-routing
issue above, but it's being kept permanently regardless: it makes MariaDB run
`mysql_upgrade` automatically on startup whenever the system tables are
behind the running server version, which is the correct standing behavior
for a Docker-managed MariaDB instance that gets version-bumped over time
(like the 11.4 → 12.3 move above) rather than something to only enable
reactively. It's a no-op with negligible startup overhead on fresh installs
and on every startup where no upgrade is needed.

## Traefik 504s: root cause found, restart-on-deploy step removed

A previous version of `cd.yml`'s `deploy` job restarted Traefik
(`docker compose restart` in `/opt/services/traefik`) after every deploy, to
work around intermittent 504s. That was treating a symptom — the actual root
cause has since been found and fixed at the infrastructure level, so the
restart step has been removed.

**Root cause**: satellite-status containers sit on two Docker networks —
their own stack-internal network (`satellite-status_default`) and
`traefik-public`. When a container is attached to multiple networks,
Traefik's Docker provider picks one of them to route traffic to, and it was
picking `satellite-status_default` (`172.20.x.x`) instead of
`traefik-public` (`172.18.x.x`). Traefik itself is only attached to
`traefik-public`, so it couldn't reach the containers via the
`172.20.x.x` address it had chosen — routing to an IP that was UP from the
container's perspective but unreachable from Traefik's. Confirmed via
Traefik's API, which reported `serverStatus: { "http://172.20.0.4:80":
"UP" }` for a backend that was actually unreachable at that address. This
produced persistent 504s despite the containers being healthy and the
Docker labels being correct.

**Fix**: `network: traefik-public` was added to Traefik's Docker provider
config, in the AMSAT IT Internal repo (not this one). This pins Traefik to
always route via the `traefik-public` IP for any container that's on
multiple networks, which is the correct configuration for any multi-stack
setup on azure193 where services join both a stack-internal network and
`traefik-public`. With that fix in place, Traefik's Docker socket event
stream reliably discovers and routes to containers on its own — no restart
needed after a deploy.

**Why the restart step was removed, not just left in place defensively**: it
was masking the real problem rather than fixing it, and it had a real cost —
`docker compose restart` on the shared `traefik` stack causes a brief outage
for every service behind Traefik on azure193 (uptime-kuma today, and
whatever else gets added later), not just satellite-status. That's an
unacceptable side effect to carry indefinitely once the actual fix is
available. This PR should not be merged until the AMSAT IT Internal repo PR adding
`network: traefik-public` is confirmed merged and working in production —
merging this one first would remove the workaround before the real fix is
in place and reintroduce the 504s.

**Note for anyone touching Traefik config on azure193 in the future**:
`docker compose up -d` alone does not pick up changes to a bind-mounted
config file (e.g. `traefik.yml`) on an already-running container —
`docker compose up -d --force-recreate` is required to force Traefik to
reload it.

**If discovery issues resurface** after the network fix is in place, the
manual recovery is still `docker compose restart` run directly in
`/opt/services/traefik/` on azure193 — just not wired into every
satellite-status deploy.
