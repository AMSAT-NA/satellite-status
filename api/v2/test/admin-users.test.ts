import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addUser, resetUsers, SAME_ORIGIN, signIn, testApp } from './helpers.js';

type App = Awaited<ReturnType<typeof testApp>>;

describe('/api/v2/admin/users', () => {
  let app: App;
  let adminId: number;
  let admin: { cookie: string };

  beforeAll(async () => {
    app = await testApp({ adminEnabled: true });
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
  const setPassword = (id: number, password: string, session = admin) =>
    app.inject({ method: 'PUT', url: `/api/v2/admin/users/${id}/password`, headers: as(session), payload: { password } });
  const me = (session: { cookie: string }) => app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie: session.cookie } });

  describe('authorization', () => {
    const routes = [
      { method: 'GET', url: '/api/v2/admin/users' },
      { method: 'POST', url: '/api/v2/admin/users', payload: {} },
      { method: 'PATCH', url: '/api/v2/admin/users/1', payload: { is_admin: true } },
      { method: 'PUT', url: '/api/v2/admin/users/1/password', payload: { password: 'a long password' } },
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
        payload: { username: 'x', email: 'x@example.com', password: 'a long password' },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('bad_origin');
    });
  });

  it('lists users without their password hashes', async () => {
    await addUser(app, 'member');
    const response = await app.inject({ method: 'GET', url: '/api/v2/admin/users', headers: as(admin) });

    expect(response.statusCode).toBe(200);
    const users = response.json().data;
    expect(users.map((u: { username: string }) => u.username)).toEqual(['admin', 'member']);
    expect(users[0]).toMatchObject({ is_admin: true, disabled_at: null });
    expect(users[1]).toMatchObject({ is_admin: false });
    expect(response.body).not.toContain('$2y$');
  });

  describe('adding a user', () => {
    it('adds a non-admin by default, with a PHP-compatible hash', async () => {
      const response = await create({
        username: 'k1abc',
        email: 'k1abc@example.com',
        password: 'correct horse battery',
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
      expect(row.password).toMatch(/^\$2y\$12\$/);
      expect(await bcrypt.compare('correct horse battery', row.password)).toBe(true);
      await signIn(app, 'k1abc', 'correct horse battery');
    });

    it('refuses a username that exists', async () => {
      const response = await create({ username: 'admin', email: 'a@example.com', password: 'a long password' });
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('username_taken');
    });

    it.each([
      [{ password: 'short' }, 'invalid_request'],
      [{ password: 'é'.repeat(40) }, 'invalid_password'],
      [{ email: 'not-an-email' }, 'invalid_request'],
      [{ username: 'has space' }, 'invalid_request'],
      [{ callsign: 'HELLO' }, 'invalid_callsign'],
      [{ extra: true }, 'invalid_request'],
    ])('refuses %j (%s)', async (change, code) => {
      const response = await create({ username: 'new', email: 'new@example.com', password: 'a long password', ...change });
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

  describe("setting a user's password", () => {
    it('replaces the password and ends that user’s sessions', async () => {
      const id = await addUser(app, 'member');
      const member = await signIn(app, 'member');

      expect((await setPassword(id, 'a brand new password')).statusCode).toBe(204);
      expect((await me(member)).statusCode).toBe(401);
      await expect(signIn(app, 'member')).rejects.toThrow(/401/);
      await signIn(app, 'member', 'a brand new password');
    });

    it("keeps the admin's own current session when they change their own password", async () => {
      const otherDevice = await signIn(app, 'admin');
      expect((await setPassword(adminId, 'a brand new password')).statusCode).toBe(204);
      expect((await me(admin)).statusCode).toBe(200);
      expect((await me(otherDevice)).statusCode).toBe(401);
    });

    it('refuses a short password and an unknown user', async () => {
      expect((await setPassword(adminId, 'short')).statusCode).toBe(400);
      expect((await setPassword(999999, 'a long enough password')).statusCode).toBe(404);
    });
  });
});
