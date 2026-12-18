import type { WildApricotConfig } from './auth/wildapricot.js';

/**
 * Runtime configuration from the environment. Uses the same MYSQL_*
 * and SITE_URL variables as the v1 API, plus WILDAPRICOT_* for member
 * sign-in (docs/agents/wildapricot-auth.md).
 */
export interface Config {
  port: number;
  /** Public base URL, scheme + host, no trailing slash, like v1's SITE_URL. */
  siteUrl: string;
  db: {
    host: string;
    port: number;
    user: string;
    password: string;
    database: string;
  };
  wildApricot: WildApricotConfig;
  /**
   * Where "Sync now" runs a gpdata-sync: v1's POST /gpdata-sync.php, over
   * the internal network, with the shared GPDATA_SYNC_TOKEN. null when
   * either is unset; the admin endpoint then answers 503.
   */
  gpdataSync: GpdataSyncConfig | null;
}

export interface GpdataSyncConfig {
  /** v1's internal base URL, e.g. http://api/api/v1 (API_V1_INTERNAL_URL). */
  apiV1Url: string;
  token: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set.`);
  }
  return value;
}

/** SITE_URL as v1 uses it: an http(s) origin; a trailing slash is dropped. */
function siteUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`SITE_URL must be a URL like https://status.amsat.org, got "${value}".`);
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`SITE_URL must be scheme + host only (e.g. https://status.amsat.org), got "${value}".`);
  }
  return url.origin;
}

/** An https origin (WildApricot only works over https). */
function httpsOrigin(value: string, name: string): string {
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    // reported below
  }
  if (url === undefined || url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be https:// + host only (e.g. https://launch.amsat.org), got "${value}".`);
  }
  return url.origin;
}

function positiveInteger(value: string, name: string): number {
  const parsed = Number(value);
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a number, got "${value}".`);
  }
  return parsed;
}

function port(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`${name} must be a port number, got "${value}".`);
  }
  return parsed;
}

/**
 * API_V1_INTERNAL_URL + GPDATA_SYNC_TOKEN, both or neither. The sync itself
 * stays in v1 (api/v1/lib/gpdata_sync.php), which also runs it daily, so
 * there is one implementation (docs/agents/gpdata-sync.md).
 */
function gpdataSync(env: NodeJS.ProcessEnv): GpdataSyncConfig | null {
  const rawUrl = env['API_V1_INTERNAL_URL']?.trim() ?? '';
  const token = env['GPDATA_SYNC_TOKEN']?.trim() ?? '';
  if (rawUrl === '' || token === '') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`API_V1_INTERNAL_URL must be a URL like http://api/api/v1, got "${rawUrl}".`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`API_V1_INTERNAL_URL must be http(s), got "${rawUrl}".`);
  }
  return { apiV1Url: url.href.replace(/\/+$/, ''), token };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: port(env['PORT'], 3000, 'PORT'),
    siteUrl: siteUrl(required(env, 'SITE_URL')),
    db: {
      host: required(env, 'MYSQL_HOST'),
      port: port(env['MYSQL_PORT'], 3306, 'MYSQL_PORT'),
      user: required(env, 'MYSQL_USER'),
      password: required(env, 'MYSQL_PASSWORD'),
      database: required(env, 'MYSQL_DATABASE'),
    },
    wildApricot: {
      siteUrl: httpsOrigin(required(env, 'WILDAPRICOT_SITE_URL'), 'WILDAPRICOT_SITE_URL'),
      accountId: positiveInteger(required(env, 'WILDAPRICOT_ACCOUNT_ID'), 'WILDAPRICOT_ACCOUNT_ID'),
      clientId: required(env, 'WILDAPRICOT_CLIENT_ID'),
      clientSecret: required(env, 'WILDAPRICOT_CLIENT_SECRET'),
    },
    gpdataSync: gpdataSync(env),
  };
}
