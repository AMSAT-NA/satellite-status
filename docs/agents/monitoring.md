---
type: Decision Record
title: Uptime Kuma monitors for status.amsat.org
description: Which Kuma monitors watch satellite-status (site, api-v1, api-v2; frontend-v2 deferred), what each one catches, and the exact fields to type in.
tags: [monitoring, kuma, health, ops]
timestamp: 2026-12-20T00:00:00Z
---

# Monitoring (Uptime Kuma)

status.amsat.org is four containers behind one host name (frontend v1,
api v1, api-v2, frontend-v2), routed by path in Traefik. A check on the
home page only proves frontend v1 answers, so each container that serves
the public gets its own monitor at kuma.amsat.org (frontend-v2 waits; see
"Not monitored yet").

Kuma's monitors are set up by hand and are not in any repo
(AMSAT IT Internal repo `docs/runbooks/deploy-service.md`). This file is the
record of what should be there. Retries 1 on every monitor, so a single
slow answer doesn't page anyone.

## The monitors

| Name | Type | URL | Check | Interval |
|---|---|---|---|---|
| satellite-status - site | HTTP(s) | `https://status.amsat.org/` | 200. Certificate Expiry Notification on | 1 minute |
| satellite-status - api-v1 | HTTP(s) - Json Query | `https://status.amsat.org/api/v1/health.php` | Fields below | 5 minutes |
| satellite-status - api-v2 | HTTP(s) | `https://status.amsat.org/api/v2/health` | 200 | 1 minute |

What each one catches:

- **site**: DNS, the certificate, Traefik and frontend v1 (Apache/PHP).
  One certificate covers the host, so only this monitor needs the expiry
  notification.
- **api-v1**: the v1 container, its database connection, and whether
  reports are still arriving. This is the API every listed consumer uses
  (README "Known API consumers").
- **api-v2**: the api-v2 container and its database connection.
  `/api/v2/health` answers 503 when the database is unreachable, so the
  status code alone is enough; no Json Query needed. Passkey sign-in, the
  v2 admin and WildApricot member sign-in all depend on it.

## api-v1 fields (Kuma 2)

`/api/v1/health.php` answers:

- 200, `data.status` `ok`: database reachable, newest report is fresh.
- 200, `data.status` `degraded` with `data.reason` `no_reports` or
  `stale_data`: up, but no report in the last
  `API_HEALTH_STALE_AFTER_SECONDS` (86400, one day; `api/v1/lib/bootstrap.php`).
  Submissions have stopped or the database is empty.
- 503: database unavailable or unhealthy. Kuma reports it as a failed
  request.

Json Query (JSONata):

```
data.reason ? data.status & ": " & data.reason : data.status
```

Condition: `==`

Expected Value (two letters, no spaces or quotes):

```
ok
```

Kuma compares the expected value exactly, with no trimming: a copied
leading or trailing space makes the monitor fail on a healthy site, so
type `ok` by hand. The query has no `"ok"` literal of its own for the same
reason (gpdata hit this; its docs/agents/monitoring.md). Kuma 2's fail
message includes the result, for example
`JSON query does not pass (comparing degraded: stale_data == ok)`, so the
alert says why. Tested through Kuma 2.5.13's own `evaluateJsonQuery`
(`server/jsonata-sandbox.js`, jsonata 2.2.0) on an ok body and on both
degraded reasons. The query has no `$` functions on purpose: a first
version used `$exists(...)`, and a `$` lost in copying gives
`Attempted to invoke a non-function` on a healthy site.

If `stale_data` fires and the site is otherwise fine, check that report
submission works (the status page's report form and `POST` to the v1
API) before anything else. If it turns out a quiet day can legitimately
pass with no reports, raise `API_HEALTH_STALE_AFTER_SECONDS` rather than
dropping the check.

All three were added in Kuma on 2026-12-20.

## Not monitored yet

- frontend-v2 (React Router). Today it serves only the v2 admin
  (`/admin/sign-in`, `/admin/dashboard` and so on) and `/account`, so it
  isn't monitored yet (decided 2026-12-20). Once frontend-v2 serves
  public, non-admin pages, add a monitor on one of those pages, and
  record it in the table above in the same PR.

- The daily gpdata sync (docs/agents/gpdata-sync.md) has no health field,
  so a sync that keeps failing doesn't alert. A freshness field in
  `/api/v1/health.php` or `/api/v2/health` would let the api monitors
  cover it.

## Changing this

Adding a container with its own Traefik route, changing a health
endpoint's body, or changing `API_HEALTH_STALE_AFTER_SECONDS` means
updating this file in the same PR, and the monitors in Kuma by hand.
