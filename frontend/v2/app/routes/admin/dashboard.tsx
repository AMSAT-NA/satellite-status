import { Link } from 'react-router';

import { handleAuthFailure, V1_ADMIN } from '~/api/auth';
import { api } from '~/api/client';
import type { Route } from './+types/dashboard';
import { RunStatus, runSummary } from './gpdata-sync';
import { formatTime } from './users';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'Dashboard · AMSAT Satellite Status admin' }];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const { data, response } = await api.GET('/api/v2/admin/dashboard');
  handleAuthFailure(response, request);
  if (data === undefined) {
    throw new Error('Could not load the dashboard.');
  }
  return data.data;
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="stat">
      <span className="stat-value">{value.toLocaleString()}</span>
      <span className="muted">{label}</span>
    </div>
  );
}

export default function Dashboard({ loaderData }: Route.ComponentProps) {
  const { catalog, reports, users, last_gpdata_sync: lastSync } = loaderData;
  return (
    <>
      <h1>Dashboard</h1>

      <section aria-labelledby="reports">
        <h2 id="reports">Reports</h2>
        <div className="stats">
          <Stat value={reports.last_24_hours} label="last 24 hours" />
          <Stat value={reports.last_7_days} label="last 7 days" />
          <Stat value={reports.reporters_last_7_days} label="callsigns reporting, last 7 days" />
        </div>
      </section>

      <section aria-labelledby="catalog">
        <h2 id="catalog">Catalog</h2>
        <div className="stats">
          <Stat value={catalog.entries} label="satellites and modes" />
          <Stat value={catalog.without_norad_id} label="without a NORAD ID" />
        </div>
        <p>
          {/* v1's admin is another app: a full page load, not a client route. */}
          <a href={V1_ADMIN}>Manage satellites</a> <span className="muted">(the v1 admin, with its own sign-in)</span>
        </p>
      </section>

      <section aria-labelledby="gpdata">
        <h2 id="gpdata">GP data sync</h2>
        {lastSync === null ? (
          <p className="muted">No runs yet.</p>
        ) : (
          <p>
            Last run {formatTime(lastSync.started_at)}: <RunStatus run={lastSync} />, {runSummary(lastSync)}.
          </p>
        )}
        <p>
          <Link to="/admin/gpdata-sync">Sync now and recent runs</Link>
        </p>
      </section>

      <section aria-labelledby="users">
        <h2 id="users">Users</h2>
        <div className="stats">
          <Stat value={users.enabled} label="can sign in" />
          <Stat value={users.admins} label="admins" />
        </div>
        <p>
          <Link to="/admin/users">Manage users</Link>
        </p>
      </section>
    </>
  );
}
