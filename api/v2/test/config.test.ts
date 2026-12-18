import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.js';

const base = { MYSQL_HOST: 'db', MYSQL_USER: 'u', MYSQL_PASSWORD: 'p', MYSQL_DATABASE: 'd' };

describe('SITE_URL', () => {
  it('is required', () => {
    expect(() => loadConfig(base)).toThrow(/SITE_URL is not set/);
  });

  it('drops a trailing slash', () => {
    expect(loadConfig({ ...base, SITE_URL: 'https://status.amsat.org/' }).siteUrl).toBe('https://status.amsat.org');
  });

  it('keeps a port (local dev)', () => {
    expect(loadConfig({ ...base, SITE_URL: 'http://localhost:8082' }).siteUrl).toBe('http://localhost:8082');
  });

  for (const bad of ['status.amsat.org', 'ftp://status.amsat.org', 'https://status.amsat.org/api', 'https://x.org/?a=1']) {
    it(`rejects ${bad}`, () => {
      expect(() => loadConfig({ ...base, SITE_URL: bad })).toThrow(/SITE_URL must be/);
    });
  }
});

describe('gpdata-sync (Sync now)', () => {
  const site = { ...base, SITE_URL: 'https://status.amsat.org' };

  it('is off unless both API_V1_INTERNAL_URL and GPDATA_SYNC_TOKEN are set', () => {
    expect(loadConfig(site).gpdataSync).toBeNull();
    expect(loadConfig({ ...site, GPDATA_SYNC_TOKEN: 't' }).gpdataSync).toBeNull();
    expect(loadConfig({ ...site, API_V1_INTERNAL_URL: 'http://api/api/v1' }).gpdataSync).toBeNull();
  });

  it('reads both, dropping a trailing slash', () => {
    expect(loadConfig({ ...site, API_V1_INTERNAL_URL: 'http://api/api/v1/', GPDATA_SYNC_TOKEN: ' t ' }).gpdataSync).toEqual({
      apiV1Url: 'http://api/api/v1',
      token: 't',
    });
  });

  it('rejects a URL that is not http(s)', () => {
    expect(() => loadConfig({ ...site, API_V1_INTERNAL_URL: 'api/v1', GPDATA_SYNC_TOKEN: 't' })).toThrow(/API_V1_INTERNAL_URL/);
    expect(() => loadConfig({ ...site, API_V1_INTERNAL_URL: 'file:///etc', GPDATA_SYNC_TOKEN: 't' })).toThrow(/API_V1_INTERNAL_URL/);
  });
});
