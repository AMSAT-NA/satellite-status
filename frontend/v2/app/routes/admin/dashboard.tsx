import { Link } from 'react-router';

import type { Route } from './+types/dashboard';
import { useMe } from './layout';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'Dashboard · AMSAT Satellite Status admin' }];
}

/** Placeholder: counts and the last gpdata-sync run come with the catalog pages (#75). */
export default function Dashboard() {
  const me = useMe();
  return (
    <>
      <h1>Dashboard</h1>
      <p>Signed in as {me.display_name ?? me.username}.</p>
      <ul>
        <li>
          <Link to="/admin/users">Users</Link>: who can sign in, and who is an admin.
        </li>
        <li className="muted">Spacecraft, modes and categories: after the catalog migration (#26).</li>
      </ul>
    </>
  );
}
