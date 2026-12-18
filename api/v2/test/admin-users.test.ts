import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addUser, enroll, passkeySignIn, post, resetUsers, SAME_ORIGIN, signIn, TEST_SITE_URL, testApp } from './helpers.js';

type App = Awaited<ReturnType<typeof testApp>>;

describe('/api/v2/admin/users', () => {
  let app: App;
  let adminId: number;
  let admin: { cookie: string };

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
    admin = await signIn(app, 'admin');
  });

  const as = (session: { cookie: string }) => ({ ...SAME_ORIGIN, cookie: session.cookie });
  const create = (payload: object, session = admin) =>
    app.inject({ method: 'POST', url: '/api/v2/admin/users', headers: as(session), payload });
  const patch = (id: number, payload: object, session = admin) =>
    app.inject({ method: 'PATCH', url: `/api/v2/admin/users/${id}`, headers: as(session), payload });
  const makeLink = (id: number, session = admin) =>
    app.inject({ method: 'POST', url: `/api/v2/admin/users/${id}/enrollment`, headers: as(session) });
  const listPasskeys = (id: number, session = admin) =>
    app.inject({ method: 'GET', url: `/api/v2/admin/users/${id}/passkeys`, headers: as(session) });
  const removePasskey = (id: number, passkeyId: number, session = admin) =>
    app.inject({ method: 'DELETE', url: `/api/v2/admin/users/${id}/passkeys/${passkeyId}`, headers: as(session) });
  const me = (session: { cookie: string }) => app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie: session.cookie } });

  describe('authorization', () => {
    const routes = [
      { method: 'GET', url: '/api/v2/admin/users' },
      { method: 'POST', url: '/api/v2/admin/users', payload: {} },
      { method: 'PATCH', url: '/api/v2/admin/users/1', payload: { is_admin: true } },
      { method: 'POST', url: '/api/v2/admin/users/1/enrollment' },
      { method: 'GET', url: '/api/v2/admin/users/1/passkeys' },
      { method: 'DELETE', url: '/api/v2/admin/users/1/passkeys/1' },
    ] as const;

    for (const route of routes) {
      it(`${route.method} ${route.url}: 401 signed out, 403 for a non-admin`, async () => {
        const anonymous = await app.inject({ ...route, headers: SAME_ORIGIN });
        expect(anonymous.statusCode).toBe(401);
        expect(anonymous.json().error.code).toBe('not_signed_in');

        await addUser(app, 'member');
        const member = await signIn(app, 'member');
        const forbidden = await app.inject({ ...route, headers: as(member) });
        expect(forbidden.statusCode).toBe(403);
        expect(forbidden.json().error.code).toBe('not_admin');
      });
    }

    it('refuses a state-changing request from another origin, even with an admin session', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v2/admin/users',
        headers: { origin: 'https://evil.example', cookie: admin.cookie },
        payload: { username: 'x', email: 'x@example.com' },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('bad_origin');
    });
  });

  it('lists users without their password column', async () => {
    await addUser(app, 'member');
    const response = await app.inject({ method: 'GET', url: '/api/v2/admin/users', headers: as(admin) });

    expect(response.statusCode).toBe(200);
    const users = response.json().data;
    expect(users.map((u: { username: string }) => u.username)).toEqual(['admin', 'member']);
    expect(users[0]).toMatchObject({ is_admin: true, disabled_at: null });
    expect(users[1]).toMatchObject({ is_admin: false });
    expect(users[0]).not.toHaveProperty('password');
  });

  describe('adding a user', () => {
    it('adds a non-admin by default, with no password, who can then enroll a passkey', async () => {
      const response = await create({
        username: 'k1abc',
        email: 'k1abc@example.com',
        display_name: 'Pat',
        callsign: ' k1abc/p ',
      });

      expect(response.statusCode).toBe(201);
      expect(response.json().data).toMatchObject({
        username: 'k1abc',
        is_admin: false,
        callsign: 'K1ABC/P',
        display_name: 'Pat',
      });
      const row = await app.db.selectFrom('users').select('password').where('username', '=', 'k1abc').executeTakeFirstOrThrow();
      // Not a hash, so v1's password_verify can never accept it.
      expect(row.password).toBe('!');
      await signIn(app, 'k1abc');
    });

    it('refuses a username that exists', async () => {
      const response = await create({ username: 'admin', email: 'a@example.com' });
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('username_taken');
    });

    it.each([
      [{ password: 'a long password' }, 'invalid_request'],
      [{ email: 'not-an-email' }, 'invalid_request'],
      [{ username: 'has space' }, 'invalid_request'],
      [{ callsign: 'HELLO' }, 'invalid_callsign'],
      [{ extra: true }, 'invalid_request'],
    ])('refuses %j (%s)', async (change, code) => {
      const response = await create({ username: 'new', email: 'new@example.com', ...change });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe(code);
    });
  });

  describe('editing a user', () => {
    it('changes details and grants admin', async () => {
      const id = await addUser(app, 'member');
      const response = await patch(id, { email: 'new@example.com', callsign: 'w1aw', is_admin: true });

      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({ email: 'new@example.com', callsign: 'W1AW', is_admin: true });
    });

    it('disabling ends the user’s sessions and blocks sign-in; re-enabling allows it again', async () => {
      const id = await addUser(app, 'other', { isAdmin: true });
      const other = await signIn(app, 'other');

      const disabled = await patch(id, { disabled: true });
      expect(disabled.statusCode).toBe(200);
      expect(disabled.json().data.disabled_at).not.toBeNull();
      expect((await me(other)).statusCode).toBe(401);
      await expect(signIn(app, 'other')).rejects.toThrow(/401/);

      expect((await patch(id, { disabled: false })).json().data.disabled_at).toBeNull();
      await signIn(app, 'other');
    });

    it('removing admin ends the user’s sessions', async () => {
      const id = await addUser(app, 'other', { isAdmin: true });
      const other = await signIn(app, 'other');
      expect((await patch(id, { is_admin: false })).statusCode).toBe(200);
      expect((await me(other)).statusCode).toBe(401);
    });

    it("won't let an admin demote or disable themselves", async () => {
      for (const change of [{ is_admin: false }, { disabled: true }]) {
        const response = await patch(adminId, change);
        expect(response.statusCode).toBe(409);
        expect(response.json().error.code).toBe('cannot_lock_out_self');
      }
      expect((await me(admin)).statusCode).toBe(200);
    });

    it('answers 404 for an unknown user, and 400 for an empty change', async () => {
      expect((await patch(999999, { email: 'x@example.com' })).statusCode).toBe(404);
      expect((await patch(adminId, {})).statusCode).toBe(400);
    });
  });

  describe('enrollment links', () => {
    it('makes a one-time link on the site, valid a day, that registers a passkey for that user', async () => {
      const id = await addUser(app, 'member');
      const response = await makeLink(id);
      expect(response.statusCode).toBe(201);
      const { url, expires_at } = response.json().data;
      expect(url.startsWith(`${TEST_SITE_URL}/admin/enroll#`)).toBe(true);
      expect(url.split('#')[1]).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(new Date(expires_at).getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
      const row = await app.db.selectFrom('auth_passkey_link').select(['user_id', 'created_by']).executeTakeFirstOrThrow();
      expect(row).toEqual({ user_id: id, created_by: adminId });

      const token = url.split('#')[1];
      const opened = await post(app, '/api/v2/auth/enrollment/options', { token });
      expect(opened.json().data.user.username).toBe('member');
    });

    it('refuses a link for a disabled or unknown user', async () => {
      const id = await addUser(app, 'gone', { disabled: true });
      expect((await makeLink(id)).statusCode).toBe(409);
      expect((await makeLink(999999)).statusCode).toBe(404);
    });
  });

  describe('passkeys', () => {
    it("lists a user's passkeys", async () => {
      const id = await addUser(app, 'member');
      await enroll(app, id, 'Phone');
      await enroll(app, id, 'YubiKey');
      const response = await listPasskeys(id);
      expect(response.statusCode).toBe(200);
      const passkeys = response.json().data;
      expect(passkeys.map((p: { name: string }) => p.name)).toEqual(['Phone', 'YubiKey']);
      expect(passkeys[0]).toMatchObject({ last_used_at: null, backed_up: false });
      expect(Object.keys(passkeys[0]).sort()).toEqual(['backed_up', 'created_at', 'id', 'last_used_at', 'name']);
      expect((await listPasskeys(999999)).statusCode).toBe(404);
    });

    it('removing a passkey stops it signing in and ends that user’s sessions', async () => {
      const id = await addUser(app, 'member');
      const lost = await enroll(app, id, 'Lost phone');
      const member = await signIn(app, 'member');
      const [passkey] = (await listPasskeys(id)).json().data;

      expect((await removePasskey(id, passkey.id)).statusCode).toBe(204);
      expect((await me(member)).statusCode).toBe(401);
      expect((await passkeySignIn(app, lost)).statusCode).toBe(401);
    });

    it("won't let anyone remove their own last passkey, but keeps their session when they remove another", async () => {
      const [only] = (await listPasskeys(adminId)).json().data;
      const response = await removePasskey(adminId, only.id);
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('last_passkey');

      await enroll(app, adminId, 'Second');
      const otherDevice = await signIn(app, 'admin');
      expect((await removePasskey(adminId, only.id)).statusCode).toBe(204);
      expect((await me(admin)).statusCode).toBe(200);
      expect((await me(otherDevice)).statusCode).toBe(401);
    });

    it("answers 404 for a passkey that isn't that user's", async () => {
      const id = await addUser(app, 'member');
      await enroll(app, id);
      const [theirs] = (await listPasskeys(id)).json().data;
      expect((await removePasskey(adminId, theirs.id)).statusCode).toBe(404);
    });
  });
});
