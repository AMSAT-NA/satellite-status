import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { API_VERSION } from '../src/version.js';
import { testApp } from './helpers.js';

describe('OpenAPI document', () => {
  let app: Awaited<ReturnType<typeof testApp>>;

  beforeAll(async () => {
    app = await testApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('is served at /api/v2/docs/json and documents every route', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v2/docs/json' });

    expect(response.statusCode).toBe(200);
    const doc = response.json();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.version).toBe(API_VERSION);
    expect(Object.keys(doc.paths).sort()).toEqual([
      '/api/v2/admin/dashboard',
      '/api/v2/admin/gpdata-sync',
      '/api/v2/admin/users',
      '/api/v2/admin/users/{id}',
      '/api/v2/admin/users/{id}/enrollment',
      '/api/v2/admin/users/{id}/passkeys',
      '/api/v2/admin/users/{id}/passkeys/{passkeyId}',
      '/api/v2/auth/enrollment/complete',
      '/api/v2/auth/enrollment/options',
      '/api/v2/auth/me',
      '/api/v2/auth/passkey/options',
      '/api/v2/auth/passkey/sign-in',
      '/api/v2/auth/sign-out',
      '/api/v2/auth/wildapricot/callback',
      '/api/v2/auth/wildapricot/start',
      '/api/v2/health',
    ]);
    expect(doc.paths['/api/v2/health'].get.responses).toHaveProperty('503');
  });

  it('serves the Swagger UI at /api/v2/docs', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v2/docs' });

    expect([200, 302]).toContain(response.statusCode);
  });

  it('matches the committed openapi.json (npm run openapi)', async () => {
    const { readFile } = await import('node:fs/promises');
    const committed = JSON.parse(await readFile(new URL('../openapi.json', import.meta.url), 'utf8'));
    const response = await app.inject({ method: 'GET', url: '/api/v2/docs/json' });
    expect(response.json()).toEqual(committed);
  });
});
