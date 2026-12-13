-- Users for the v2 admin (#75; DB iteration 2, docs/agents/db-iterations.md,
-- docs/agents/admin-auth.md).
--
--   1. users gets #75's columns. Every existing account is an admin, so
--      existing rows get is_admin = 1; new rows default to 0.
--      `password` keeps its name: frontend-v1's admin/login.php reads it
--      until the v1 admin is retired (iteration 5 renames it).
--   2. user_session: api-v2's sign-in sessions (SHA-256 of the token only).
--
-- Run manually against the production database on azure193, after
-- 2026_12_13_1_utf8mb4.sql. Safe before or after the PR that ships it merges:
-- v1 ignores the new columns, and api-v2's sign-in routes stay off until
-- ADMIN_ENABLED=true. TAKE A DUMP FIRST (no automatic backups). From
-- /opt/services/satellite-status:
--
--   docker compose exec -T db sh -c 'mariadb-dump -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" --single-transaction "$MYSQL_DATABASE"' \
--     > pre-users-v2.sql
--   docker compose exec -T db sh -c 'mariadb -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
--     < 2026_12_13_2_users_for_v2_admin.sql
--
-- Precondition: usernames are unique. If the ALTER fails on uq_users_username,
-- SELECT username, COUNT(*) FROM users GROUP BY username HAVING COUNT(*) > 1
-- lists the duplicates to resolve first. Nothing is changed when it fails.
--
-- Impact: users has a handful of rows; expect well under a second.
-- created_at for existing rows is the time this runs (no earlier record).
--
-- Rollback: 2026_12_13_2_users_for_v2_admin_rollback.sql

ALTER TABLE users
  ADD COLUMN `display_name`           varchar(255)     DEFAULT NULL AFTER `email`,
  ADD COLUMN `callsign`               varchar(15)      DEFAULT NULL AFTER `display_name`,
  ADD COLUMN `wildapricot_contact_id` int(10) unsigned DEFAULT NULL AFTER `callsign`,
  ADD COLUMN `is_admin`               tinyint(1)       NOT NULL DEFAULT 0 AFTER `wildapricot_contact_id`,
  ADD COLUMN `created_at`             timestamp        NOT NULL DEFAULT current_timestamp() AFTER `is_admin`,
  ADD COLUMN `last_login_at`          timestamp        NULL DEFAULT NULL AFTER `created_at`,
  ADD COLUMN `disabled_at`            timestamp        NULL DEFAULT NULL AFTER `last_login_at`,
  ADD UNIQUE KEY `uq_users_username` (`username`),
  ADD UNIQUE KEY `uq_users_wildapricot_contact_id` (`wildapricot_contact_id`);

UPDATE users SET is_admin = 1;

CREATE TABLE `user_session` (
  `token_hash`   binary(32) NOT NULL,
  `user_id`      int(11)    NOT NULL,
  `created_at`   timestamp  NOT NULL DEFAULT current_timestamp(),
  `last_seen_at` timestamp  NOT NULL DEFAULT current_timestamp(),
  `expires_at`   timestamp  NOT NULL,
  PRIMARY KEY (`token_hash`),
  KEY `idx_user_session_user_id` (`user_id`),
  CONSTRAINT `fk_user_session_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;
