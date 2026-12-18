import { startAuthentication } from '@simplewebauthn/browser';
import { Form, redirect, useNavigation, useSearchParams } from 'react-router';

import { safeNext } from '~/api/auth';
import { api, errorMessage } from '~/api/client';
import { passkeyErrorMessage } from '~/api/passkeys';
import type { Route } from './+types/sign-in';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'Sign in · AMSAT Satellite Status admin' }];
}

const TOO_MANY = 'Too many attempts. Wait a minute and try again.';

/**
 * Passkey sign-in (docs/agents/admin-auth.md): ask api-v2 for a challenge,
 * let the browser pick and unlock one of this site's passkeys, and send the
 * signed answer back. No username or password.
 */
export async function clientAction({ request }: Route.ClientActionArgs) {
  const started = await api.POST('/api/v2/auth/passkey/options');
  if (started.data === undefined) {
    return { error: errorMessage(started.error, started.response.status === 429 ? TOO_MANY : undefined) };
  }

  let credential;
  try {
    credential = await startAuthentication({ optionsJSON: started.data.data.options as never });
  } catch (error) {
    return { error: passkeyErrorMessage(error) };
  }

  const { error, response } = await api.POST('/api/v2/auth/passkey/sign-in', { body: { credential: credential as never } });
  if (error !== undefined || !response.ok) {
    return { error: errorMessage(error, response.status === 429 ? TOO_MANY : undefined) };
  }
  return redirect(safeNext(new URL(request.url).searchParams.get('next')));
}

export default function SignIn({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const [params] = useSearchParams();
  const busy = navigation.state !== 'idle';

  return (
    <main className="page narrow">
      <h1>Sign in</h1>
      <p className="muted">AMSAT Satellite Status admin</p>
      <Form method="post" action={`/admin/sign-in?${params.toString()}`} className="stack">
        <p>Sign in with the passkey you set up for this site, on this device or your phone.</p>
        {actionData?.error !== undefined && (
          <p className="error" role="alert">
            {actionData.error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
        </button>
        <p className="muted">No passkey yet, or a new device? Ask an admin for a sign-in link.</p>
      </Form>
    </main>
  );
}
