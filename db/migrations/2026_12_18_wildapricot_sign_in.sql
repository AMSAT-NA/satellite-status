-- WildApricot member sign-in (#44; docs/agents/wildapricot-auth.md).
-- Members sign in at launch.amsat.org and land in the same users table and
-- sessions as passkey users (Matt, 2026-12-18).
--
--   1. users.email becomes nullable. Members' email addresses are not
--      stored (decision 4 in wildapricot-auth.md); passkey users keep theirs.
--   2. users.amsat_member_number: copied from the member's WildApricot
--      record at each sign-in, so an admin can find a member by the number
--      they know. Indexed, not unique: WildApricot doesn't enforce that.
--   3. auth_session.method: how the session was started. Admin endpoints
--      need a passkey session, so a WildApricot sign-in never opens the
--      admin, even for an admin (decision 2). Existing sessions are all
--      passkey sessions, which the default records.
--
-- Run manually against the production database on azure193, after
-- 2026_12_18_passkeys.sql, and BEFORE the WildApricot sign-in PR merges.
-- v1 and today's api-v2 don't read the new columns, and nothing writes a
-- NULL email until that PR is live. TAKE A DUMP FIRST (no automatic
-- backups). From /opt/services/satellite-status:
--
--   docker compose exec -T db sh -c 'mariadb-dump -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" --single-transaction "$MYSQL_DATABASE"' \
--     > pre-wildapricot.sql
--   docker compose exec -T db sh -c 'mariadb -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
--     < 2026_12_18_wildapricot_sign_in.sql
--
-- Impact: users and auth_session have a handful of rows; instant.
--
-- Rollback: 2026_12_18_wildapricot_sign_in_rollback.sql

ALTER TABLE users
  MODIFY COLUMN `email`               varchar(255) DEFAULT NULL,
  ADD COLUMN    `amsat_member_number` varchar(20)  DEFAULT NULL AFTER `wildapricot_contact_id`,
  ADD KEY       `idx_users_amsat_member_number` (`amsat_member_number`);

ALTER TABLE auth_session
  ADD COLUMN `method` enum('passkey','wildapricot') NOT NULL DEFAULT 'passkey' AFTER `user_id`;
