import { Form, redirect, useSearchParams } from 'react-router';

import { ADMIN_HOME } from '~/api/auth';
import { api } from '~/api/client';
import type { Route } from './+types/account';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'Your account · AMSAT Satellite Status' }];
}

/** AMSAT's WildApricot site, where members manage their profile. */
export const MEMBER_SITE = 'https://launch.amsat.org';

/** api-v2's WildApricot sign-in: a full-page link, since it leaves the site. */
export const WILDAPRICOT_SIGN_IN = '/api/v2/auth/wildapricot/start';

/** What api-v2 puts in ?sign_in= when signing in didn't work. */
export const SIGN_IN_FAILURES: Record<string, string> = {
  failed: "Signing in didn't finish. Please try again.",
  unavailable: "We couldn't reach launch.amsat.org just now. Please try again in a few minutes.",
  not_member:
    'Signing in needs a current AMSAT membership. If you renewed recently, it can take a little while to show; otherwise you can renew at launch.amsat.org.',
  disabled: 'This account has been disabled. Contact AMSAT if you think that’s a mistake.',
};

/**
 * The member's own account (#44, docs/agents/wildapricot-auth.md). Loaded
 * in the browser, like the admin: the frontend server never sees sessions.
 */
export async function clientLoader() {
  const { data, response } = await api.GET('/api/v2/auth/me');
  if (response.status === 401) {
    return { me: null };
  }
  if (data === undefined) {
    throw new Error('Could not reach the API.');
  }
  return { me: data };
}

/** POST-only: ends the session (on this site; launch.amsat.org is untouched). */
export async function clientAction() {
  await api.POST('/api/v2/auth/sign-out');
  return redirect('/account');
}

export function HydrateFallback() {
  return (
    <main className="page narrow">
      <p className="muted">Loading…</p>
    </main>
  );
}

export default function Account({ loaderData }: Route.ComponentProps) {
  const [params] = useSearchParams();
  const failure = params.get('sign_in');
  const { me } = loaderData;

  if (me === null) {
    return (
      <main className="page narrow stack">
        <h1>Sign in</h1>
        <p>AMSAT members sign in with the same email and password they use on launch.amsat.org.</p>
        {failure !== null && (
          <p className="error" role="alert">
            {SIGN_IN_FAILURES[failure] ?? SIGN_IN_FAILURES['failed']}
          </p>
        )}
        <a className="button" href={WILDAPRICOT_SIGN_IN}>
          Sign in with launch.amsat.org
        </a>
        <p className="muted">You don’t need to sign in to send a status report.</p>
      </main>
    );
  }

  const user = me.data;
  return (
    <main className="page narrow stack">
      <h1>Your account</h1>
      <dl>
        <dt>Name</dt>
        <dd>{user.display_name ?? user.username}</dd>
        <dt>Call sign</dt>
        <dd>{user.callsign ?? <span className="muted">none</span>}</dd>
        {user.amsat_member_number !== null && (
          <>
            <dt>AMSAT member number</dt>
            <dd>{user.amsat_member_number}</dd>
          </>
        )}
      </dl>
      {me.session.method === 'wildapricot' && user.callsign === null && (
        <p className="error" role="status">
          Your AMSAT profile has no valid call sign. Add it on{' '}
          <a href={MEMBER_SITE} rel="noopener">
            launch.amsat.org
          </a>
          , then sign out and sign in again.
        </p>
      )}
      {me.session.method === 'wildapricot' && (
        <p className="muted">
          These details come from your AMSAT profile on launch.amsat.org and are updated each time you sign in.
        </p>
      )}
      {me.session.method === 'passkey' && user.is_admin && (
        <p>
          <a href={ADMIN_HOME}>Go to the admin</a>
        </p>
      )}
      <Form method="post" action="/account">
        <button type="submit" className="secondary">
          Sign out
        </button>
      </Form>
    </main>
  );
}
