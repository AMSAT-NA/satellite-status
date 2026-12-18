import { Form, NavLink, Outlet, redirect, useRouteLoaderData } from 'react-router';

import { handleAuthFailure, V1_ADMIN } from '~/api/auth';
import { api, type User } from '~/api/client';
import type { Route } from './+types/layout';

/** Every admin page: needs a signed-in admin (api-v2 checks it again). */
export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const { data, response } = await api.GET('/api/v2/auth/me');
  handleAuthFailure(response, request);
  if (data === undefined) {
    throw new Error('Could not reach the API.');
  }
  // Signed in with WildApricot: the admin needs a passkey sign-in
  // (docs/agents/wildapricot-auth.md), which replaces that session.
  if (data.session.method !== 'passkey') {
    const here = new URL(request.url);
    throw redirect(`/admin/sign-in?next=${encodeURIComponent(here.pathname + here.search)}`);
  }
  if (!data.data.is_admin) {
    throw new Response('Only admins can use these pages.', { status: 403, statusText: 'Only admins can use these pages.' });
  }
  return { me: data.data };
}

/** The signed-in admin, for any page inside the layout. */
export function useMe(): User {
  const loaderData = useRouteLoaderData<typeof clientLoader>('routes/admin/layout');
  if (loaderData === undefined) {
    throw new Error('useMe() used outside the admin layout');
  }
  return loaderData.me;
}

export function HydrateFallback() {
  return (
    <main className="page narrow">
      <p className="muted">Loading…</p>
    </main>
  );
}

export default function AdminLayout({ loaderData }: Route.ComponentProps) {
  const { me } = loaderData;
  return (
    <>
      <header className="topbar">
        <nav>
          <strong className="brand">Status admin</strong>
          {/* v1's admin is another app: a full page load, not a client route. */}
          <NavLink to="/admin/dashboard">Dashboard</NavLink>
          <a href={V1_ADMIN}>Satellites</a>
          <NavLink to="/admin/gpdata-sync">GP data sync</NavLink>
          <NavLink to="/admin/users">Users</NavLink>
        </nav>
        <Form method="post" action="/admin/sign-out" className="signout">
          <span className="muted">{me.display_name ?? me.username}</span>
          <button type="submit" className="link">
            Sign out
          </button>
        </Form>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </>
  );
}
