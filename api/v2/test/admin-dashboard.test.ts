import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addUser, resetUsers, SAME_ORIGIN, signIn, testApp } from './helpers.js';

type App = Awaited<ReturnType<typeof testApp>>;

describe('/api/v2/admin/dashboard', () => {
  let app: App;
  let admin: { cookie: string };
  const as = (session: { cookie: string }) => ({ ...SAME_ORIGIN, cookie: session.cookie });
  const get = (session: { cookie: string } | null) =>
    app.inject({ method: 'GET', url: '/api/v2/admin/dashboard', headers: session === null ? {} : as(session) });

  async function clearData() {
    await app.db.deleteFrom('gpdata_sync_run').execute();
    await app.db.deleteFrom('satellite').execute();
    await app.db.deleteFrom('satellite_name').execute();
  }

  beforeAll(async () => {
    app = await testApp();
  });

  afterAll(async () => {
    await clearData();
    await resetUsers(app);
    await app.close();
  });

  beforeEach(async () => {
    await clearData();
    await resetUsers(app);
    await addUser(app, 'admin', { isAdmin: true });
    admin = await signIn(app, 'admin');
  });

  it('401 signed out, 403 for a non-admin', async () => {
    expect((await get(null)).statusCode).toBe(401);
    await addUser(app, 'member');
    expect((await get(await signIn(app, 'member'))).statusCode).toBe(403);
  });

  it('counts the catalog, recent reports and users, and shows the last sync run', async () => {
    await app.db
      .insertInto('satellite_name')
      .values([
        { name: 'ISS [FM]', html_element_name: 'ISS_[FM]', website: '', norad_cat_id: 25544 },
        { name: 'AO-7 [U/v]', html_element_name: 'AO-7_[U/v]', website: '', norad_cat_id: null },
        { name: 'AO-7 [V/a]', html_element_name: 'AO-7_[V/a]', website: '', norad_cat_id: null },
      ])
      .execute();

    const report = (callsign: string, hoursAgo: number) => ({
      name: 'ISS_[FM]',
      callsign,
      report: 'Heard' as const,
      observation_time: sql<Date>`UTC_TIMESTAMP() - INTERVAL ${hoursAgo} HOUR`,
    });
    await app.db
      .insertInto('satellite')
      .values([report('W1AW', 1), report('W1AW', 2), report('K1ABC', 30), report('N0CALL', 24 * 8)])
      .execute();

    await addUser(app, 'member');
    await addUser(app, 'gone', { isAdmin: true, disabled: true });

    await app.db.insertInto('gpdata_sync_run').values({ trigger_source: 'scheduled', status: 'ok', matched: 1, detail: '{"changed":[]}' }).execute();
    await app.db
      .insertInto('gpdata_sync_run')
      .values({ trigger_source: 'manual', status: 'aborted', detail: '{"changed":[],"reason":"Feed could not be read."}' })
      .execute();

    const response = await get(admin);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.catalog).toEqual({ entries: 3, without_norad_id: 2 });
    expect(data.reports).toEqual({ last_24_hours: 2, last_7_days: 3, reporters_last_7_days: 2 });
    expect(data.users).toEqual({ enabled: 2, admins: 1 });
    expect(data.last_gpdata_sync).toMatchObject({ trigger: 'manual', status: 'aborted', reason: 'Feed could not be read.' });
  });

  it('has no last run before the first sync', async () => {
    const data = (await get(admin)).json().data;
    expect(data.last_gpdata_sync).toBeNull();
    expect(data.catalog).toEqual({ entries: 0, without_norad_id: 0 });
  });
});
