import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  canSignIn,
  parseContact,
  wildApricotClient,
  type WildApricotMember,
} from '../src/auth/wildapricot.js';
import { addUser, fakeWildApricot, newClient, resetUsers, SAME_ORIGIN, signIn, TEST_SITE_URL, testApp } from './helpers.js';

type App = Awaited<ReturnType<typeof testApp>>;

const CALLBACK = `${TEST_SITE_URL}/api/v2/auth/wildapricot/callback`;

function member(overrides: Partial<WildApricotMember> = {}): WildApricotMember {
  return {
    contactId: 4242,
    firstName: 'Ada',
    lastName: 'Lovelace',
    status: 'Active',
    callsign: ' w1aw ',
    memberNumber: '12345',
    ...overrides,
  };
}

describe('parseContact', () => {
  it('reads the contact, its status and AMSAT\'s custom fields', () => {
    expect(
      parseContact({
        Id: 7,
        FirstName: 'Ada',
        LastName: 'Lovelace',
        Email: 'ada@example.com',
        Status: 'Active',
        FieldValues: [
          { FieldName: 'Call Sign', Value: 'K1ABC/P', SystemCode: 'custom-1' },
          { FieldName: 'AMSAT Member Number', Value: 31337, SystemCode: 'custom-2' },
        ],
      }),
    ).toMatchObject({ contactId: 7, firstName: 'Ada', lastName: 'Lovelace', status: 'Active', callsign: 'K1ABC/P', memberNumber: '31337' });
  });

  it('falls back to the membership status field, and treats empty fields as missing', () => {
    const parsed = parseContact({
      Id: 8,
      FieldValues: [
        { FieldName: 'Membership status', SystemCode: 'Status', Value: { Id: 2, Label: 'Pending - Renewal' } },
        { FieldName: 'call sign', Value: '   ' },
      ],
    });
    expect(parsed.status).toBe('Pending - Renewal');
    expect(parsed.callsign).toBeNull();
    expect(parsed.memberNumber).toBeNull();
    expect(parsed.firstName).toBeNull();
  });

  it('refuses a body without a contact id', () => {
    expect(() => parseContact(null)).toThrow();
    expect(() => parseContact({ FirstName: 'x' })).toThrow(/no Id/);
  });
});

describe('canSignIn', () => {
  for (const status of ['Active', 'PendingRenewal', 'Pending - Renewal']) {
    it(`lets ${status} members in`, () => expect(canSignIn(member({ status }))).toBe(true));
  }
  for (const status of ['Lapsed', 'PendingNew', 'Suspended', null]) {
    it(`keeps ${String(status)} out`, () => expect(canSignIn(member({ status }))).toBe(false));
  }
});

