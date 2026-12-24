## Name
Satellite Status App and API

## Description
This is a project space for development of the Satellite Status App and API, hosted at https://status.amsat.org.

## Repository structure

```
satellite-status/
├── frontend/
│   ├── v1/               # PHP frontend (status page, submit form, admin)
│   │   └── Dockerfile    # builds the frontend container
│   └── v2/               # frontend-v2 placeholder (not built yet)
├── api/
│   ├── v2/               # api-v2: TypeScript (Node, Fastify, Kysely); also serves the /api versions index (#38)
│   └── v1/               # PHP REST API: everything for the v1 API container
│       ├── Dockerfile    # builds the API container (build context: api/v1)
│       ├── docker/       # image-only files: gpdata-sync CLI job, crontab, entrypoint
│       ├── overview.php  # HTML API documentation
│       └── docs.php      # Swagger UI
├── db/schema.sql         # database schema
├── db/seed.sql           # local dev seed data
├── tests/                # PHPUnit + Playwright test suites
├── docker-compose.yml    # local dev stack
├── CHANGELOG
└── ACKNOWLEDGMENTS.md    # credits for the status page and API
```

## Installation

**Requires:** Docker

The app is configured entirely via environment variables — there is no config file to edit.

| Variable | Description |
|---|---|
| `SITE_URL` | Public base URL of the deployed site, scheme + host, no trailing slash (e.g. `https://status.amsat.org`). Set to the **same value** for both the `frontend` and `api` containers in production — both are reached through the same host, and the API derives its own base URL (`$SITE_URL/api/v1`) from it. Apache in both containers also builds its own redirects from it (e.g. `/api/v1` → `$SITE_URL/api/v1/`), so they keep `https` behind Traefik. Local Docker dev is the one exception: see [Local Docker](#local-docker) below for why frontend and API use different `SITE_URL` values there. |
| `MYSQL_HOST` | Database hostname |
| `MYSQL_USER` | Database username |
| `MYSQL_PASSWORD` | Database password |
| `MYSQL_DATABASE` | Database name |
| `GPDATA_FEED_URL` | **Required.** Address of the AMSAT GP feed that gpdata-sync reads NORAD catalog numbers from (must be `https://`). It has no default in the code; this is the only place it's defined. Current value: `https://orbdata.amsat.org/gpdata/current/daily-bulletin.json` (gpdata on azure193; it was on newark192.amsat.org until December 2026). In this repo it's the **repository variable** `GPDATA_FEED_URL` (Settings → Secrets and variables → Actions → Variables): CD writes it to the server's `.env`, and CI's `check-gpdata-feed` job fails if it's empty or doesn't serve a valid feed. Without it, sync runs abort and record why. Read by the `api` container. |
| `GPDATA_SYNC_TOKEN` | **Required for on-demand sync.** Shared secret for `POST /api/v1/gpdata-sync.php`, which the v2 admin's **Sync now** (`/admin/gpdata-sync`) calls through api-v2; send as `Authorization: Bearer <token>`. In this repo it's the **repository secret** `GPDATA_SYNC_TOKEN` (Settings → Secrets and variables → Actions → Secrets), written to `.env` by CD and read by the `api` and `api-v2` containers (api-v2 reaches v1 at `API_V1_INTERNAL_URL`, set in `deploy/docker-compose.yml`). Generate with `openssl rand -hex 32`. CI's `check-gpdata-feed` job fails if it's missing or shorter than 32 characters; it's the only secret passed to CI (explicitly, not `secrets: inherit`). Without it, the endpoint returns `503 sync_not_configured`; the daily scheduled sync doesn't need it. |

Pass these to the container at runtime (e.g. via `docker run -e`, `docker compose`, or your orchestrator's secret/env injection).

The database schema is in `db/schema.sql`. Apply it to a MariaDB/MySQL instance before first run.

For local development, see the [Local Docker](#local-docker) section below — `docker compose up` wires everything together automatically.

## Local Docker

The local stack runs three containers: `frontend`, `api`, and `db`.  Frontend
and API are on **separate ports** for simplicity — no local routing proxy is
needed. Because there's no shared host, `docker-compose.yml` gives each
container its own default `SITE_URL` (`http://localhost:8080` for frontend,
`http://localhost:8081` for api) so links and API self-links resolve
correctly on the port each service is actually reachable at. This is a
local-dev-only difference — production sets one `SITE_URL` for both. Override
either with a `SITE_URL` environment variable before running `docker compose
up` if you need to point the stack at a specific value (this is also how CI's
smoke test proves URL construction is correct for a production-shaped
`SITE_URL`; see `.github/workflows/ci.yml`'s `docker-compose-smoke` job).
Note that Docker Compose also auto-loads a `.env` file from this directory if
one exists (separately from the `env_file:` mechanism `deploy/docker-compose.yml`
uses) — if you've created a root-level `.env` here for some other reason and
it sets `SITE_URL`, that value silently wins over the port-specific defaults
below.

```sh
docker compose up -d --build
```

Then visit:

| Service | URL |
|---|---|
| Frontend (status page) | http://localhost:8080 |
| API versions index (api-v2) | http://localhost:8082/api/ |
| api-v2 health / Swagger UI | http://localhost:8082/api/v2/health, http://localhost:8082/api/v2/docs |
| API documentation | http://localhost:8081/api/v1/overview.php |
| API Swagger UI | http://localhost:8081/api/v1/docs.php |
| API example | http://localhost:8081/api/v1/satellites.php |
| MariaDB | `localhost:3307`, database `satellite_status`, user `satellite`, password `satellite` |

The admin login is `admin` / `password` for local development only.

Stop the stack with:

```sh
docker compose down
```

## Testing

Run the PHPUnit integration tests (starts a local PHP dev server; no Docker required):

```sh
# install deps first (once)
curl -sS https://getcomposer.org/installer | php -- --quiet
php composer.phar install

cp tests/fixtures/config.test.php frontend/v1/config.php
cp tests/fixtures/config.test.php api/v1/config.php
php -S 127.0.0.1:8000 -t . tests/fixtures/router.php &
vendor/bin/phpunit --configuration tests/phpunit.xml --colors=auto
```

Run the browser compatibility tests:

```sh
npm install
npx playwright install chromium
npx playwright test --config tests/playwright.config.js
```

## Usage
- Visit `$SITE_URL` (set via environment variable) to see the status page.
- Utilize the API at `$SITE_URL/api/v1`.

## API
The public API lives under `/api/v1` and is documented at `/api/v1/overview.php`. `/api/` is a machine-readable index of available API versions (served by api-v2, which is in development at `/api/v2`); it points at versioned base URLs and is never an alias for "the latest" version.
Public Swagger documentation is available at `/api/v1/docs.php`.

**Building on the API?** Read the [usage guidelines](https://status.amsat.org/api/v1/overview.php#usage) first: identify your client with a descriptive `User-Agent`, poll no more often than every 5 minutes, and submit only real observations made by the operator whose callsign the report carries (apps submitting on their users' behalf are welcome). Report data is available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) with attribution.

### Known API consumers
Projects known to use the API. Building something on it? Open an issue or PR, or email IT@amsat.org, to be listed (or removed).

| Project | Website | Developer |
|---|---|---|
| Ionaut | [App Store](https://apps.apple.com/app/id6791164341) | Reiner Klohn, A65RW |
| QSL Shack | [qslshack.com](https://qslshack.com) | Jon, KN4DZD |
| Ham Satting | [unixeer.com](https://unixeer.com) | Unixeer |
| Look4Sat | [GitHub](https://github.com/rt-bishop/Look4Sat) | Arty Bishop |
| OscarWatch | [GitHub](https://github.com/magicbug/OscarWatch-Tracker) | Peter Goodhall |
| SkyRoof | [ve3nea.github.io/SkyRoof](https://ve3nea.github.io/SkyRoof) | Alex Shovkoplyas, VE3NEA |
| ArkSignal | [arksignal.net](https://arksignal.net) | ArkSignal |
| Rinko (QQ/Telegram bot) | [GitHub](https://github.com/Ives-Natsume) | Ives-Natsume |
| SatPass Planner | [GitHub](https://github.com/Tuareg0xFFFF/SatPass-PUB-) | Tuareg0xFFFF |

Available API surfaces:
- `GET /api/v1/catalog.php` lists satellites with links and optional report statistics.
- `GET /api/v1/reports.php` searches recent reports by satellite, time window, callsign, grid square, and status.
- `POST /api/v1/reports.php` submits a status report using JSON or form data.
- `GET /api/v1/summary.php` returns report counts by satellite and status.
- `GET /api/v1/statuses.php` lists the canonical report values.
- `GET /api/v1/health.php` checks API and database availability.
- `GET /api/v1/openapi.php` returns the OpenAPI 3.0 document.
- `GET /api/v1/satellites.php` remains available as a legacy-compatible satellite catalog array.
- `GET /api/v1/sat_info.php` remains available as a legacy-compatible report array.

Example:

```sh
curl "$SITE_URL/api/v1/reports.php?name=AO-91&hours=24&limit=25"
```

## Support (in order of preference)
1. Create an Issue on the [Project's GitHub page](https://github.com/AMSAT-NA/satellite-status/issues)
2. Post in AMSAT Discord Server #open-source-dev channel.
3. E-mail IT@amsat.org

## Contributing
- All ideas/contributions are open to discussion. Join us in the AMSAT Discord channel #open-source-dev.
- PRs for break/fix also welcome!

## License
Copyright Radio Amateur Satellite Corporation (AMSAT) and contributors.

The source code in this repository is licensed under the [Apache License 2.0](LICENSE). Contributions are accepted under the same license (see section 5 of the license).

Status report data served by the API is licensed separately, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [API usage guidelines](https://status.amsat.org/api/v1/overview.php#usage) for attribution and acceptable use.

Third-party components keep their own licenses: Parsedown (MIT, `frontend/v1/lib/Parsedown-LICENSE.txt`).
