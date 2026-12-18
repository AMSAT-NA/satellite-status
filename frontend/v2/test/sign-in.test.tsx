import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SignIn, { clientAction } from '~/routes/admin/sign-in';

// The browser's passkey prompt, which jsdom doesn't have.
const startAuthentication = vi.hoisted(() => vi.fn());
vi.mock('@simplewebauthn/browser', async (original) => ({
  ...(await original<typeof import('@simplewebauthn/browser')>()),
  startAuthentication,
}));

const OPTIONS = { challenge: 'abc', rpId: 'localhost', allowCredentials: [], userVerification: 'required' };
const CREDENTIAL = { id: 'cred', rawId: 'cred', type: 'public-key', response: {}, clientExtensionResults: {} };

beforeEach(() => {
  startAuthentication.mockResolvedValue(CREDENTIAL);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  startAuthentication.mockReset();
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

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** api-v2: the options call, then the sign-in call. */
function stubApi(signIn: Response) {
  const fetch = vi.fn(async (request: Request) =>
    new URL(request.url).pathname === '/api/v2/auth/passkey/options' ? json(200, { data: { options: OPTIONS } }) : signIn,
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const signInButton = () => screen.getByRole('button', { name: 'Sign in with a passkey' });

describe('sign-in page', () => {
  it('has no username or password fields', () => {
    renderSignIn();
    expect(screen.queryByLabelText(/username/i)).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  it("passes api-v2's challenge to the browser and sends back the passkey's answer", async () => {
    const fetch = stubApi(json(200, { data: { id: 1, username: 'admin' } }));
    renderSignIn('/admin/users');

    fireEvent.click(signInButton());

    await waitFor(() => expect(screen.getByText('users page')).toBeTruthy());
    expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: OPTIONS });
    const request = (fetch.mock.calls[1] as unknown as [Request])[0];
    expect(new URL(request.url).pathname).toBe('/api/v2/auth/passkey/sign-in');
    expect(await request.json()).toEqual({ credential: CREDENTIAL });
  });

  it("shows api-v2's message when the passkey isn't accepted", async () => {
    stubApi(json(401, { error: { code: 'passkey_not_accepted', message: "That passkey wasn't accepted." } }));
    renderSignIn();

    fireEvent.click(signInButton());

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', "That passkey wasn't accepted.");
  });

  it('explains a closed passkey prompt calmly, without calling sign-in', async () => {
    const fetch = stubApi(json(200, {}));
    startAuthentication.mockRejectedValue(Object.assign(new Error('closed'), { name: 'NotAllowedError' }));
    renderSignIn();

    fireEvent.click(signInButton());

    expect((await screen.findByRole('alert')).textContent).toMatch(/closed or timed out/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