describe('wildApricotClient', () => {
  const config = { siteUrl: 'https://launch.amsat.org', accountId: 99, clientId: 'cid', clientSecret: 's3cret' };

  it('sends the browser to the WildApricot site with the client id, scope and state', () => {
    const url = new URL(wildApricotClient(config).authorizeUrl('st', CALLBACK));
    expect(url.origin + url.pathname).toBe('https://launch.amsat.org/sys/login/OAuthLogin');
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: 'cid', redirect_uri: CALLBACK, scope: 'contacts_me', state: 'st' });
  });

  it('swaps the code with the secret in a Basic header, then reads contacts/me with details', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url).startsWith('https://oauth.wildapricot.org/')) {
        return Response.json({ access_token: 'tok', token_type: 'Bearer' });
      }
      return Response.json({ Id: 5, FirstName: 'A', Status: 'Active', FieldValues: [{ FieldName: 'Call Sign', Value: 'W1AW' }] });
    });
    const result = await wildApricotClient(config, fetchFn as unknown as typeof fetch).fetchMember('the-code', CALLBACK);

    expect(result).toMatchObject({ contactId: 5, callsign: 'W1AW', status: 'Active' });
    const [tokenUrl, tokenInit] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(tokenUrl).toBe('https://oauth.wildapricot.org/auth/token');
    expect((tokenInit.headers as Record<string, string>)['authorization']).toBe(`Basic ${Buffer.from('cid:s3cret').toString('base64')}`);
    expect(Object.fromEntries(new URLSearchParams(String(tokenInit.body)))).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      client_id: 'cid',
      redirect_uri: CALLBACK,
      scope: 'contacts_me',
    });
    const [meUrl, meInit] = fetchFn.mock.calls[1] as unknown as [string, RequestInit];
    expect(meUrl).toBe('https://api.wildapricot.org/v2.2/accounts/99/contacts/me?includeDetails=true');
    expect((meInit.headers as Record<string, string>)['authorization']).toBe('Bearer tok');
  });

  it("reads custom fields from the Public API when the Admin API's contacts/me has none", async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.startsWith('https://oauth.wildapricot.org/')) {
        return Response.json({ access_token: 'tok' });
      }
      if (u.includes('/v2.2/')) {
        return Response.json({ Id: 5, FirstName: 'A', Status: 'Active', MembershipLevel: {} });
      }
      return Response.json({ Id: 5, FirstName: 'A', FieldValues: [{ FieldName: 'Call Sign', Value: 'W1AW' }] });
    });
    const result = await wildApricotClient(config, fetchFn as unknown as typeof fetch).fetchMember('c', CALLBACK);

    expect(String(fetchFn.mock.calls[2]?.[0])).toBe('https://api.wildapricot.org/publicview/v1/accounts/99/contacts/me?includeDetails=true');
    expect(result).toMatchObject({ contactId: 5, callsign: 'W1AW', status: 'Active', seen: { fields: ['Call Sign'] } });
  });

  it('fails when WildApricot refuses the code', async () => {
    const fetchFn = vi.fn(async () => new Response('{"error":"invalid_grant"}', { status: 400 }));
    await expect(wildApricotClient(config, fetchFn as unknown as typeof fetch).fetchMember('x', CALLBACK)).rejects.toThrow(/HTTP 400/);
  });
});

