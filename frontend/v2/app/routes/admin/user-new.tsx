import { Form, Link, redirect, useNavigation } from 'react-router';

import { handleAuthFailure } from '~/api/auth';
import { api, errorMessage } from '~/api/client';
import type { Route } from './+types/user-new';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'Add user · AMSAT Satellite Status admin' }];
}

/** Empty form fields mean "not set" (null), not an empty string. */
export function optional(value: FormDataEntryValue | null): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? null : text;
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const form = await request.formData();
  const { data, error, response } = await api.POST('/api/v2/admin/users', {
    body: {
      username: String(form.get('username') ?? '').trim(),
      email: String(form.get('email') ?? '').trim(),
      password: String(form.get('password') ?? ''),
      display_name: optional(form.get('display_name')),
      callsign: optional(form.get('callsign')),
      is_admin: form.get('is_admin') === 'on',
    },
  });
  handleAuthFailure(response, request);
  if (data === undefined) {
    return { error: errorMessage(error) };
  }
  return redirect(`/admin/users/${data.data.id}`);
}

export default function NewUser({ actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== 'idle';
  return (
    <>
      <p>
        <Link to="/admin/users">← Users</Link>
      </p>
      <h1>Add user</h1>
      <p className="muted">For someone who signs in with a username and password. They aren't an admin unless you tick the box.</p>
      <Form method="post" className="stack narrow">
        <label>
          Username
          <input name="username" required maxLength={255} pattern="[A-Za-z0-9._@\-]+" autoComplete="off" />
        </label>
        <label>
          Email
          <input name="email" type="email" required maxLength={255} />
        </label>
        <label>
          Name <span className="muted">(optional)</span>
          <input name="display_name" maxLength={255} />
        </label>
        <label>
          Callsign <span className="muted">(optional)</span>
          <input name="callsign" maxLength={20} />
        </label>
        <label>
          Password <span className="muted">(at least 12 characters)</span>
          <input name="password" type="password" required minLength={12} autoComplete="new-password" />
        </label>
        <label className="checkbox">
          <input name="is_admin" type="checkbox" /> Admin
        </label>
        {actionData?.error !== undefined && (
          <p className="error" role="alert">
            {actionData.error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          Add user
        </button>
      </Form>
    </>
  );
}
