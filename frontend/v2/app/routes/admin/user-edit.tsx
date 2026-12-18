import { useState } from 'react';
import { data, Form, Link, useNavigation, useSearchParams } from 'react-router';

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
  const passkeys = await api.GET('/api/v2/admin/users/{id}/passkeys', { params: { path: { id: user.id } } });
  handleAuthFailure(passkeys.response, request);
  return { user, passkeys: passkeys.data?.data ?? [] };
}

type ActionResult =
  | { intent: string; ok: true; message: string; link?: { url: string; expires_at: string } }
  | { intent: string; ok: false; message: string };

export async function clientAction({ request, params }: Route.ClientActionArgs): Promise<ActionResult> {
  const id = Number(params.id);
  const form = await request.formData();
  const intent = String(form.get('intent'));

  if (intent === 'link') {
    const { data: made, error, response } = await api.POST('/api/v2/admin/users/{id}/enrollment', { params: { path: { id } } });
    handleAuthFailure(response, request);
    return made !== undefined
      ? { intent, ok: true, message: 'Link made.', link: made.data }
      : { intent, ok: false, message: errorMessage(error) };
  }

  if (intent === 'remove-passkey') {
    const { error, response } = await api.DELETE('/api/v2/admin/users/{id}/passkeys/{passkeyId}', {
      params: { path: { id, passkeyId: Number(form.get('passkey')) } },
    });
    handleAuthFailure(response, request);
    return response.ok
      ? { intent, ok: true, message: 'Passkey removed. The user’s other sessions were signed out.' }
      : { intent, ok: false, message: errorMessage(error) };
  }

  // Members who sign in with WildApricot have no email stored; leave it unset.
  const email = String(form.get('email') ?? '').trim();
  const { error, response } = await api.PATCH('/api/v2/admin/users/{id}', {
    params: { path: { id } },
    body: {
      ...(email === '' ? {} : { email }),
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

function EnrollmentLink({ url, expiresAt }: { url: string; expiresAt: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack">
      <label>
        Link <span className="muted">(shown once; expires {formatTime(expiresAt)})</span>
        <input readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
      </label>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          void navigator.clipboard.writeText(url).then(() => setCopied(true));
        }}
      >
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
}

export default function EditUser({ loaderData, actionData }: Route.ComponentProps) {
  const { user, passkeys } = loaderData;
  const [params] = useSearchParams();
  const added = params.get('added') === '1';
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
        {user.amsat_member_number !== null && <> · AMSAT member {user.amsat_member_number}</>}
      </p>

      {/* key: reset the form to the saved values after each save */}
      <Form method="post" className="stack narrow" key={JSON.stringify(user)}>
        <input type="hidden" name="intent" value="details" />
        <label>
          Email
          <input name="email" type="email" required={user.email !== null} maxLength={255} defaultValue={user.email ?? ''} />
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

      <h2>Passkeys</h2>
      {passkeys.length === 0 ? (
        <p>No passkey yet, so {isMe ? 'you' : 'they'} can't sign in. Make a sign-in link below.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Added</th>
                <th>Last used</th>
                <th>
                  <span className="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {passkeys.map((passkey) => (
                <tr key={passkey.id}>
                  <td>
                    {passkey.name}
                    {passkey.backed_up && <span className="muted"> (synced)</span>}
                  </td>
                  <td>{formatTime(passkey.created_at)}</td>
                  <td>{formatTime(passkey.last_used_at)}</td>
                  <td>
                    <Form method="post">
                      <input type="hidden" name="intent" value="remove-passkey" />
                      <input type="hidden" name="passkey" value={passkey.id} />
                      <button type="submit" className="secondary" disabled={busy || (isMe && passkeys.length === 1)}>
                        Remove
                      </button>
                    </Form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Result result={actionData} intent="remove-passkey" />

      <h2>Sign-in link</h2>
      {added && passkeys.length === 0 && (
        <p className="success" role="status">
          User added. Make a sign-in link and send it to them.
        </p>
      )}
      <p className="muted">
        A one-time link, valid for 24 hours, that lets {isMe ? 'you' : 'them'} set up a passkey: a first one, or one for
        another device. Making a new link cancels any unused one. Send it privately: whoever opens it can add a passkey to
        this account.
      </p>
      <Form method="post" className="stack narrow">
        <input type="hidden" name="intent" value="link" />
        {actionData?.intent === 'link' && actionData.ok && actionData.link !== undefined ? (
          <EnrollmentLink url={actionData.link.url} expiresAt={actionData.link.expires_at} />
        ) : (
          <Result result={actionData} intent="link" />
        )}
        <button type="submit" disabled={busy || user.disabled_at !== null}>
          Make a sign-in link
        </button>
      </Form>
    </>
  );
}
