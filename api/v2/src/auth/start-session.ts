import type { FastifyReply } from 'fastify';
import { sql } from 'kysely';

import type { Database } from '../db/index.js';
import { createSession, purgeExpiredSessions, SESSION_ABSOLUTE_HOURS, SESSION_COOKIE, type SignInMethod } from './sessions.js';

/** The session cookie's options (docs/agents/admin-auth.md, "Sessions"). */
export function sessionCookieOptions(siteUrl: string) {
  return { path: '/', httpOnly: true, secure: siteUrl.startsWith('https://'), sameSite: 'strict' as const };
}

/**
 * Signs a user in, whichever way they proved who they are: starts a
 * session, sets its cookie, and records the sign-in time.
 */
export async function startSession(
  db: Database,
  reply: FastifyReply,
  siteUrl: string,
  userId: number,
  method: SignInMethod,
): Promise<void> {
  await purgeExpiredSessions(db);
  const token = await createSession(db, userId, method);
  await db.updateTable('users').set({ last_login_at: sql<Date>`NOW()` }).where('id', '=', userId).execute();
  void reply.setCookie(SESSION_COOKIE, token, { ...sessionCookieOptions(siteUrl), maxAge: SESSION_ABSOLUTE_HOURS * 3600 });
}
