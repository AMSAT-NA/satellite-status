import createClient from 'openapi-fetch';

import type { paths } from './schema';

/**
 * Typed client for api-v2. The types come from api-v2's OpenAPI document
 * (`npm run api:types`), so a changed endpoint is a TypeScript error here.
 *
 * Used from the browser only (clientLoader / clientAction): requests go to
 * the same origin, so the session cookie travels with them and api-v2's
 * Origin check passes. The frontend server never calls the admin API.
 */
export const api = createClient<paths>({
  // An absolute same-origin base: Request objects need one outside the
  // browser (tests); in the browser it's the page's own origin.
  baseUrl: typeof location === 'undefined' ? '' : location.origin,
  credentials: 'same-origin',
  // Looked up on each call, so tests can stub fetch.
  fetch: (request) => globalThis.fetch(request),
});

type UserListResponse = paths['/api/v2/admin/users']['get']['responses'][200]['content']['application/json'];
export type User = UserListResponse['data'][number];

/** api-v2's error body: { error: { code, message } }. */
export interface ApiError {
  error: { code: string; message: string };
}

/** The message to show for a failed call, whatever shape the body has. */
export function errorMessage(body: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const error = (body as Partial<ApiError>).error;
    if (error !== undefined && typeof error.message === 'string') {
      return error.message;
    }
  }
  return fallback;
}

type GpdataSyncResponse = paths['/api/v2/admin/gpdata-sync']['get']['responses'][200]['content']['application/json'];
export type GpdataSyncRun = GpdataSyncResponse['data']['runs'][number];
