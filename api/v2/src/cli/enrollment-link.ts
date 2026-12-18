/**
 * Break-glass: prints a passkey enrollment link for a user, from the
 * server, without signing in (docs/agents/admin-auth.md). For the first
 * passkeys after deploy, and for an admin who has lost every passkey.
 * Anyone who can run this already controls the server and its database.
 *
 * On azure193, from /opt/services/satellite-status:
 *
 *   docker compose exec api-v2 node dist/cli/enrollment-link.js <username>
 */
import { loadConfig } from '../config.js';
import { createDatabase } from '../db/index.js';
import { createEnrollment, enrollmentUrl, ENROLLMENT_HOURS } from '../auth/passkeys.js';

const username = process.argv[2];
if (username === undefined || process.argv.length !== 3) {
  console.error('Usage: node dist/cli/enrollment-link.js <username>');
  process.exit(2);
}

const config = loadConfig();
const db = createDatabase(config.db);
try {
  const user = await db.selectFrom('users').select(['id', 'username', 'is_admin', 'disabled_at']).where('username', '=', username).executeTakeFirst();
  if (user === undefined) {
    console.error(`No user named "${username}".`);
    process.exitCode = 1;
  } else if (user.disabled_at !== null) {
    console.error(`"${username}" is disabled. Enable them first.`);
    process.exitCode = 1;
  } else {
    const { token, expiresAt } = await createEnrollment(db, user.id, null);
    console.log(`Enrollment link for ${user.username}${user.is_admin === 1 ? ' (admin)' : ''}, valid ${ENROLLMENT_HOURS} hours (until ${expiresAt.toISOString()}):`);
    console.log('');
    console.log(`  ${enrollmentUrl(config.siteUrl, token)}`);
    console.log('');
    console.log('It works once and replaces any earlier unused link for this user. Send it privately.');
  }
} finally {
  await db.destroy();
}
