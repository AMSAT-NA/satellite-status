-- Passkey sign-in for the v2 admin (#75; DB iteration 2b,
-- docs/agents/db-iterations.md, docs/agents/admin-auth.md). api-v2 signs
-- people in with passkeys only (Matt, 2026-12-18): no passwords.
-- Sign-in tables share the auth_ prefix (Matt, 2026-12-18).
--
--   1. user_session becomes auth_session. Dropped and recreated rather
--      than renamed, so its index and foreign key get auth_ names too.
--      It's empty in production: nothing has used api-v2 sign-in yet.
--   2. auth_passkey: each user's registered passkeys (WebAuthn credential
--      id and public key; nothing secret).
--   3. auth_passkey_link: one-time sign-in links an admin makes so a user
--      can register a passkey (SHA-256 of the link's token only).
--   4. auth_passkey_challenge: single-use challenges between asking for a
--      passkey and checking its answer (a few minutes each).
--
-- Run manually against the production database on azure193, BEFORE the
-- frontend-v2 scaffold PR (#114) merges. v1 doesn't use these tables.
-- TAKE A DUMP FIRST (no automatic backups). From
-- /opt/services/satellite-status:
--
--   docker compose exec -T db sh -c 'mariadb-dump -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" --single-transaction "$MYSQL_DATABASE"' \
--     > pre-passkeys.sql
--   docker compose exec -T db sh -c 'mariadb -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
--     < 2026_12_18_passkeys.sql
--
-- Precondition: user_session is empty (SELECT COUNT(*) FROM user_session).
--
-- Impact: drops one empty table and creates four empty ones; nothing else
-- changes. Instant.
--
-- Rollback: 2026_12_18_passkeys_rollback.sql

DROP TABLE `user_session`;

CREATE TABLE `auth_session` (
  `token_hash`   binary(32) NOT NULL,
  `user_id`      int(11)    NOT NULL,
  `created_at`   timestamp  NOT NULL DEFAULT current_timestamp(),
  `last_seen_at` timestamp  NOT NULL DEFAULT current_timestamp(),
  `expires_at`   timestamp  NOT NULL,
  PRIMARY KEY (`token_hash`),
  KEY `idx_auth_session_user_id` (`user_id`),
  CONSTRAINT `fk_auth_session_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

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
