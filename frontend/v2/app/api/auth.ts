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
 * Where to go after signing in: the page that sent the user to sign in, if
 * it's an admin page on this site, else the dashboard. Anything else
 * (another site, "//evil.example") is ignored, so the link can't be used to
 * send someone elsewhere.
 */
export function safeNext(next: string | null): string {
  if (next !== null && /^\/admin(\/|\?|$)/.test(next) && !next.startsWith('//')) {
    return next;
  }
  return '/admin';
}
