import { cleanup, render, screen } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Account, { clientLoader } from '~/routes/account';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function stubMe(response: Response) {
  vi.stubGlobal('fetch', vi.fn(async () => response.clone()));
}

function renderAccount(search = '') {
  const Stub = createRoutesStub([
    // The stub passes route props loosely; the real types come from typegen.
    { path: '/account', Component: Account as never, loader: clientLoader as never, HydrateFallback: () => null },
  ]);
  return render(<Stub initialEntries={[`/account${search}`]} />);
}

const USER = {
  id: 3,
  username: 'wa-4242',
  email: null,
  display_name: 'Ada Lovelace',
  callsign: 'W1AW',
  amsat_member_number: '12345',
  is_admin: false,
  created_at: '2026-12-18T00:00:00Z',
  last_login_at: null,
  disabled_at: null,
};

describe('account page', () => {
  it('offers "Sign in with launch.amsat.org" when signed out, as a full-page link to api-v2', async () => {
    stubMe(json(401, { error: { code: 'not_signed_in', message: 'Not signed in.' } }));
    renderAccount();

    const link = await screen.findByRole('link', { name: 'Sign in with launch.amsat.org' });
    expect(link.getAttribute('href')).toBe('/api/v2/auth/wildapricot/start');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains why signing in failed', async () => {
    stubMe(json(401, { error: { code: 'not_signed_in', message: 'Not signed in.' } }));
    renderAccount('?sign_in=not_member');

    expect((await screen.findByRole('alert')).textContent).toMatch(/current AMSAT membership/);
  });

  it("shows a signed-in member's details from their profile", async () => {
    stubMe(json(200, { data: USER, session: { method: 'wildapricot' } }));
    renderAccount();

    expect(await screen.findByText('Ada Lovelace')).toBeTruthy();
    expect(screen.getByText('W1AW')).toBeTruthy();
    expect(screen.getByText('12345')).toBeTruthy();
    expect(screen.queryByText(/no valid call sign/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('tells a member without a valid call sign to fix their profile', async () => {
    stubMe(json(200, { data: { ...USER, callsign: null }, session: { method: 'wildapricot' } }));
    renderAccount();

    expect((await screen.findByRole('status')).textContent).toMatch(/no valid call sign/);
    expect(screen.getByRole('link', { name: 'launch.amsat.org' }).getAttribute('href')).toBe('https://launch.amsat.org');
  });
});
