import { Form, redirect, useNavigation, useSearchParams } from 'react-router';

import { safeNext } from '~/api/auth';
import { api, errorMessage } from '~/api/client';
import type { Route } from './+types/sign-in';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'Sign in · AMSAT Satellite Status admin' }];
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const form = await request.formData();
  const { error, response } = await api.POST('/api/v2/auth/sign-in', {
    body: { username: String(form.get('username') ?? ''), password: String(form.get('password') ?? '') },
  });
  if (error !== undefined || !response.ok) {
    return { error: errorMessage(error, response.status === 429 ? 'Too many attempts. Wait a minute and try again.' : undefined) };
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
        <label>
          Username
          <input name="username" autoComplete="username" required autoFocus />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {actionData?.error !== undefined && (
          <p className="error" role="alert">
            {actionData.error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </Form>
    </main>
  );
}
