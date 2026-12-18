-- Rollback for 2026_12_18_wildapricot_sign_in.sql. Signs out every member
-- (their sessions are deleted) and drops the member number. Members' user
-- rows stay; their email is set to '' so the column can be NOT NULL again.

DELETE FROM auth_session WHERE method = 'wildapricot';

ALTER TABLE auth_session
  DROP COLUMN `method`;

UPDATE users SET email = '' WHERE email IS NULL;

ALTER TABLE users
  DROP KEY    `idx_users_amsat_member_number`,
  DROP COLUMN `amsat_member_number`,
  MODIFY COLUMN `email` varchar(255) NOT NULL;
