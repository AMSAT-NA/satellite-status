-- AMSAT Satellite Status Page -- database schema
--
-- Mirrors the production schema as of 2026-08-08 (MariaDB 10.11.14).
-- Derived from a mysqldump --no-data of the live database, with the
-- dump preamble, DROP TABLE / IF EXISTS statements, and AUTO_INCREMENT
-- state values removed. Column order, types, defaults, character sets,
-- and storage engines mirror production exactly -- please keep them in
-- sync if you change the live schema.
--
-- Since 2026-12 this file is the TARGET state: every migration in
-- db/migrations/ applied. Production catches up when each migration is run
-- by hand (docs/agents/db-iterations.md). All tables are
-- utf8mb4 / utf8mb4_uca1400_ai_ci (2026_12_13_1_utf8mb4.sql); CI fails on
-- the old 3-byte character set here.

CREATE TABLE `satellite` (
  `name`         char(25)                                                                DEFAULT NULL,
  `longname`     char(25)                                                                DEFAULT NULL,
  `upmode`       enum('A','B','J','K','L','S','T','V','U','C','X')                       DEFAULT NULL,
  `downmode`     enum('A','B','J','K','L','S','T','V','U','C','X')                       DEFAULT NULL,
  -- `day`/`hour`/`period` are a frozen historical archive (Issue #24).
  -- Nothing writes to them anymore -- `observation_time` is the source of
  -- truth for when a report happened. Kept structurally so old data
  -- isn't silently dropped; not dropped in this migration.
  `day`          date                                                                    DEFAULT NULL,
  `hour`         int(11)                                                                 DEFAULT NULL,
  `period`       int(11)                                                                 DEFAULT NULL,
  `callsign`     char(15)                                                                DEFAULT NULL,
  `report`       enum('Heard','Not Heard','Telemetry Only','Crew Active')                DEFAULT NULL,
  `id`           int(11)                                                                 NOT NULL AUTO_INCREMENT,
  `grid_square`  varchar(6)                                                              DEFAULT NULL,
  -- When the satellite activity happened (source of truth going forward,
  -- Issue #24). Backfilled for historical rows from day/hour/period at
  -- 15-minute precision; see db/migrations/.
  `observation_time` timestamp                                                           NOT NULL,
  -- When the report was received by the server. Always DB-default or an
  -- explicit NOW() at insert time -- never accepted from request
  -- payloads. NULL for backfilled historical rows (no honest value).
  `submission_time` timestamp                                                            NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_satellite_name_callsign_observation_time` (`name`, `callsign`, `observation_time`),
  KEY `idx_satellite_observation_time` (`observation_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `satellite_name` (
  `id`                int(11)      NOT NULL AUTO_INCREMENT,
  `name`              varchar(255) NOT NULL,
  `html_element_name` varchar(255) NOT NULL,
  `website`           varchar(255) NOT NULL,
  -- Issue #25: NORAD catalog number (GP/OMM NORAD_CAT_ID), from the AMSAT
  -- GP feed only (gpdata-sync). Shared by all mode rows of one spacecraft;
  -- NULL until the spacecraft appears in the feed with an ID.
  `norad_cat_id`      int(10) unsigned DEFAULT NULL,
  `date_changed`      timestamp    NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

-- Issue #25: one row per gpdata-sync run (scheduled or manual), so the
-- admin page -- and possibly a future public GET /api/v1/gpdata-sync -- can
-- show what the last run did. detail is JSON: changed IDs, catalog
-- spacecraft not in the feed, ambiguous matches, abort reason.
CREATE TABLE `gpdata_sync_run` (
  `id`             int(11)                                   NOT NULL AUTO_INCREMENT,
  `trigger_source` enum('scheduled','manual')                NOT NULL,
  `status`         enum('running','ok','aborted','error')    NOT NULL DEFAULT 'running',
  `started_at`     timestamp                                 NOT NULL DEFAULT current_timestamp(),
  `finished_at`    timestamp                                 NULL DEFAULT NULL,
  `feed_records`   int(10) unsigned                          DEFAULT NULL,
  `matched`        int(10) unsigned                          DEFAULT NULL,
  `changed`        int(10) unsigned                          DEFAULT NULL,
  `detail`         text                                      DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_gpdata_sync_run_started_at` (`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

-- Everyone who can sign in (#75, docs/agents/admin-auth.md). `password` is
-- a bcrypt hash; frontend-v1's admin/login.php still reads it by this name.
-- Only is_admin = 1 users can use the v2 admin; disabled_at blocks sign-in.
CREATE TABLE `users` (
  `id`                     int(11)          NOT NULL AUTO_INCREMENT,
  `username`               varchar(255)     NOT NULL,
  `password`               varchar(255)     NOT NULL,
  `email`                  varchar(255)     DEFAULT NULL,
  `display_name`           varchar(255)     DEFAULT NULL,
  `callsign`               varchar(15)      DEFAULT NULL,
  `wildapricot_contact_id` int(10) unsigned DEFAULT NULL,
  `amsat_member_number`    varchar(20)      DEFAULT NULL,
  `is_admin`               tinyint(1)       NOT NULL DEFAULT 0,
  `created_at`             timestamp        NOT NULL DEFAULT current_timestamp(),
  `last_login_at`          timestamp        NULL DEFAULT NULL,
  `disabled_at`            timestamp        NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_username` (`username`),
  UNIQUE KEY `uq_users_wildapricot_contact_id` (`wildapricot_contact_id`),
  KEY `idx_users_amsat_member_number` (`amsat_member_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

-- api-v2 sign-in sessions (docs/agents/admin-auth.md). Only the SHA-256 of
-- the cookie's token is stored. Expires at expires_at (12 h after sign-in)
-- or 2 h after last_seen_at, whichever comes first.
CREATE TABLE `auth_session` (
  `token_hash`   binary(32) NOT NULL,
  `user_id`      int(11)    NOT NULL,
  -- How the session started. Admin endpoints need a passkey session.
  `method`       enum('passkey','wildapricot') NOT NULL DEFAULT 'passkey',
  `created_at`   timestamp  NOT NULL DEFAULT current_timestamp(),
  `last_seen_at` timestamp  NOT NULL DEFAULT current_timestamp(),
  `expires_at`   timestamp  NOT NULL,
  PRIMARY KEY (`token_hash`),
  KEY `idx_auth_session_user_id` (`user_id`),
  CONSTRAINT `fk_auth_session_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

-- Passkeys, sign-in links and WebAuthn challenges for api-v2 sign-in
-- (db/migrations/2026_12_18_passkeys.sql, docs/agents/admin-auth.md).
CREATE TABLE `auth_passkey` (
  `id`            int(11)          NOT NULL AUTO_INCREMENT,
  `user_id`       int(11)          NOT NULL,
  -- WebAuthn credential ids are at most 1023 bytes.
  `credential_id` varbinary(1023)  NOT NULL,
  `public_key`    blob             NOT NULL,
  `sign_count`    int(10) unsigned NOT NULL DEFAULT 0,
  -- Comma-separated hints from the browser (internal, hybrid, usb, ...).
  `transports`    varchar(255)     DEFAULT NULL,
  -- What the user called it, e.g. "MacBook" or "YubiKey".
  `name`          varchar(100)     NOT NULL,
  `backed_up`     tinyint(1)       NOT NULL DEFAULT 0,
  `created_at`    timestamp        NOT NULL DEFAULT current_timestamp(),
  `last_used_at`  timestamp        NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_auth_passkey_credential_id` (`credential_id`),
  KEY `idx_auth_passkey_user_id` (`user_id`),
  CONSTRAINT `fk_auth_passkey_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `auth_passkey_link` (
  `token_hash` binary(32) NOT NULL,
  `user_id`    int(11)    NOT NULL,
  -- The admin who made the link; NULL when made on the server (break-glass).
  `created_by` int(11)    DEFAULT NULL,
  `created_at` timestamp  NOT NULL DEFAULT current_timestamp(),
  `expires_at` timestamp  NOT NULL,
  PRIMARY KEY (`token_hash`),
  KEY `idx_auth_passkey_link_user_id` (`user_id`),
  KEY `idx_auth_passkey_link_created_by` (`created_by`),
  CONSTRAINT `fk_auth_passkey_link_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_auth_passkey_link_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `auth_passkey_challenge` (
  `challenge`  binary(32)                    NOT NULL,
  `purpose`    enum('sign_in','enrollment')  NOT NULL,
  -- Enrollment challenges belong to the user being enrolled.
  `user_id`    int(11)                       DEFAULT NULL,
  `expires_at` timestamp                     NOT NULL,
  PRIMARY KEY (`challenge`),
  KEY `idx_auth_passkey_challenge_user_id` (`user_id`),
  CONSTRAINT `fk_auth_passkey_challenge_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;
