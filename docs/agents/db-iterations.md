---
type: Decision Record
title: Database Changes for v2, in Iterations
description: The order of the database changes v2 needs (utf8mb4, users and passkeys for the v2 admin, then the #26 catalog split), and the rules every production migration follows (backup first, safe before or after the code merges).
tags: [db, migrations, v2, agents]
timestamp: 2026-12-13T00:00:00Z
---

# Database Changes for v2, in Iterations

Decided 2026-12-13. The database work for v2 lands in several smaller
migrations instead of one #26 migration, so the v2 admin can be built
before the catalog audit (#26 step 1) is finished.

## Iterations

| # | What | Needs | Migration |
|---|---|---|---|
| 1 | Every table and the database default to `utf8mb4` / `utf8mb4_uca1400_ai_ci` (#26 decision 6) | nothing | `2026_12_13_1_utf8mb4.sql` (ran in production 2026-12-18) |
| 2 | `users` gets #75's columns, plus `user_session` for api-v2 sign-in | nothing | `2026_12_13_2_users_for_v2_admin.sql` (ran in production 2026-12-18) |
| 2b | Passkey sign-in: `auth_passkey`, `auth_passkey_link`, `auth_passkey_challenge`; `user_session` recreated as `auth_session` (admin-auth.md) | iteration 2 | `2026_12_18_passkeys.sql` |
| 2c | WildApricot member sign-in (#44): `users.email` nullable, `users.amsat_member_number`, `auth_session.method` (wildapricot-auth.md) | iteration 2b | `2026_12_18_wildapricot_sign_in.sql` (ran in production 2026-12-18) |
| 3 | The catalog split: `mode_category`, `spacecraft`, `mode`, `spacecraft_mode`, populated from the audit | the catalog audit and #26's open questions | later |
| 4 | Observations point at `spacecraft_mode` (FK, new status vocabulary, comment columns), tables renamed | iteration 3 | later |
| 5 | At the v2 admin release: drop `users.password` (api-v2 is passkeys only, so nothing reads it once v1's admin is gone) | v1 admin retired | later |

- **Iteration 1 changes #26 decision 6.** That decision converted the
  observations table in the same `ALTER` as its new foreign key, to
  rewrite it once. Converting now costs one extra rewrite of the table, a
  few seconds at its size, and unblocks free text (names, comments) in
  every later iteration.
- **The catalog rule still holds.** Once iteration 3 runs, the catalog is
  edited through the v2 admin only (#26 decision 9), so iteration 3 goes
  live with the v2 admin's catalog pages, or the catalog is frozen
  between them.

## Rules for every production migration

Migrations are run by hand on azure193 (the header of each file says
how). There are no automatic backups of the production database
(AMSAT IT Internal repo `docs/backups.md`), so:

1. **Take a dump first** and copy it off the server:
   `docker compose exec -T db sh -c 'mariadb-dump -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" --single-transaction "$MYSQL_DATABASE"' > pre-<migration>.sql`
2. **Run before the code that needs it merges.** A migration must not
   break the code that's running when it's applied. Code that needs a
   migration merges only after it has run in production; say so in the
   PR. No feature flags for this: Matt prefers not to leave switches
   lying around (2026-12-18).
3. **Every migration has a rollback file** (`*_rollback.sql`).
4. **CI proves it:** `migration-dry-run` runs every forward migration in
   order on the production MariaDB version and checks the result matches
   `db/schema.sql` table by table.
5. **`db/schema.sql` is the target state,** written as if every migration
   has run. Until one has run in production, production is behind it;
   record the date it ran in the PR or issue.
6. **Sign-in tables start with `auth_`** (Matt, 2026-12-18): `auth_session`,
   `auth_passkey`, `auth_passkey_link`, `auth_passkey_challenge`. `users`
   keeps its name; everything else refers to it.
7. **No `utf8mb3`** in `db/schema.sql` or in a migration dated after
   iteration 1. CI's `migration-dry-run` job fails on it.
8. **Root commands in `db` need `-hlocalhost`.** `db` reads the same
   `.env` as the apps, so it has `MYSQL_HOST=db`, and the `mariadb` client
   takes that as its default host: without `-h` it connects over TCP to
   itself instead of through the socket, and logins that exist only for
   `localhost` (root, the `healthcheck` user) are refused. Production
   has a random root password (`MARIADB_RANDOM_ROOT_PASSWORD=yes`), so
   there root isn't used at all. Run dumps,
   loads and migrations as the app user, as in rule 1
   (`-u"$MYSQL_USER" -p"$MYSQL_PASSWORD"`), which works over TCP. Where
   root is really needed (local dev only), add `-hlocalhost`, or
   `docker compose exec -e MYSQL_HOST=localhost db ...`. The local
   `docker-compose.yml` sets `MYSQL_HOST: db` in `db` too, so this
   behaves the same locally and in CI. Any init script added to
   `docker-entrypoint-initdb.d` should be `.sql`; a `.sh` one must
   connect with `-hlocalhost` or it fails silently on first boot.
   Background: `CD_NOTES.md` ("`db` healthcheck") and the AMSAT IT Internal repo's
   `docs/agents/CONVENTIONS.md` ("App .env and MariaDB").

## utf8mb4 notes (iteration 1)

- **The server already defaults to utf8mb4.** MariaDB 12.3's
  `character_set_server` / `collation_server` are `utf8mb4` /
  `utf8mb4_uca1400_ai_ci`, so the container needs no extra flags (and its
  `command` isn't changed, which would restart the production database on
  deploy). Production's *database* default is still utf8mb3 from when it
  was created; the migration changes it.
- **frontend-v1 sorts names the way the collation does**
  (`status_name_compare` in `frontend/v1/lib/status_api.php`). The new
  collation puts punctuation before digits, so "AO-7_[U/v]" now sorts
  before "AO-73". `tests/StatusNameOrderTest.php` checks the PHP order
  against the database.
- `CONVERT TO` widens `TEXT` columns to `MEDIUMTEXT`; the migration keeps
  `gpdata_sync_run.detail` as `TEXT` in the same statement.
