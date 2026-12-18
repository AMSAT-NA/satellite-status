import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addUser, resetUsers, SAME_ORIGIN, signIn, testApp } from './helpers.js';

type App = Awaited<ReturnType<typeof testApp>>;

const TOKEN = 'test-sync-token-0123456789abcdef0123456789';

/**
 * Stands in for v1's POST /api/v1/gpdata-sync.php: checks the token, then
 * does what the test says (record a run like v1 does, or fail).
 */
let v1Handler: (request: IncomingMessage, response: ServerResponse) => void;
let v1Requests: { method: string | undefined; url: string | undefined; authorization: string | undefined }[] = [];

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

describe('/api/v2/admin/gpdata-sync', () => {
  let app: App;
  let unconfigured: App;
  let v1: Server;
  let admin: { cookie: string };

  const as = (session: { cookie: string }) => ({ ...SAME_ORIGIN, cookie: session.cookie });

  async function insertRun(values: { trigger_source: 'scheduled' | 'manual'; status: 'ok' | 'aborted' | 'error' | 'running'; detail?: object; matched?: number; feed_records?: number }) {
    const result = await app.db
      .insertInto('gpdata_sync_run')
      .values({
        trigger_source: values.trigger_source,
        status: values.status,
        finished_at: values.status === 'running' ? null : new Date(),
        feed_records: values.feed_records ?? null,
        matched: values.matched ?? null,
        changed: values.detail !== undefined && 'changed' in values.detail ? (values.detail.changed as unknown[]).length : null,
        detail: values.detail === undefined ? null : JSON.stringify(values.detail),
      })
      .executeTakeFirstOrThrow();
    return Number(result.insertId);
  }

  beforeAll(async () => {
    v1 = createServer((request, response) => {
      v1Requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization });
      if (request.headers.authorization !== `Bearer ${TOKEN}`) {
        json(response, 401, { error: { code: 'unauthorized', message: 'A valid sync token is required.', status: 401 } });
        return;
      }
      v1Handler(request, response);
    });
    await new Promise<void>((resolve) => v1.listen(0, '127.0.0.1', resolve));
    const { port } = v1.address() as AddressInfo;
    app = await testApp({ gpdataSync: { apiV1Url: `http://127.0.0.1:${port}/api/v1`, token: TOKEN } });
    unconfigured = await testApp();
  });

  afterAll(async () => {
    await app.db.deleteFrom('gpdata_sync_run').execute();
    await resetUsers(app);
    await app.close();
    await unconfigured.close();
    await new Promise((resolve) => v1.close(resolve));
  });

  beforeEach(async () => {
    v1Requests = [];
    await app.db.deleteFrom('gpdata_sync_run').execute();
    await resetUsers(app);
    await addUser(app, 'admin', { isAdmin: true });
    admin = await signIn(app, 'admin');
  });

  describe('authorization', () => {
    for (const method of ['GET', 'POST'] as const) {
      it(`${method}: 401 signed out, 403 for a non-admin, and no run`, async () => {
        const anonymous = await app.inject({ method, url: '/api/v2/admin/gpdata-sync', headers: SAME_ORIGIN });
        expect(anonymous.statusCode).toBe(401);

        await addUser(app, 'member');
        const member = await signIn(app, 'member');
        const forbidden = await app.inject({ method, url: '/api/v2/admin/gpdata-sync', headers: as(member) });
        expect(forbidden.statusCode).toBe(403);
        expect(v1Requests).toHaveLength(0);
      });
    }

    it('POST from another origin: 403, and no run', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v2/admin/gpdata-sync',
        headers: { origin: 'https://evil.example', cookie: admin.cookie },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('bad_origin');
      expect(v1Requests).toHaveLength(0);
    });
  });

  describe('GET', () => {
    it('lists recent runs, newest first, with their detail', async () => {
      await insertRun({ trigger_source: 'scheduled', status: 'aborted', detail: { changed: [], reason: 'Feed has 3 records; at least 20 expected.' } });
      for (let i = 0; i < 10; i++) {
        await insertRun({ trigger_source: 'scheduled', status: 'ok', feed_records: 94, matched: 80, detail: { changed: [] } });
      }
      const last = await insertRun({
        trigger_source: 'manual',
        status: 'ok',
        feed_records: 94,
        matched: 81,
        detail: {
          changed: [{ spacecraft: 'ISS', from: null, to: 25544 }],
          not_in_feed: ['AO-7'],
          in_feed_without_id: ['NEWSAT-1'],
          ambiguous: [{ spacecraft: 'TEVEL', feed: ['TEVEL-1', 'TEVEL-2'] }],
        },
      });

      const response = await app.inject({ method: 'GET', url: '/api/v2/admin/gpdata-sync', headers: as(admin) });
      expect(response.statusCode).toBe(200);
      const { runs, sync_now_available } = response.json().data;
      expect(sync_now_available).toBe(true);
      expect(runs).toHaveLength(10);
      expect(runs[0]).toMatchObject({
        id: last,
        trigger: 'manual',
        status: 'ok',
        feed_records: 94,
        matched: 81,
        changed: [{ spacecraft: 'ISS', from: null, to: 25544 }],
        not_in_feed: ['AO-7'],
        in_feed_without_id: ['NEWSAT-1'],
        ambiguous: [{ spacecraft: 'TEVEL', feed: ['TEVEL-1', 'TEVEL-2'] }],
        reason: null,
      });
      expect(runs.every((run: { status: string }) => run.status === 'ok')).toBe(true);
    });

    it('is empty before the first run, and says when Sync now is not set up', async () => {
      const response = await unconfigured.inject({ method: 'GET', url: '/api/v2/admin/gpdata-sync', headers: as(admin) });
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual({ runs: [], sync_now_available: false });
    });

    it('shows a run that is still going', async () => {
      await insertRun({ trigger_source: 'scheduled', status: 'running' });
      const response = await app.inject({ method: 'GET', url: '/api/v2/admin/gpdata-sync', headers: as(admin) });
      expect(response.json().data.runs[0]).toMatchObject({ status: 'running', finished_at: null, changed: [] });
    });
  });

  describe('POST (Sync now)', () => {
    const syncNow = (target = app) => target.inject({ method: 'POST', url: '/api/v2/admin/gpdata-sync', headers: as(admin) });

    it('runs the sync through v1 with the token and returns the recorded run', async () => {
      v1Handler = (_request, response) => {
        void insertRun({ trigger_source: 'manual', status: 'ok', feed_records: 94, matched: 3, detail: { changed: [{ spacecraft: 'ISS', from: null, to: 25544 }] } }).then(
          (runId) => json(response, 200, { data: { run_id: runId, status: 'ok' } }),
        );
      };

      const response = await syncNow();
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({ trigger: 'manual', status: 'ok', matched: 3, changed: [{ spacecraft: 'ISS', to: 25544 }] });
      expect(v1Requests).toEqual([{ method: 'POST', url: '/api/v1/gpdata-sync.php', authorization: `Bearer ${TOKEN}` }]);
    });

    it('returns an aborted run as 200, with its reason', async () => {
      v1Handler = (_request, response) => {
        void insertRun({ trigger_source: 'manual', status: 'aborted', detail: { changed: [], reason: 'Feed is not valid JSON: Syntax error' } }).then((runId) =>
          json(response, 200, { data: { run_id: runId, status: 'aborted' } }),
        );
      };

      const response = await syncNow();
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({ status: 'aborted', reason: 'Feed is not valid JSON: Syntax error' });
    });

    it('409 while another run holds the lock', async () => {
      v1Handler = (_request, response) =>
        json(response, 409, { error: { code: 'sync_in_progress', message: 'Another gpdata-sync run is in progress.', status: 409 } });

      const response = await syncNow();
      expect(response.statusCode).toBe(409);
      expect(response.json().error).toEqual({ code: 'sync_in_progress', message: 'Another gpdata-sync run is in progress.' });
    });

    it('502 when v1 fails, with its message', async () => {
      v1Handler = (_request, response) =>
        json(response, 500, { error: { code: 'sync_failed', message: 'The sync failed with a database error; nothing was written.', status: 500, details: { run_id: 7 } } });

      const response = await syncNow();
      expect(response.statusCode).toBe(502);
      expect(response.json().error.code).toBe('sync_failed');
      expect(response.json().error.message).toMatch(/HTTP 500: The sync failed with a database error/);
    });

    it('502 when v1 rejects the token (a mismatched GPDATA_SYNC_TOKEN)', async () => {
      const port = (v1.address() as AddressInfo).port;
      const wrong = await testApp({ gpdataSync: { apiV1Url: `http://127.0.0.1:${port}/api/v1`, token: 'wrong' } });
      try {
        const response = await syncNow(wrong);
        expect(response.statusCode).toBe(502);
        expect(response.json().error.message).toMatch(/HTTP 401/);
      } finally {
        await wrong.close();
      }
    });

    it('502 when v1 is unreachable', async () => {
      const unreachable = await testApp({ gpdataSync: { apiV1Url: 'http://127.0.0.1:1/api/v1', token: TOKEN } });
      try {
        const response = await syncNow(unreachable);
        expect(response.statusCode).toBe(502);
        expect(response.json().error.message).toMatch(/could not be reached/);
      } finally {
        await unreachable.close();
      }
    });

    it('503 when this server has no sync settings', async () => {
      const response = await syncNow(unconfigured);
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe('sync_not_configured');
    });
  });
});
