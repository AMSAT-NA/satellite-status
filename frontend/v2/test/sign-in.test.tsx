import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SignIn, { clientAction } from '~/routes/admin/sign-in';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSignIn(next = '/admin/users') {
  const Stub = createRoutesStub([
    // The stub passes route props loosely; the real types come from typegen.
    { path: '/admin/sign-in', Component: SignIn as never, action: clientAction as never },
    { path: '/admin/users', Component: () => <p>users page</p> },
    { path: '/admin', Component: () => <p>dashboard</p> },
  ]);
  return render(<Stub initialEntries={[`/admin/sign-in?next=${encodeURIComponent(next)}`]} />);
}

function submit(username: string, password: string) {
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: username } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('sign-in page', () => {
  it("shows api-v2's message when sign-in fails", async () => {
    const fetch = vi.fn(async () => json(401, { error: { code: 'invalid_credentials', message: 'Username or password is incorrect.' } }));
    vi.stubGlobal('fetch', fetch);
    renderSignIn();

    submit('admin', 'wrong');

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Username or password is incorrect.');
    const request = (fetch.mock.calls[0] as unknown as [Request])[0];
    expect(request.method).toBe('POST');
    expect(new URL(request.url).pathname).toBe('/api/v2/auth/sign-in');
    expect(await request.json()).toEqual({ username: 'admin', password: 'wrong' });
  });

  it('goes back to the page that asked for sign-in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { data: { id: 1, username: 'admin' } })));
    renderSignIn('/admin/users');

    submit('admin', 'password');

    await waitFor(() => expect(screen.getByText('users page')).toBeTruthy());
  });
});
