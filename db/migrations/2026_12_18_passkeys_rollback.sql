-- Rollback for 2026_12_18_passkeys.sql. Drops every registered passkey and
-- unused enrollment link; api-v2 can't sign anyone in afterwards.

DROP TABLE IF EXISTS `webauthn_challenge`;
DROP TABLE IF EXISTS `user_enrollment`;
DROP TABLE IF EXISTS `user_passkey`;
