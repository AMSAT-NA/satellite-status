import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/index.js';

/**
 * The test database: the CI MariaDB service loaded with db/schema.sql,
 * reached through the same TEST_DB_* variables PHPUnit uses.
 */
export function testDbConfig() {
  const env = process.env;
  return {
    host: env['TEST_DB_HOST'] ?? '127.0.0.1',
    port: Number(env['TEST_DB_PORT'] ?? 3306),
    user: env['TEST_DB_USER'] ?? 'satstatus',
    password: env['TEST_DB_PASS'] ?? 'satstatus',
    database: env['TEST_DB_NAME'] ?? 'satstatus',
  };
}

/** SITE_URL for tests; any origin works, the links are built from it. */
export const TEST_SITE_URL = 'https://status.example.org';

export async function testApp(options: { adminEnabled?: boolean } = {}) {
  return buildApp({ db: createDatabase(testDbConfig()), siteUrl: TEST_SITE_URL, ...options });
}

type TestApp = Awaited<ReturnType<typeof testApp>>;

/** Bcrypt hash of "password", as PHP's password_hash wrote it (tests/TestCase.php). */
export const PHP_PASSWORD_HASH = '$2y$10$HAEfSuuDdryK.SjjOmBiv.iJzhtDQUtvJmjYqCeRQz05RW5h0mG9e';

/** Empties users and sessions. */
export async function resetUsers(app: TestApp) {
  await app.db.deleteFrom('user_session').execute();
  await app.db.deleteFrom('users').execute();
}

/** Adds a user whose password is "password"; returns its id. */
export async function addUser(
  app: TestApp,
  username: string,
  options: { isAdmin?: boolean; disabled?: boolean } = {},
): Promise<number> {
  const result = await app.db
    .insertInto('users')
    .values({
      username,
      password: PHP_PASSWORD_HASH,
      email: `${username}@example.com`,
      is_admin: options.isAdmin === true ? 1 : 0,
      disabled_at: options.disabled === true ? new Date() : null,
    })
    .executeTakeFirstOrThrow();
  return Number(result.insertId);
}

/** Headers a page on the status site sends. */
export const SAME_ORIGIN = { origin: TEST_SITE_URL };

/**
 * A fresh client address for each sign-in, so tests don't run into the
 * sign-in rate limit, which counts per address.
 */
export function newClient() {
  return { 'x-forwarded-for': `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 254) + 1}` };
}

/** Signs in and returns the session cookie header for later requests. */
export async function signIn(app: TestApp, username: string, password = 'password'): Promise<{ cookie: string }> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v2/auth/sign-in',
    headers: { ...SAME_ORIGIN, ...newClient() },
    payload: { username, password },
  });
  if (response.statusCode !== 200) {
    throw new Error(`sign-in as ${username} failed: ${response.statusCode} ${response.body}`);
  }
  const session = response.cookies.find((c) => c.name === 'amsat_session');
  if (session === undefined) {
    throw new Error('sign-in set no amsat_session cookie');
  }
  return { cookie: `amsat_session=${session.value}` };
}
