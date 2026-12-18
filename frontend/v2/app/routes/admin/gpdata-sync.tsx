import { Form, Link, useNavigation } from 'react-router';

import { handleAuthFailure } from '~/api/auth';
import { api, errorMessage, type GpdataSyncRun } from '~/api/client';
import type { Route } from './+types/gpdata-sync';
import { formatTime } from './users';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'GP data sync · AMSAT Satellite Status admin' }];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const { data, response } = await api.GET('/api/v2/admin/gpdata-sync');
  handleAuthFailure(response, request);
  if (data === undefined) {
    throw new Error('Could not load the sync runs.');
  }
  return data.data;
}

type ActionResult = { ok: true; run: GpdataSyncRun } | { ok: false; message: string };

/** Sync now: api-v2 runs it and waits for the result (up to 90 seconds). */
export async function clientAction({ request }: Route.ClientActionArgs): Promise<ActionResult> {
  const { data, error, response } = await api.POST('/api/v2/admin/gpdata-sync');
  handleAuthFailure(response, request);
  return data !== undefined ? { ok: true, run: data.data } : { ok: false, message: errorMessage(error) };
}

const STATUS_LABEL: Record<GpdataSyncRun['status'], string> = {
  ok: 'OK',
  aborted: 'Aborted',
  error: 'Failed',
  running: 'Running',
};

const TRIGGER_LABEL: Record<GpdataSyncRun['trigger'], string> = {
  scheduled: 'Daily',
  manual: 'Sync now',
};

/** "AO-7, FO-29" or "None". */
function list(items: string[]): string {
  return items.length === 0 ? 'None' : items.join(', ');
}

/** One line about a run, for the dashboard and the run list. */
export function runSummary(run: GpdataSyncRun): string {
  if (run.status === 'ok') {
    return `${run.matched ?? 0} matched, ${run.changed.length} changed, ${run.not_in_feed.length} not in the feed`;
  }
  if (run.status === 'running') {
    return run.finished_at === null ? 'Still running, or stopped without finishing' : 'Running';
  }
  return run.reason ?? 'No reason recorded';
}

export function RunStatus({ run }: { run: GpdataSyncRun }) {
  return <span className={run.status === 'ok' ? 'success' : run.status === 'running' ? 'muted' : 'error'}>{STATUS_LABEL[run.status]}</span>;
}

/** Everything a run found, as v1's dashboard showed it after Sync now. */
export function RunDetail({ run }: { run: GpdataSyncRun }) {
  return (
    <dl className="details">
      <dt>Status</dt>
      <dd>
        <RunStatus run={run} />
        {run.reason !== null ? ` — ${run.reason}` : ''}
      </dd>
      <dt>Started</dt>
      <dd>
        {formatTime(run.started_at)} ({TRIGGER_LABEL[run.trigger]})
      </dd>
      <dt>Feed records</dt>
      <dd>{run.feed_records ?? 'n/a'}</dd>
      {run.status === 'ok' && (
        <>
          <dt>Matched</dt>
          <dd>{run.matched ?? 0} spacecraft</dd>
          <dt>Changed ({run.changed.length})</dt>
          <dd>
            {run.changed.length === 0
              ? 'None'
              : run.changed.map((c) => `${c.spacecraft} ${c.from ?? 'none'} → ${c.to}`).join(', ')}
          </dd>
          <dt>Not in the feed ({run.not_in_feed.length})</dt>
          <dd>
            {list(run.not_in_feed)}
            {run.not_in_feed.length > 0 && <span className="muted"> (their IDs were kept; add them to the feed upstream)</span>}
          </dd>
          {run.in_feed_without_id.length > 0 && (
            <>
              <dt>In the feed without an ID yet</dt>
              <dd>{list(run.in_feed_without_id)}</dd>
            </>
          )}
          {run.ambiguous.length > 0 && (
            <>
              <dt>Ambiguous, skipped</dt>
              <dd>{run.ambiguous.map((a) => `${a.spacecraft} (${a.feed.join(', ')})`).join('; ')}</dd>
            </>
          )}
        </>
      )}
    </dl>
  );
}

export default function GpdataSync({ loaderData, actionData }: Route.ComponentProps) {
  const { runs, sync_now_available } = loaderData;
  const syncing = useNavigation().state === 'submitting';
  const last = runs[0];

  return (
    <>
      <h1>GP data sync</h1>
      <p>
        NORAD IDs come only from the AMSAT GP feed. The sync runs automatically once a day; use <strong>Sync now</strong> to
        pick up new IDs sooner, for example during a launch. A spacecraft that isn’t in the feed keeps the ID it has.
      </p>

      {sync_now_available ? (
        <Form method="post" className="stack">
          <button type="submit" disabled={syncing}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
          {syncing && <p className="muted">This can take up to a minute.</p>}
        </Form>
      ) : (
        <p className="muted">Sync now isn’t set up on this server (API_V1_INTERNAL_URL and GPDATA_SYNC_TOKEN for api-v2).</p>
      )}

      {actionData !== undefined && !syncing && (
        <section aria-labelledby="result">
          <h2 id="result">Result</h2>
          {actionData.ok ? (
            <RunDetail run={actionData.run} />
          ) : (
            <p className="error" role="alert">
              Sync failed: {actionData.message}
            </p>
          )}
        </section>
      )}

      {/* After Sync now, the result above is the newest run. */}
      {last !== undefined && (actionData === undefined || !actionData.ok || actionData.run.id !== last.id) && (
        <section aria-labelledby="last-run">
          <h2 id="last-run">Last run</h2>
          <RunDetail run={last} />
        </section>
      )}

      <section aria-labelledby="recent">
        <h2 id="recent">Recent runs</h2>
        {runs.length === 0 ? (
          <p className="muted">No runs yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Trigger</th>
                  <th>Status</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td>{formatTime(run.started_at)}</td>
                    <td>{TRIGGER_LABEL[run.trigger]}</td>
                    <td>
                      <RunStatus run={run} />
                    </td>
                    <td className="wrap">{runSummary(run)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p>
        <Link to="/admin/dashboard">← Dashboard</Link>
      </p>
    </>
  );
}
