-- Rollback for 2026_12_18_passkeys.sql. Drops every registered passkey,
-- unused sign-in link and session, and puts back the empty user_session
-- table from 2026_12_13_2_users_for_v2_admin.sql. api-v2 can't sign anyone
-- in afterwards.

DROP TABLE IF EXISTS `auth_passkey_challenge`;
DROP TABLE IF EXISTS `auth_passkey_link`;
DROP TABLE IF EXISTS `auth_passkey`;
DROP TABLE IF EXISTS `auth_session`;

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
