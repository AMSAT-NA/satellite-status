import { createHash, randomBytes } from 'node:crypto';

import { sql } from 'kysely';

import type { Database } from '../db/index.js';

/**
 * Database-backed sign-in sessions (docs/agents/admin-auth.md). The browser
 * holds a random token; auth_session stores only its SHA-256, so a copy of
 * the database can't be replayed as a session. Times are compared in SQL,
 * against the database clock, so the API and database can't disagree.
 */

export const SESSION_COOKIE = 'amsat_session';

/** A session ends this long after sign-in, however active it is. */
export const SESSION_ABSOLUTE_HOURS = 12;

/** ...or this long after it was last used. */
export const SESSION_IDLE_MINUTES = 120;

/** last_seen_at is only rewritten when it's at least this old. */
const TOUCH_AFTER_SECONDS = 60;

/** How a session was started. Admin endpoints need a passkey session. */
export type SignInMethod = 'passkey' | 'wildapricot';

export interface SessionUser {
  id: number;
  username: string;
  is_admin: boolean;
  method: SignInMethod;
}

function tokenHash(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Starts a session for a user and returns the token for the cookie. */
export async function createSession(db: Database, userId: number, method: SignInMethod): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db
    .insertInto('auth_session')
    .values({
      token_hash: tokenHash(token),
      user_id: userId,
      method,
      expires_at: sql<Date>`NOW() + INTERVAL ${sql.lit(SESSION_ABSOLUTE_HOURS)} HOUR`,
    })
    .execute();
  return token;
}

/**
 * The signed-in user for a token, or null when the token is unknown,
 * expired or idle too long, or the user is disabled. Refreshes the
 * session's last use.
 */
export async function findSessionUser(db: Database, token: string): Promise<SessionUser | null> {
  const hash = tokenHash(token);
  const row = await db
    .selectFrom('auth_session as s')
    .innerJoin('users as u', 'u.id', 's.user_id')
    .select([
      'u.id',
      'u.username',
      'u.is_admin',
      's.method',
      sql<number>`TIMESTAMPDIFF(SECOND, s.last_seen_at, NOW())`.as('idle_seconds'),
    ])
    .where('s.token_hash', '=', hash)
    .where(sql<boolean>`s.expires_at > NOW()`)
    .where(sql<boolean>`s.last_seen_at > NOW() - INTERVAL ${sql.lit(SESSION_IDLE_MINUTES)} MINUTE`)
    .where('u.disabled_at', 'is', null)
    .executeTakeFirst();

  if (row === undefined) {
    return null;
  }
  if (Number(row.idle_seconds) >= TOUCH_AFTER_SECONDS) {
    await db
      .updateTable('auth_session')
      .set({ last_seen_at: sql<Date>`NOW()` })
      .where('token_hash', '=', hash)
      .execute();
  }
  return { id: row.id, username: row.username, is_admin: row.is_admin === 1, method: row.method };
}

/** Ends one session (sign-out). */
export async function deleteSession(db: Database, token: string): Promise<void> {
  await db.deleteFrom('auth_session').where('token_hash', '=', tokenHash(token)).execute();
}

/**
 * Ends every session of a user, except optionally the one making the
 * request: used when a passkey is removed (a lost device).
 */
export async function deleteUserSessions(db: Database, userId: number, keepToken?: string): Promise<void> {
  let query = db.deleteFrom('auth_session').where('user_id', '=', userId);
  if (keepToken !== undefined) {
    query = query.where('token_hash', '!=', tokenHash(keepToken));
  }
  await query.execute();
}

/** Removes expired sessions. Called on sign-in, so the table stays small. */
export async function purgeExpiredSessions(db: Database): Promise<void> {
  await db
    .deleteFrom('auth_session')
    .where((eb) =>
      eb.or([
        eb(sql`expires_at`, '<=', sql`NOW()`),
        eb(sql`last_seen_at`, '<=', sql`NOW() - INTERVAL ${sql.lit(SESSION_IDLE_MINUTES)} MINUTE`),
      ]),
    )
    .execute();
}