describe('/api/v2/auth/wildapricot', () => {
  let app: App;

  beforeAll(async () => {
    app = await testApp();
  });

  afterAll(async () => {
    await resetUsers(app);
    await app.close();
  });

  beforeEach(async () => {
    await resetUsers(app);
    fakeWildApricot.member = member();
    fakeWildApricot.error = null;
    fakeWildApricot.codes.length = 0;
  });

  /** /start, then come back from WildApricot with a code; returns the callback response. */
  async function signInWithWildApricot(options: { state?: string; query?: Record<string, string> } = {}) {
    const started = await app.inject({ method: 'GET', url: '/api/v2/auth/wildapricot/start', headers: newClient() });
    const stateCookie = started.cookies.find((c) => c.name === 'amsat_wa_state');
    const state = new URL(started.headers.location as string).searchParams.get('state') as string;
    const query = new URLSearchParams(options.query ?? { code: 'one-time-code', state: options.state ?? state });
    return app.inject({
      method: 'GET',
      url: `/api/v2/auth/wildapricot/callback?${query.toString()}`,
      headers: { ...newClient(), cookie: `amsat_wa_state=${stateCookie?.value}` },
    });
  }

  const sessionCookie = (response: Awaited<ReturnType<typeof signInWithWildApricot>>) => {
    const session = response.cookies.find((c) => c.name === 'amsat_session');
    return session === undefined ? undefined : `amsat_session=${session.value}`;
  };

  it('/start redirects to WildApricot and sets a Lax state cookie for the trip back', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v2/auth/wildapricot/start', headers: newClient() });

    expect(response.statusCode).toBe(302);
    const location = new URL(response.headers.location as string);
    expect(location.searchParams.get('redirect_uri')).toBe(CALLBACK);
    const cookie = response.cookies.find((c) => c.name === 'amsat_wa_state');
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/v2/auth/wildapricot' });
    expect(cookie?.value).toBe(location.searchParams.get('state'));
  });

  it('creates the member on first sign-in, without their email, and signs them in', async () => {
    const response = await signInWithWildApricot();

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('/account');
    expect(fakeWildApricot.codes).toEqual([{ code: 'one-time-code', redirectUri: CALLBACK }]);
    const cookie = sessionCookie(response);
    expect(cookie).toBeDefined();

    const me = await app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: { cookie: cookie as string } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      data: { username: 'wa-4242', email: null, display_name: 'Ada Lovelace', callsign: 'W1AW', amsat_member_number: '12345', is_admin: false },
      session: { method: 'wildapricot' },
    });
    const row = await app.db.selectFrom('users').selectAll().where('wildapricot_contact_id', '=', 4242).executeTakeFirstOrThrow();
    expect(row.password).toBe('!');
  });

  it('refreshes the same row from WildApricot at the next sign-in', async () => {
    await signInWithWildApricot();
    fakeWildApricot.member = member({ callsign: 'K1NEW', lastName: 'King', memberNumber: null });
    await signInWithWildApricot();

    const rows = await app.db.selectFrom('users').selectAll().where('wildapricot_contact_id', '=', 4242).execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ callsign: 'K1NEW', display_name: 'Ada King', amsat_member_number: null });
  });

  it('stores no callsign when the profile\'s is missing or invalid', async () => {
    fakeWildApricot.member = member({ callsign: 'not a call' });
    await signInWithWildApricot();

    const row = await app.db.selectFrom('users').select('callsign').where('wildapricot_contact_id', '=', 4242).executeTakeFirstOrThrow();
    expect(row.callsign).toBeNull();
  });

  it('refuses members who aren\'t current, and creates nothing', async () => {
    fakeWildApricot.member = member({ status: 'Lapsed' });
    const response = await signInWithWildApricot();

    expect(response.headers.location).toBe('/account?sign_in=not_member');
    expect(sessionCookie(response)).toBeUndefined();
    expect(await app.db.selectFrom('users').selectAll().execute()).toHaveLength(0);
  });

  it('refuses a member an admin has disabled', async () => {
    await signInWithWildApricot();
    await app.db.updateTable('users').set({ disabled_at: new Date() }).where('wildapricot_contact_id', '=', 4242).execute();
    const response = await signInWithWildApricot();

    expect(response.headers.location).toBe('/account?sign_in=disabled');
    expect(sessionCookie(response)).toBeUndefined();
  });

  it('refuses a state that doesn\'t match the cookie, without asking WildApricot', async () => {
    const response = await signInWithWildApricot({ state: 'forged' });

    expect(response.headers.location).toBe('/account?sign_in=failed');
    expect(sessionCookie(response)).toBeUndefined();
    expect(fakeWildApricot.codes).toHaveLength(0);
  });

  it('refuses a return without a state cookie', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v2/auth/wildapricot/callback?code=c&state=s',
      headers: newClient(),
    });
    expect(response.headers.location).toBe('/account?sign_in=failed');
  });

  it('handles the member cancelling at WildApricot', async () => {
    const response = await signInWithWildApricot({ query: { error: 'access_denied' } });
    expect(response.headers.location).toBe('/account?sign_in=failed');
  });

  it('says WildApricot is unavailable when it fails', async () => {
    fakeWildApricot.error = new Error('HTTP 503');
    const response = await signInWithWildApricot();

    expect(response.headers.location).toBe('/account?sign_in=unavailable');
    expect(sessionCookie(response)).toBeUndefined();
  });

  it('never opens the admin, even for an admin who is also a member', async () => {
    const adminId = await addUser(app, 'admin', { isAdmin: true });
    await app.db.updateTable('users').set({ wildapricot_contact_id: 4242 }).where('id', '=', adminId).execute();
    const cookie = sessionCookie(await signInWithWildApricot()) as string;

    const list = await app.inject({ method: 'GET', url: '/api/v2/admin/users', headers: { ...SAME_ORIGIN, cookie } });
    expect(list.statusCode).toBe(403);
    expect(list.json()).toMatchObject({ error: { code: 'passkey_required' } });

    // The same admin with a passkey is let in.
    const passkey = await signIn(app, 'admin');
    const allowed = await app.inject({ method: 'GET', url: '/api/v2/admin/users', headers: { ...SAME_ORIGIN, cookie: passkey.cookie } });
    expect(allowed.statusCode).toBe(200);
  });
});
