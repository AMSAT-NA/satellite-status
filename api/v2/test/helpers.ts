import { buildApp, type AppOptions } from '../src/app.js';
import { createEnrollment } from '../src/auth/passkeys.js';
import { NO_PASSWORD } from '../src/auth/users.js';
import type { WildApricotClient, WildApricotMember } from '../src/auth/wildapricot.js';
import { createDatabase } from '../src/db/index.js';
import { SoftAuthenticator, type Ceremony } from './authenticator.js';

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

/**
 * Stands in for WildApricot, which CI can't reach. Set `member` to what the
 * next sign-in returns, or `error` to make it fail. `codes` records the
 * codes and redirect URIs it was given.
 */
export class FakeWildApricot implements WildApricotClient {
  member: WildApricotMember | null = null;
  error: Error | null = null;
  readonly codes: { code: string; redirectUri: string }[] = [];

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL('https://wa.example.org/sys/login/OAuthLogin');
    url.search = new URLSearchParams({ client_id: 'test-client', redirect_uri: redirectUri, scope: 'contacts_me', state }).toString();
    return url.toString();
  }

  async fetchMember(code: string, redirectUri: string): Promise<WildApricotMember> {
    this.codes.push({ code, redirectUri });
    if (this.error !== null) {
      throw this.error;
    }
    if (this.member === null) {
      throw new Error('FakeWildApricot: no member set');
    }
    return this.member;
  }
}

/** The fake every testApp() uses; reset it in beforeEach. */
export const fakeWildApricot = new FakeWildApricot();

export async function testApp(options: Pick<AppOptions, 'gpdataSync'> = {}) {
  return buildApp({ db: createDatabase(testDbConfig()), siteUrl: TEST_SITE_URL, wildApricot: fakeWildApricot, ...options });
}

type TestApp = Awaited<ReturnType<typeof testApp>>;

/** The relying party tests run as: TEST_SITE_URL's host. */
export const TEST_RP_ID = new URL(TEST_SITE_URL).hostname;

/** Each user's software passkey, made the first time signIn needs one. */
const passkeys = new Map<number, SoftAuthenticator>();

/** Empties users, their sessions, passkeys and links. */
export async function resetUsers(app: TestApp) {
  passkeys.clear();
  await app.db.deleteFrom('auth_passkey_challenge').execute();
  await app.db.deleteFrom('auth_passkey_link').execute();
  await app.db.deleteFrom('auth_passkey').execute();
  await app.db.deleteFrom('auth_session').execute();
  await app.db.deleteFrom('users').execute();
}

/** Adds a user (no passkey yet); returns its id. */
export async function addUser(
  app: TestApp,
  username: string,
  options: { isAdmin?: boolean; disabled?: boolean } = {},
): Promise<number> {
  const result = await app.db
    .insertInto('users')
    .values({
      username,
      password: NO_PASSWORD,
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
 * A fresh client address for each request, so tests don't run into the
 * sign-in rate limit, which counts per address.
 */
export function newClient() {
  return { 'x-forwarded-for': `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 254) + 1}` };
}

export function post(app: TestApp, url: string, payload?: object, headers: Record<string, string> = SAME_ORIGIN) {
  return app.inject({ method: 'POST', url, headers: { ...headers, ...newClient() }, ...(payload === undefined ? {} : { payload }) });
}

/**
 * Registers a new software passkey for a user through a real enrollment
 * link (opened, then completed, as the enroll page does). Returns it.
 */
export async function enroll(app: TestApp, userId: number, name = 'Test key'): Promise<SoftAuthenticator> {
  const { token } = await createEnrollment(app.db, userId, null);
  const opened = await post(app, '/api/v2/auth/enrollment/options', { token });
  if (opened.statusCode !== 200) {
    throw new Error(`enrollment/options failed: ${opened.statusCode} ${opened.body}`);
  }
  const authenticator = new SoftAuthenticator(TEST_SITE_URL, TEST_RP_ID);
  const credential = authenticator.create(opened.json().data.options);
  const done = await post(app, '/api/v2/auth/enrollment/complete', { token, name, credential });
  if (done.statusCode !== 200) {
    throw new Error(`enrollment/complete failed: ${done.statusCode} ${done.body}`);
  }
  return authenticator;
}

/** A full passkey sign-in with an authenticator; returns the response. */
export async function passkeySignIn(app: TestApp, authenticator: SoftAuthenticator, ceremony: Ceremony = {}) {
  const started = await post(app, '/api/v2/auth/passkey/options');
  const credential = authenticator.get(started.json().data.options, ceremony);
  return post(app, '/api/v2/auth/passkey/sign-in', { credential });
}

/**
 * Signs a user in with their passkey (registering one first if they have
 * none) and returns the session cookie header for later requests.
 */
export async function signIn(app: TestApp, username: string): Promise<{ cookie: string }> {
  const user = await app.db.selectFrom('users').select('id').where('username', '=', username).executeTakeFirstOrThrow();
  let authenticator = passkeys.get(user.id);
  if (authenticator === undefined) {
    authenticator = await enroll(app, user.id);
    passkeys.set(user.id, authenticator);
  }
  const response = await passkeySignIn(app, authenticator);
  if (response.statusCode !== 200) {
    throw new Error(`sign-in as ${username} failed: ${response.statusCode} ${response.body}`);
  }
  const session = response.cookies.find((c) => c.name === 'amsat_session');
  if (session === undefined) {
    throw new Error('sign-in set no amsat_session cookie');
  }
  return { cookie: `amsat_session=${session.value}` };
}
