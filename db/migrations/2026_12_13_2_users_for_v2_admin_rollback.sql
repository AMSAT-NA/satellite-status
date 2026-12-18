-- Rollback for 2026_12_13_2_users_for_v2_admin.sql. Drops api-v2's sessions
-- and the new user columns; users added through api-v2 keep their row and
-- password, and become v1 admins again (v1 has no admin flag).

DROP TABLE IF EXISTS `user_session`;

ALTER TABLE users
  DROP KEY `uq_users_wildapricot_contact_id`,
  DROP KEY `uq_users_username`,
  DROP COLUMN `disabled_at`,
  DROP COLUMN `last_login_at`,
  DROP COLUMN `created_at`,
  DROP COLUMN `is_admin`,
  DROP COLUMN `wildapricot_contact_id`,
  DROP COLUMN `callsign`,
  DROP COLUMN `display_name`;
