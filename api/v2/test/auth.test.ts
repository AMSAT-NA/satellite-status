import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createEnrollment, ENROLLMENT_HOURS } from '../src/auth/passkeys.js';
import { SIGN_IN_LIMIT_PER_MINUTE } from '../src/routes/auth.js';
import { SoftAuthenticator } from './authenticator.js';
import {
  addUser,
  enroll,
  passkeySignIn,
  post,
  resetUsers,
  SAME_ORIGIN,
  signIn,
  TEST_RP_ID,
  TEST_SITE_URL,
  testApp,
} from './helpers.js';

type App = Awaited<ReturnType<typeof testApp>>;

describe('/api/v2/auth', () => {
  let app: App;
  let adminId: number;

  beforeAll(async () => {
    app = await testApp();
  });

  afterAll(async () => {
    await resetUsers(app);
    await app.close();
  });

  beforeEach(async () => {
    await resetUsers(app);
    adminId = await addUser(app, 'admin', { isAdmin: true });
  });

  describe('enrollment links', () => {
    it('lets the user register a passkey, signs them in, and works only once', async () => {
      const { token, expiresAt } = await createEnrollment(app.db, adminId, null);
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(expiresAt.getTime() - Date.now()).toBeGreaterThan((ENROLLMENT_HOURS - 1) * 3600_000);

      const opened = await post(app, '/api/v2/auth/enrollment/options', { token });
      expect(opened.statusCode).toBe(200);
      const { user, options } = opened.json().data;
      expect(user).toEqual({ username: 'admin', display_name: null });
      expect(options).toMatchObject({
        rp: { id: TEST_RP_ID, name: 'AMSAT - Satellite Status' },
        user: { name: 'admin' },
        attestation: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });

      const authenticator = new SoftAuthenticator(TEST_SITE_URL, TEST_RP_ID);
      const done = await post(app, '/api/v2/auth/enrollment/complete', {
        token,
        name: '  MacBook  ',
        credential: authenticator.create(options),
      });
      expect(done.statusCode).toBe(200);
      expect(done.json().data).toMatchObject({ username: 'admin', is_admin: true });
      expect(done.cookies.find((c) => c.name === 'amsat_session')).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict' });

      const stored = await app.db.selectFrom('auth_passkey').selectAll().execute();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ user_id: adminId, name: 'MacBook', transports: 'internal,hybrid' });
      expect(stored[0]!.credential_id.toString('base64url')).toBe(authenticator.id);

      const again = await post(app, '/api/v2/auth/enrollment/options', { token });
      expect(again.statusCode).toBe(404);
      expect(again.json().error.code).toBe('invalid_link');
    });

    it('stores only a hash of the link token', async () => {
      const { token } = await createEnrollment(app.db, adminId, null);
      const rows = await app.db.selectFrom('auth_passkey_link').select('token_hash').execute();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.token_hash).toHaveLength(32);
      expect(rows[0]!.token_hash.toString('base64url')).not.toBe(token);
    });

    it('refuses an expired link, a replaced link, an unknown one, and one for a disabled user', async () => {
      const expired = await createEnrollment(app.db, adminId, null);
      await app.db.updateTable('auth_passkey_link').set({ expires_at: sql<Date>`NOW() - INTERVAL 1 SECOND` }).execute();

      const replaced = await createEnrollment(app.db, adminId, null);
      await createEnrollment(app.db, adminId, null);

      const goneId = await addUser(app, 'gone', { isAdmin: true });
      const disabled = await createEnrollment(app.db, goneId, null);
      await app.db.updateTable('users').set({ disabled_at: new Date() }).where('id', '=', goneId).execute();

      for (const token of [expired.token, replaced.token, disabled.token, 'A'.repeat(43)]) {
        const response = await post(app, '/api/v2/auth/enrollment/options', { token });
        expect(response.statusCode).toBe(404);
        expect(response.json().error.message).toMatch(/Ask an admin for a new one/);
      }
    });

    it('refuses a passkey made without unlocking it, or for another site', async () => {
      for (const ceremony of [{ userVerified: false }, { origin: 'https://evil.example' }]) {
        const { token } = await createEnrollment(app.db, adminId, null);
        const opened = await post(app, '/api/v2/auth/enrollment/options', { token });
        const authenticator = new SoftAuthenticator(TEST_SITE_URL, TEST_RP_ID);
        const done = await post(app, '/api/v2/auth/enrollment/complete', {
          token,
          name: 'Key',
          credential: authenticator.create(opened.json().data.options, ceremony),
        });
        expect(done.statusCode).toBe(422);
        expect(done.json().error.code).toBe('passkey_not_accepted');
        expect(done.cookies).toHaveLength(0);
      }
      expect(await app.db.selectFrom('auth_passkey').selectAll().execute()).toHaveLength(0);
    });

    it("won't take another user's challenge", async () => {
      const otherId = await addUser(app, 'other');
      const mine = await createEnrollment(app.db, adminId, null);
      const theirs = await createEnrollment(app.db, otherId, null);
      const theirOptions = (await post(app, '/api/v2/auth/enrollment/options', { token: theirs.token })).json().data.options;
      const authenticator = new SoftAuthenticator(TEST_SITE_URL, TEST_RP_ID);
      const done = await post(app, '/api/v2/auth/enrollment/complete', {
        token: mine.token,
        name: 'Key',
        credential: authenticator.create(theirOptions),
      });
      expect(done.statusCode).toBe(422);
    });

    it('excludes passkeys the user already has, so a device registers once', async () => {
      const first = await enroll(app, adminId);
      const { token } = await createEnrollment(app.db, adminId, null);
      const options = (await post(app, '/api/v2/auth/enrollment/options', { token })).json().data.options;
      expect(options.excludeCredentials).toEqual([{ id: first.id, type: 'public-key', transports: ['internal', 'hybrid'] }]);
    });
  });

  describe('passkey sign-in', () => {
    it('signs in with a registered passkey, without a username, and records it', async () => {
      const authenticator = await enroll(app, adminId);
      await app.db.deleteFrom('auth_session').execute();

      const started = await post(app, '/api/v2/auth/passkey/options');
      expect(started.statusCode).toBe(200);
      expect(started.json().data.options).toMatchObject({ rpId: TEST_RP_ID, allowCredentials: [], userVerification: 'required' });

      const response = await passkeySignIn(app, authenticator);
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({ username: 'admin', is_admin: true });
      expect(response.json().data).not.toHaveProperty('password');
      const cookie = response.cookies.find((c) => c.name === 'amsat_session');
      expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/' });
      expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const user = await app.db.selectFrom('users').select('last_login_at').where('id', '=', adminId).executeTakeFirstOrThrow();
      expect(user.last_login_at).not.toBeNull();
      const passkey = await app.db.selectFrom('auth_passkey').select(['sign_count', 'last_used_at']).executeTakeFirstOrThrow();
      expect(passkey.sign_count).toBe(1);
      expect(passkey.last_used_at).not.toBeNull();
    });

    it('stores only a hash of the session token', async () => {
      const authenticator = await enroll(app, adminId);
      await app.db.deleteFrom('auth_session').execute();
      const response = await passkeySignIn(app, authenticator);
      const token = response.cookies.find((c) => c.name === 'amsat_session')!.value;
      const rows = await app.db.selectFrom('auth_session').select('token_hash').execute();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.token_hash).toHaveLength(32);
      expect(rows[0]!.token_hash.toString('base64url')).not.toBe(token);
    });

    it('gives the same answer for an unknown passkey, a disabled user, and a bad signature', async () => {
      const stranger = new SoftAuthenticator(TEST_SITE_URL, TEST_RP_ID);
      const goneId = await addUser(app, 'gone', { isAdmin: true });
      const gone = await enroll(app, goneId);
      await app.db.updateTable('users').set({ disabled_at: new Date() }).where('id', '=', goneId).execute();
      const mine = await enroll(app, adminId);

      const responses = [await passkeySignIn(app, stranger), await passkeySignIn(app, gone)];
      // A valid answer with a tampered signature.
      const started = await post(app, '/api/v2/auth/passkey/options');
      const credential = mine.get(started.json().data.options);
      credential.response.signature = Buffer.from('not a signature').toString('base64url');
      responses.push(await post(app, '/api/v2/auth/passkey/sign-in', { credential }));

      for (const response of responses) {
        expect(response.statusCode).toBe(401);
        expect(response.json().error.code).toBe('passkey_not_accepted');
        expect(response.cookies).toHaveLength(0);
      }
    });

    it('refuses a passkey used without unlocking it, from another site, or for another account', async () => {
      const authenticator = await enroll(app, adminId);
      const otherId = await addUser(app, 'other');
      for (const ceremony of [
        { userVerified: false },
        { origin: 'https://evil.example' },
        { userHandle: Buffer.from(String(otherId)).toString('base64url') },
      ]) {
        expect((await passkeySignIn(app, authenticator, ceremony)).statusCode).toBe(401);
      }
    });

    it('uses each challenge once, so a captured answer can’t be replayed', async () => {
      const authenticator = await enroll(app, adminId);
      const started = await post(app, '/api/v2/auth/passkey/options');
      const credential = authenticator.get(started.json().data.options);
      expect((await post(app, '/api/v2/auth/passkey/sign-in', { credential })).statusCode).toBe(200);
      expect((await post(app, '/api/v2/auth/passkey/sign-in', { credential })).statusCode).toBe(401);
    });

    it('refuses an expired challenge', async () => {
      const authenticator = await enroll(app, adminId);
      const started = await post(app, '/api/v2/auth/passkey/options');
      await app.db.updateTable('auth_passkey_challenge').set({ expires_at: sql<Date>`NOW() - INTERVAL 1 SECOND` }).execute();
      const credential = authenticator.get(started.json().data.options);
      expect((await post(app, '/api/v2/auth/passkey/sign-in', { credential })).statusCode).toBe(401);
    });

    it('refuses requests from another origin or with no Origin (CSRF)', async () => {
      for (const headers of [{}, { origin: 'https://evil.example' }]) {
        for (const url of ['/api/v2/auth/passkey/options', '/api/v2/auth/enrollment/options']) {
          const response = await post(app, url, { token: 'A'.repeat(43) }, headers);
          expect(response.statusCode).toBe(403);
          expect(response.json().error.code).toBe('bad_origin');
        }
      }
    });

    it('rejects a malformed body with the standard error shape', async () => {
      const response = await post(app, '/api/v2/auth/passkey/sign-in', { credential: { id: 'x' } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('invalid_request');
    });

    it('has no password sign-in', async () => {
      const response = await post(app, '/api/v2/auth/sign-in', { username: 'admin', password: 'password' });
      expect(response.statusCode).toBe(404);
    });
  });

  describe('sessions', () => {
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

      await app.db.updateTable('auth_session').set({ last_seen_at: sql<Date>`NOW() - INTERVAL 119 MINUTE` }).execute();
      expect((await me()).statusCode).toBe(200);
      // That request counted as use, so last_seen_at moved forward.
      await app.db.updateTable('auth_session').set({ last_seen_at: sql<Date>`NOW() - INTERVAL 121 MINUTE` }).execute();
      expect((await me()).statusCode).toBe(401);

      const second = await signIn(app, 'admin');
      await app.db.updateTable('auth_session').set({ expires_at: sql<Date>`NOW() - INTERVAL 1 SECOND` }).execute();
      expect((await app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: second })).statusCode).toBe(401);
    });

    it('ends a session when its user is disabled', async () => {
      const { cookie } = await signIn(app, 'admin');
      await app.db.updateTable('users').set({ disabled_at: new Date() }).execute();
      expect((await app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie } })).statusCode).toBe(401);
    });
  });
});

describe('sign-in rate limit', () => {
  it(`allows ${SIGN_IN_LIMIT_PER_MINUTE} requests a minute per client address, on each passkey route`, async () => {
    const app = await testApp();
    await resetUsers(app);
    for (const url of ['/api/v2/auth/passkey/options', '/api/v2/auth/enrollment/options']) {
      const attempt = (ip: string) =>
        app.inject({ method: 'POST', url, headers: { ...SAME_ORIGIN, 'x-forwarded-for': ip }, payload: { token: 'A'.repeat(43) } });
      for (let i = 0; i < SIGN_IN_LIMIT_PER_MINUTE; i++) {
        expect((await attempt('192.0.2.1')).statusCode).not.toBe(429);
      }
      const limited = await attempt('192.0.2.1');
      expect(limited.statusCode).toBe(429);
      expect(limited.json().error.code).toBe('rate_limited');
      // Another client isn't affected.
      expect((await attempt('192.0.2.2')).statusCode).not.toBe(429);
    }
    await app.close();
  });
});
