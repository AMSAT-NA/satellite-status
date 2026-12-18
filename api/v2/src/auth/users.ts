import type { Selectable } from 'kysely';
import { Type, type Static } from 'typebox';

import type { Users } from '../db/types.js';

/**
 * What users.password holds for users api-v2 adds. api-v2 has no passwords
 * (passkeys only); the column stays, NOT NULL, while frontend-v1's admin
 * login reads it. "!" is never a valid hash, so v1's password_verify always
 * says no.
 */
export const NO_PASSWORD = '!';

/**
 * A user as the API shows it. Never includes the password hash.
 */
export const User = Type.Object(
  {
    id: Type.Integer(),
    username: Type.String(),
    email: Type.Union([Type.String(), Type.Null()], { description: 'Null for members who signed in with WildApricot: their email isn\'t stored.' }),
    display_name: Type.Union([Type.String(), Type.Null()]),
    callsign: Type.Union([Type.String(), Type.Null()]),
    amsat_member_number: Type.Union([Type.String(), Type.Null()], { description: 'From WildApricot, for members.' }),
    is_admin: Type.Boolean(),
    created_at: Type.String({ format: 'date-time' }),
    last_login_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
    disabled_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  },
  { additionalProperties: false },
);
export type User = Static<typeof User>;

/** The columns toUser reads. */
export const USER_COLUMNS = [
  'id',
  'username',
  'email',
  'display_name',
  'callsign',
  'amsat_member_number',
  'is_admin',
  'created_at',
  'last_login_at',
  'disabled_at',
] as const;

type UserRow = Pick<Selectable<Users>, (typeof USER_COLUMNS)[number]>;

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    display_name: row.display_name,
    callsign: row.callsign,
    amsat_member_number: row.amsat_member_number,
    is_admin: row.is_admin === 1,
    created_at: row.created_at.toISOString(),
    last_login_at: row.last_login_at?.toISOString() ?? null,
    disabled_at: row.disabled_at?.toISOString() ?? null,
  };
}

/**
 * Callsigns as the users table stores them: trimmed, upper case, letters
 * and digits with an optional /suffix, at least one of each. A lighter
 * check than v1's report validation, which also knows national prefixes.
 */
export function normalizeCallsign(value: string): string | null {
  const callsign = value.trim().toUpperCase();
  if (!/^[A-Z0-9]+(\/[A-Z0-9]+)?$/.test(callsign) || callsign.length < 3 || callsign.length > 15) {
    return null;
  }
  if (!/[A-Z]/.test(callsign) || !/[0-9]/.test(callsign)) {
    return null;
  }
  return callsign;
}
