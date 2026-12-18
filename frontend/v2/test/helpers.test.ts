import { describe, expect, it } from 'vitest';

import { safeNext } from '~/api/auth';
import { errorMessage } from '~/api/client';
import { optional } from '~/routes/admin/user-new';

describe('safeNext (where sign-in returns to)', () => {
  it.each([
    ['/admin/users', '/admin/users'],
    ['/admin/users/3?x=1', '/admin/users/3?x=1'],
    ['/admin', '/admin'],
    [null, '/admin'],
    ['https://evil.example/admin', '/admin'],
    ['//evil.example/admin', '/admin'],
    ['/administrator', '/admin'],
    ['/', '/admin'],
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
