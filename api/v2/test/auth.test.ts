import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SIGN_IN_LIMIT_PER_MINUTE } from '../src/routes/auth.js';
import { addUser, newClient, resetUsers, SAME_ORIGIN, signIn, testApp } from './helpers.js';

type App = Awaited<ReturnType<typeof testApp>>;

describe('sign-in routes with ADMIN_ENABLED off', () => {
  it('are not there', async () => {
    const app = await testApp();
    const response = await app.inject({ method: 'POST', url: '/api/v2/auth/sign-in', headers: SAME_ORIGIN, payload: {} });
    expect(response.statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v2/admin/users' })).statusCode).toBe(404);
    await app.close();
  });
});

describe('/api/v2/auth', () => {
  let app: App;

  beforeAll(async () => {
    app = await testApp({ adminEnabled: true });
  });

  afterAll(async () => {
    await resetUsers(app);
    await app.close();
  });

  beforeEach(async () => {
    await resetUsers(app);
    await addUser(app, 'admin', { isAdmin: true });
  });

  const signInAs = (username: string, password: string, headers: Record<string, string> = SAME_ORIGIN) =>
    app.inject({ method: 'POST', url: '/api/v2/auth/sign-in', headers: { ...headers, ...newClient() }, payload: { username, password } });

  it("signs in with a password PHP's password_hash wrote, and sets a strict session cookie", async () => {
    const response = await signInAs('admin', 'password');

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ username: 'admin', is_admin: true });
    expect(response.json().data).not.toHaveProperty('password');
    const cookie = response.cookies.find((c) => c.name === 'amsat_session');
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/' });
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('records the sign-in time', async () => {
    await signInAs('admin', 'password');
    const row = await app.db.selectFrom('users').select('last_login_at').where('username', '=', 'admin').executeTakeFirstOrThrow();
    expect(row.last_login_at).not.toBeNull();
  });

  it('stores only a hash of the session token', async () => {
    const response = await signInAs('admin', 'password');
    const token = response.cookies.find((c) => c.name === 'amsat_session')!.value;
    const rows = await app.db.selectFrom('user_session').select('token_hash').execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).toHaveLength(32);
    expect(rows[0]!.token_hash.toString('base64url')).not.toBe(token);
  });

  it('gives the same answer for a wrong password, an unknown user and a disabled user', async () => {
    await addUser(app, 'gone', { isAdmin: true, disabled: true });
    for (const [username, password] of [
      ['admin', 'wrong'],
      ['nobody', 'password'],
      ['gone', 'password'],
    ] as const) {
      const response = await signInAs(username, password);
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: { code: 'invalid_credentials', message: 'Username or password is incorrect.' },
      });
      expect(response.cookies).toHaveLength(0);
    }
  });

  it('refuses a sign-in from another origin or with no Origin (CSRF)', async () => {
    for (const headers of [{}, { origin: 'https://evil.example' }]) {
      const response = await signInAs('admin', 'password', headers);
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('bad_origin');
    }
  });

  it('rejects a malformed body with the standard error shape', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v2/auth/sign-in', headers: SAME_ORIGIN, payload: { username: 'admin' } });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('invalid_request');
  });

  it('/me returns the signed-in user, and 401 without a session', async () => {
    const { cookie } = await signIn(app, 'admin');
    const me = await app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.username).toBe('admin');

    const anonymous = await app.inject({ method: 'GET', url: '/api/v2/auth/me' });
    expect(anonymous.statusCode).toBe(401);
    const bogus = await app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie: 'amsat_session=nope' } });
    expect(bogus.statusCode).toBe(401);
  });

  it('sign-out ends the session', async () => {
    const { cookie } = await signIn(app, 'admin');
    const out = await app.inject({ method: 'POST', url: '/api/v2/auth/sign-out', headers: { ...SAME_ORIGIN, cookie } });
    expect(out.statusCode).toBe(204);
    expect(out.cookies.find((c) => c.name === 'amsat_session')?.value).toBe('');

    const me = await app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });

  it('ends sessions 12 hours after sign-in, or after 2 idle hours', async () => {
    const { cookie } = await signIn(app, 'admin');
    const me = () => app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie } });

    await app.db.updateTable('user_session').set({ last_seen_at: sql<Date>`NOW() - INTERVAL 119 MINUTE` }).execute();
    expect((await me()).statusCode).toBe(200);
    // That request counted as use, so last_seen_at moved forward.
    await app.db.updateTable('user_session').set({ last_seen_at: sql<Date>`NOW() - INTERVAL 121 MINUTE` }).execute();
    expect((await me()).statusCode).toBe(401);

    const second = await signIn(app, 'admin');
    await app.db.updateTable('user_session').set({ expires_at: sql<Date>`NOW() - INTERVAL 1 SECOND` }).execute();
    expect((await app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: second })).statusCode).toBe(401);
  });

  it('ends a session when its user is disabled', async () => {
    const { cookie } = await signIn(app, 'admin');
    await app.db.updateTable('users').set({ disabled_at: new Date() }).execute();
    expect((await app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie } })).statusCode).toBe(401);
  });
});

describe('sign-in rate limit', () => {
  it(`allows ${SIGN_IN_LIMIT_PER_MINUTE} attempts a minute per client address`, async () => {
    const app = await testApp({ adminEnabled: true });
    await resetUsers(app);
    const attempt = (ip: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v2/auth/sign-in',
        headers: { ...SAME_ORIGIN, 'x-forwarded-for': ip },
        payload: { username: 'nobody', password: 'x' },
      });

    for (let i = 0; i < SIGN_IN_LIMIT_PER_MINUTE; i++) {
      expect((await attempt('192.0.2.1')).statusCode).toBe(401);
    }
    const limited = await attempt('192.0.2.1');
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('rate_limited');
    // Another client isn't affected.
    expect((await attempt('192.0.2.2')).statusCode).toBe(401);
    await app.close();
  });
});
