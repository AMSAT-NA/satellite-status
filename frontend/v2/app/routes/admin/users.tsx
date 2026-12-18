import { Link } from 'react-router';

import { handleAuthFailure } from '~/api/auth';
import { api, type User } from '~/api/client';
import type { Route } from './+types/users';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'Users · AMSAT Satellite Status admin' }];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const { data, response } = await api.GET('/api/v2/admin/users');
  handleAuthFailure(response, request);
  if (data === undefined) {
    throw new Error('Could not load the users.');
  }
  return { users: data.data };
}

export function formatTime(iso: string | null): string {
  return iso === null ? 'Never' : new Date(iso).toLocaleString();
}

function status(user: User): string {
  return user.disabled_at !== null ? 'Disabled' : user.is_admin ? 'Admin' : 'User';
}

export default function Users({ loaderData }: Route.ComponentProps) {
  const { users } = loaderData;
  return (
    <>
      <div className="heading-row">
        <h1>Users</h1>
        <Link to="/admin/users/new" className="button">
          Add user
        </Link>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Username</th>
              <th>Name</th>
              <th>Callsign</th>
              <th>Email</th>
              <th>Role</th>
              <th>Last sign-in</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} className={user.disabled_at !== null ? 'disabled' : undefined}>
                <td>
                  <Link to={`/admin/users/${user.id}`}>{user.username}</Link>
                </td>
                <td>{user.display_name ?? ''}</td>
                <td>{user.callsign ?? ''}</td>
                <td>{user.email ?? ''}</td>
                <td>{status(user)}</td>
                <td>{formatTime(user.last_login_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
