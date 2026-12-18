import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.js';

const wildApricot = {
  WILDAPRICOT_SITE_URL: 'https://launch.amsat.org',
  WILDAPRICOT_ACCOUNT_ID: '123456',
  WILDAPRICOT_CLIENT_ID: 'client',
  WILDAPRICOT_CLIENT_SECRET: 'secret',
};
const base = { MYSQL_HOST: 'db', MYSQL_USER: 'u', MYSQL_PASSWORD: 'p', MYSQL_DATABASE: 'd', ...wildApricot };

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

describe('WILDAPRICOT_*', () => {
  const withSite = { ...base, SITE_URL: 'https://status.amsat.org' };

  it('reads the WildApricot app', () => {
    expect(loadConfig(withSite).wildApricot).toEqual({
      siteUrl: 'https://launch.amsat.org',
      accountId: 123456,
      clientId: 'client',
      clientSecret: 'secret',
    });
  });

  for (const name of Object.keys(wildApricot)) {
    it(`requires ${name}`, () => {
      expect(() => loadConfig({ ...withSite, [name]: '' })).toThrow(new RegExp(`${name} is not set`));
    });
  }

  for (const bad of ['http://launch.amsat.org', 'launch.amsat.org', 'https://launch.amsat.org/sys']) {
    it(`rejects WILDAPRICOT_SITE_URL ${bad}`, () => {
      expect(() => loadConfig({ ...withSite, WILDAPRICOT_SITE_URL: bad })).toThrow(/WILDAPRICOT_SITE_URL must be/);
    });
  }

  it('rejects an account id that isn\'t a number', () => {
    expect(() => loadConfig({ ...withSite, WILDAPRICOT_ACCOUNT_ID: '12a' })).toThrow(/WILDAPRICOT_ACCOUNT_ID must be/);
  });
});
