import { describe, expect, it } from 'vitest';

import { safeNext } from '~/api/auth';
import { errorMessage } from '~/api/client';
import { guessDeviceName, passkeyErrorMessage } from '~/api/passkeys';
import { optional } from '~/routes/admin/user-new';

describe('safeNext (where sign-in returns to)', () => {
  it.each([
    ['/admin/users', '/admin/users'],
    ['/admin/users/3?x=1', '/admin/users/3?x=1'],
    ['/admin/dashboard', '/admin/dashboard'],
    ['/admin/gpdata-sync', '/admin/gpdata-sync'],
    ['/admin', '/admin/dashboard'],
    [null, '/admin/dashboard'],
    ['https://evil.example/admin/users', '/admin/dashboard'],
    ['//evil.example/admin/users', '/admin/dashboard'],
    ['/admin/usersx', '/admin/dashboard'],
    ['/admin/manage_satellites.php', '/admin/dashboard'],
    // v1's pages of the same name stay v1's.
    ['/admin/dashboard.php', '/admin/dashboard'],
    ['/admin/gpdata_sync.php', '/admin/dashboard'],
    ['/', '/admin/dashboard'],
  ])('%s -> %s', (next, expected) => {
    expect(safeNext(next)).toBe(expected);
  });
});

describe('errorMessage', () => {
  it("uses api-v2's message", () => {
    expect(errorMessage({ error: { code: 'username_taken', message: 'Taken.' } })).toBe('Taken.');
  });

  it('falls back for anything else', () => {
    expect(errorMessage(undefined)).toBe('Something went wrong. Try again.');
    expect(errorMessage('oops', 'Fallback.')).toBe('Fallback.');
  });
});

describe('optional (blank form fields are null)', () => {
  it.each([
    ['  K1ABC ', 'K1ABC'],
    ['   ', null],
    ['', null],
    [null, null],
  ])('%j -> %j', (value, expected) => {
    expect(optional(value)).toBe(expected);
  });
});

describe('guessDeviceName (default passkey name)', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'Mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Windows PC'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9)', 'Android phone'],
    ['curl/8', 'Passkey'],
  ])('%s -> %s', (userAgent, expected) => {
    expect(guessDeviceName(userAgent)).toBe(expected);
  });
});

describe('passkeyErrorMessage', () => {
  const named = (name: string) => Object.assign(new Error('x'), { name });
  it('treats a closed prompt as a retry, not a failure', () => {
    expect(passkeyErrorMessage(named('NotAllowedError'))).toMatch(/closed or timed out/);
  });
  it('explains a device that already has a passkey', () => {
    expect(passkeyErrorMessage(named('InvalidStateError'))).toMatch(/already has a passkey/);
  });
  it('falls back to a generic message', () => {
    expect(passkeyErrorMessage(new Error('boom'))).toBe('The passkey didn’t work. Try again.');
  });
});
