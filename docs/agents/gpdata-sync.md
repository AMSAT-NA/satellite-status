---
type: Decision Record
title: gpdata-sync from the v2 Admin
description: How the v2 admin's GP data sync page runs a sync (api-v2 calls v1's token-protected endpoint over the internal network) and reads runs, and why the sync itself stays in v1 for now.
tags: [api-v2, admin, gpdata, agents]
timestamp: 2026-12-18T00:00:00Z
---

# gpdata-sync from the v2 Admin

NORAD IDs come only from the AMSAT GP feed (Issue #25). The sync is v1
code (`api/v1/lib/gpdata_sync.php`), run daily by the scheduler in the
`api` image and on demand through `POST /api/v1/gpdata-sync.php`, which
needs `Authorization: Bearer <GPDATA_SYNC_TOKEN>`. Every run is a row in
`gpdata_sync_run`.

The feed is gpdata's OMM JSON bulletin at
`https://orbdata.amsat.org/gpdata/current/daily-bulletin.json`, set in
the `GPDATA_FEED_URL` repository variable (no default in the code). It
moved there from newark192.amsat.org in December 2026, when gpdata moved
to azure193 (AMSAT-NA/gpdata).

The v2 admin's GP data sync page (`/admin/gpdata-sync`, #75) replaces
v1's dashboard "Sync now" button. Decided 2026-12-18.

## How it works

- **Reading runs:** api-v2 reads `gpdata_sync_run` itself
  (`GET /api/v2/admin/gpdata-sync`, and the dashboard's last run).
- **Sync now:** `POST /api/v2/admin/gpdata-sync` (admins only, same-origin)
  calls v1's endpoint at `API_V1_INTERNAL_URL` (`http://api/api/v1` on the
  compose network) with `GPDATA_SYNC_TOKEN`, waits for it (90 s limit),
  then returns the recorded run. 409 while another run holds the lock;
  502 if v1 fails or can't be reached; 503 if either setting is missing.
- **The token never reaches the browser.** v1's frontend held it before;
  now only the `api` and `api-v2` containers need it.

## Why the sync stays in v1

- **One implementation.** The daily run is PHP in the `api` image. Porting
  the sync to TypeScript for the button alone would mean two copies of
  the matching rules, which must agree.
- It's a narrow, already-tested call (`tests/GpdataSyncTest.php`).
- This fits the dividing line: the *admin page* is v2; v1 keeps code it
  already has (`api-v1-v2-dividing-line.md`).

## Later

Move the sync into api-v2 (or wherever the gpdata work lands) when the
#26 catalog split changes what it writes: it will set
`spacecraft.norad_cat_id` instead of every `satellite_name` row, and the
"not in the feed" list becomes active spacecraft only (#26 decision 11).
Then the daily scheduler moves too, and v1's endpoint and
`GPDATA_SYNC_TOKEN` can go.
