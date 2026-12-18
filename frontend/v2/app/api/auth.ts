import { data, redirect } from 'react-router';

/**
 * Turns api-v2's auth failures into navigation: 401 (signed out, or the
 * session ended) goes to the sign-in page and comes back afterwards; 403
 * shows the error page. Returns normally for any other status.
 */
export function handleAuthFailure(response: Response, request: Request): void {
  if (response.status === 401) {
    const here = new URL(request.url);
    throw redirect(`/admin/sign-in?next=${encodeURIComponent(here.pathname + here.search)}`);
  }
  if (response.status === 403) {
    throw data('Only admins can use these pages.', { status: 403, statusText: 'Only admins can use these pages.' });
  }
}

/**
 * The v2 admin's sections under /admin. Production routes only these to
 * frontend-v2; the rest of /admin is still v1's admin (deploy/docker-compose.yml).
 */
export const ADMIN_PATHS = ['users'] as const;

/** Where the v2 admin starts: its first section. */
export const ADMIN_HOME = '/admin/users';

/** v1's admin (satellites), a separate app until it's replaced. */
export const V1_ADMIN = '/admin/';

const NEXT_PATTERN = new RegExp(`^/admin/(${ADMIN_PATHS.join('|')})(/|\\?|$)`);

/**
 * Where to go after signing in: the page that sent the user to sign in, if
 * it's one of the v2 admin's pages, else the Users page. Anything else
 * (another site, "//evil.example", v1's pages) is ignored, so the link can't
 * be used to send someone elsewhere.
 */
export function safeNext(next: string | null): string {
  if (next !== null && NEXT_PATTERN.test(next)) {
    return next;
  }
  return ADMIN_HOME;
}
