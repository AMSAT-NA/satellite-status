-- utf8mb4 everywhere (#26 decision 6; DB iteration 1, docs/agents/db-iterations.md).
--
-- Every table was utf8mb3_general_ci while the apps connect as utf8mb4, so a
-- 4-byte character (emoji, some scripts) failed or became "?" on insert.
-- This converts the database default and every table to
-- utf8mb4 / utf8mb4_uca1400_ai_ci, MariaDB's default since 11.5 and what
-- 12.3 uses when none is given. It is case- and accent-insensitive, like
-- utf8mb3_general_ci, so name and callsign matching behave as before.
--
-- Run manually against the production database on azure193. Safe before or
-- after the PR that ships it merges: no code depends on the character set.
-- TAKE A DUMP FIRST (there are no automatic backups). From
-- /opt/services/satellite-status:
--
--   docker compose exec -T db sh -c 'mariadb-dump -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" --single-transaction "$MYSQL_DATABASE"' \
--     > pre-utf8mb4.sql
--   docker compose exec -T db sh -c 'mariadb -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
--     < 2026_12_13_1_utf8mb4.sql
--
-- Impact: each CONVERT TO rewrites its table and blocks writes to it while
-- it runs. `satellite` (the observations) is the only large one; expect
-- seconds. Report submissions during that window wait, they don't fail.
--
-- Rollback: 2026_12_13_1_utf8mb4_rollback.sql (only safe while no 4-byte
-- character has been stored).

ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;

ALTER TABLE satellite_name  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
-- CONVERT TO would widen `detail` from TEXT to MEDIUMTEXT so that it could
-- still hold 65,535 four-byte characters. Its JSON is ASCII and fits as
-- TEXT, so keep the type db/schema.sql declares, in the same rewrite.
ALTER TABLE gpdata_sync_run CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci,
                            MODIFY `detail` text DEFAULT NULL;
ALTER TABLE users           CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
ALTER TABLE satellite       CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
