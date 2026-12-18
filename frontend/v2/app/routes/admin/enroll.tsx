import { startRegistration } from '@simplewebauthn/browser';
import { Form, redirect, useNavigation } from 'react-router';

import { ADMIN_HOME } from '~/api/auth';
import { api, errorMessage } from '~/api/client';
import { guessDeviceName, passkeyErrorMessage } from '~/api/passkeys';
import type { Route } from './+types/enroll';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'Set up a passkey · AMSAT Satellite Status admin' }];
}

/**
 * The token is after the # in the link an admin sent, so it never reaches
 * a server log or a Referer header. Only the browser can read it.
 */
function linkToken(): string {
  return typeof location === 'undefined' ? '' : location.hash.replace(/^#/, '');
}

const INVALID = 'This link isn’t complete. Copy the whole link from the message you were sent.';

export async function clientLoader(_: Route.ClientLoaderArgs) {
  const token = linkToken();
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return { user: null, error: INVALID };
  }
  const { data, error } = await api.POST('/api/v2/auth/enrollment/options', { body: { token } });
  if (data === undefined) {
    return { user: null, error: errorMessage(error) };
  }
  return { user: data.data.user, error: null };
}

export function HydrateFallback() {
  return (
    <main className="page narrow">
      <p className="muted">Loading…</p>
    </main>
  );
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const token = linkToken();
  const form = await request.formData();
  // A fresh challenge: the person may have spent a while on the page.
  const opened = await api.POST('/api/v2/auth/enrollment/options', { body: { token } });
  if (opened.data === undefined) {
    return { error: errorMessage(opened.error) };
  }

  let credential;
  try {
    credential = await startRegistration({ optionsJSON: opened.data.data.options as never });
  } catch (error) {
    return { error: passkeyErrorMessage(error) };
  }

  const { error, response } = await api.POST('/api/v2/auth/enrollment/complete', {
    body: { token, name: String(form.get('name') ?? '').trim() || 'Passkey', credential: credential as never },
  });
  if (error !== undefined || !response.ok) {
    return { error: errorMessage(error) };
  }
  // The link is used up; keep it out of the history.
  history.replaceState(null, '', location.pathname);
  return redirect(ADMIN_HOME);
}

export default function Enroll({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== 'idle';
  const { user } = loaderData;

  if (user === null) {
    return (
      <main className="page narrow">
        <h1>Set up a passkey</h1>
        <p className="error" role="alert">
          {loaderData.error}
        </p>
      </main>
    );
  }

  return (
    <main className="page narrow">
      <h1>Set up a passkey</h1>
      <p>
        For <strong>{user.display_name ?? user.username}</strong> ({user.username}) on AMSAT Satellite Status.
      </p>
      <p className="muted">
        A passkey replaces a password. Your device keeps it and unlocks it with your fingerprint, face or PIN. This link
        works once.
      </p>
      <Form method="post" className="stack">
        <label>
          Name this passkey
          <input
            name="name"
            required
            maxLength={100}
            defaultValue={typeof navigator === 'undefined' ? 'Passkey' : guessDeviceName(navigator.userAgent)}
          />
        </label>
        {actionData?.error !== undefined && (
          <p className="error" role="alert">
            {actionData.error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? 'Waiting for your device…' : 'Create passkey'}
        </button>
      </Form>
    </main>
  );
}
