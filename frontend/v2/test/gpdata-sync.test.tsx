import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GpdataSyncRun } from '~/api/client';
import Dashboard, { clientLoader as dashboardLoader } from '~/routes/admin/dashboard';
import GpdataSync, { clientAction, clientLoader } from '~/routes/admin/gpdata-sync';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function run(overrides: Partial<GpdataSyncRun> = {}): GpdataSyncRun {
  return {
    id: 1,
    trigger: 'scheduled',
    status: 'ok',
    started_at: '2026-12-18T06:00:00.000Z',
    finished_at: '2026-12-18T06:00:05.000Z',
    feed_records: 94,
    matched: 80,
    changed: [],
    not_in_feed: ['AO-7'],
    in_feed_without_id: [],
    ambiguous: [],
    reason: null,
    ...overrides,
  };
}

function stubApi(routes: Record<string, () => Response>) {
  const fetch = vi.fn(async (request: Request) => {
    const key = `${request.method} ${new URL(request.url).pathname}`;
    const handler = routes[key];
    if (handler === undefined) {
      throw new Error(`unexpected ${key}`);
    }
    return handler();
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function renderPage(path: string) {
  const Stub = createRoutesStub([
    // The stub passes route props loosely; the real types come from typegen.
    { path: '/admin/gpdata-sync', Component: GpdataSync as never, loader: clientLoader as never, action: clientAction as never },
    { path: '/admin/dashboard', Component: Dashboard as never, loader: dashboardLoader as never },
    { path: '/admin/sign-in', Component: () => <p>sign-in page</p> },
  ]);
  return render(<Stub initialEntries={[path]} />);
}

describe('GP data sync page', () => {
  it('shows the last run and the recent runs', async () => {
    stubApi({
      'GET /api/v2/admin/gpdata-sync': () =>
        json(200, { data: { runs: [run({ id: 2 }), run({ id: 1, status: 'aborted', reason: 'Feed could not be read.' })], sync_now_available: true } }),
    });
    renderPage('/admin/gpdata-sync');

    expect(await screen.findByRole('heading', { name: 'Last run' })).toBeTruthy();
    expect(screen.getByText('80 matched, 0 changed, 1 not in the feed')).toBeTruthy();
    expect(screen.getByText('Feed could not be read.')).toBeTruthy();
  });

  it('Sync now runs a sync and shows what it changed', async () => {
    const fetch = stubApi({
      'GET /api/v2/admin/gpdata-sync': () => json(200, { data: { runs: [run()], sync_now_available: true } }),
      'POST /api/v2/admin/gpdata-sync': () =>
        json(200, { data: run({ id: 2, trigger: 'manual', changed: [{ spacecraft: 'ISS', from: null, to: 25544 }] }) }),
    });
    renderPage('/admin/gpdata-sync');

    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));

    expect(await screen.findByRole('heading', { name: 'Result' })).toBeTruthy();
    expect(screen.getByText('ISS none → 25544')).toBeTruthy();
    expect(fetch.mock.calls.some(([request]) => request.method === 'POST')).toBe(true);
  });

  it('shows why Sync now failed', async () => {
    stubApi({
      'GET /api/v2/admin/gpdata-sync': () => json(200, { data: { runs: [], sync_now_available: true } }),
      'POST /api/v2/admin/gpdata-sync': () =>
        json(409, { error: { code: 'sync_in_progress', message: 'Another gpdata-sync run is in progress.' } }),
    });
    renderPage('/admin/gpdata-sync');

    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Sync failed: Another gpdata-sync run is in progress.'));
  });

  it('has no Sync now button when the server is not set up for it', async () => {
    stubApi({ 'GET /api/v2/admin/gpdata-sync': () => json(200, { data: { runs: [], sync_now_available: false } }) });
    renderPage('/admin/gpdata-sync');

    expect(await screen.findByText(/isn’t set up on this server/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
  });

  it('sends a signed-out visitor to sign in', async () => {
    stubApi({ 'GET /api/v2/admin/gpdata-sync': () => json(401, { error: { code: 'not_signed_in', message: 'Sign in first.' } }) });
    renderPage('/admin/gpdata-sync');

    expect(await screen.findByText('sign-in page')).toBeTruthy();
  });
});

describe('dashboard', () => {
  it('shows the counts and the last sync run', async () => {
    stubApi({
      'GET /api/v2/admin/dashboard': () =>
        json(200, {
          data: {
            catalog: { entries: 120, without_norad_id: 4 },
            reports: { last_24_hours: 1234, last_7_days: 5678, reporters_last_7_days: 99 },
            users: { enabled: 3, admins: 2 },
            last_gpdata_sync: run({ status: 'aborted', reason: 'Feed could not be read.' }),
          },
        }),
    });
    renderPage('/admin/dashboard');

    expect(await screen.findByText((1234).toLocaleString())).toBeTruthy();
    expect(screen.getByText('without a NORAD ID').previousSibling?.textContent).toBe('4');
    expect(screen.getByText(/Feed could not be read\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Manage satellites' }).getAttribute('href')).toBe('/admin/manage_satellites.php');
  });
});
