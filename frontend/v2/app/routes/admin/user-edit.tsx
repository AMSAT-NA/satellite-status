import { data, Form, Link, useNavigation } from 'react-router';

import { handleAuthFailure } from '~/api/auth';
import { api, errorMessage } from '~/api/client';
import type { Route } from './+types/user-edit';
import { useMe } from './layout';
import { optional } from './user-new';
import { formatTime } from './users';

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.user.username ?? 'User'} · AMSAT Satellite Status admin` }];
}

export async function clientLoader({ request, params }: Route.ClientLoaderArgs) {
  const { data: list, response } = await api.GET('/api/v2/admin/users');
  handleAuthFailure(response, request);
  const user = list?.data.find((u) => u.id === Number(params.id));
  if (user === undefined) {
    throw data('No such user.', { status: 404 });
  }
  return { user };
}

type ActionResult = { intent: string; ok: true; message: string } | { intent: string; ok: false; message: string };

export async function clientAction({ request, params }: Route.ClientActionArgs): Promise<ActionResult> {
  const id = Number(params.id);
  const form = await request.formData();
  const intent = String(form.get('intent'));

  if (intent === 'password') {
    const { error, response } = await api.PUT('/api/v2/admin/users/{id}/password', {
      params: { path: { id } },
      body: { password: String(form.get('password') ?? '') },
    });
    handleAuthFailure(response, request);
    return response.ok
      ? { intent, ok: true, message: 'Password set. The user’s other sessions were signed out.' }
      : { intent, ok: false, message: errorMessage(error) };
  }

  const { error, response } = await api.PATCH('/api/v2/admin/users/{id}', {
    params: { path: { id } },
    body: {
      email: String(form.get('email') ?? '').trim(),
      display_name: optional(form.get('display_name')),
      callsign: optional(form.get('callsign')),
      is_admin: form.get('is_admin') === 'on',
      disabled: form.get('disabled') === 'on',
    },
  });
  handleAuthFailure(response, request);
  return response.ok ? { intent, ok: true, message: 'Saved.' } : { intent, ok: false, message: errorMessage(error) };
}

function Result({ result, intent }: { result: ActionResult | undefined; intent: string }) {
  if (result === undefined || result.intent !== intent) {
    return null;
  }
  return (
    <p className={result.ok ? 'success' : 'error'} role={result.ok ? 'status' : 'alert'}>
      {result.message}
    </p>
  );
}

export default function EditUser({ loaderData, actionData }: Route.ComponentProps) {
  const { user } = loaderData;
  const me = useMe();
  const isMe = me.id === user.id;
  const busy = useNavigation().state !== 'idle';

  return (
    <>
      <p>
        <Link to="/admin/users">← Users</Link>
      </p>
      <h1>{user.username}</h1>
      <p className="muted">
        Added {formatTime(user.created_at)} · last sign-in {formatTime(user.last_login_at)}
      </p>

      {/* key: reset the form to the saved values after each save */}
      <Form method="post" className="stack narrow" key={JSON.stringify(user)}>
        <input type="hidden" name="intent" value="details" />
        <label>
          Email
          <input name="email" type="email" required maxLength={255} defaultValue={user.email} />
        </label>
        <label>
          Name <span className="muted">(optional)</span>
          <input name="display_name" maxLength={255} defaultValue={user.display_name ?? ''} />
        </label>
        <label>
          Callsign <span className="muted">(optional)</span>
          <input name="callsign" maxLength={20} defaultValue={user.callsign ?? ''} />
        </label>
        <label className="checkbox">
          <input name="is_admin" type="checkbox" defaultChecked={user.is_admin} disabled={isMe} /> Admin
        </label>
        <label className="checkbox">
          <input name="disabled" type="checkbox" defaultChecked={user.disabled_at !== null} disabled={isMe} /> Disabled
          (can't sign in)
        </label>
        {isMe && (
          <>
            {/* A disabled checkbox isn't submitted; keep our own values. */}
            <input type="hidden" name="is_admin" value={user.is_admin ? 'on' : ''} />
            <p className="muted">You can't remove your own admin rights or disable yourself.</p>
          </>
        )}
        <Result result={actionData} intent="details" />
        <button type="submit" disabled={busy}>
          Save
        </button>
      </Form>

      <h2>Set a new password</h2>
      <Form method="post" className="stack narrow" key={`password-${actionData?.intent === 'password' && actionData.ok ? 'done' : 'open'}`}>
        <input type="hidden" name="intent" value="password" />
        <label>
          New password <span className="muted">(at least 12 characters)</span>
          <input name="password" type="password" required minLength={12} autoComplete="new-password" />
        </label>
        <Result result={actionData} intent="password" />
        <button type="submit" disabled={busy}>
          Set password
        </button>
      </Form>
    </>
  );
}
