import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { sql } from 'kysely';
import { Type } from 'typebox';

import { DUMMY_HASH, verifyPassword } from '../auth/passwords.js';
import { ErrorResponse, loadSessionUser, requireSameOrigin, sendError, sessionToken } from '../auth/request.js';
import {
  createSession,
  deleteSession,
  purgeExpiredSessions,
  SESSION_ABSOLUTE_HOURS,
  SESSION_COOKIE,
} from '../auth/sessions.js';
import { toUser, User, USER_COLUMNS } from '../auth/users.js';

export interface AuthRoutesOptions {
  siteUrl: string;
}

const UserResponse = Type.Object({ data: User }, { additionalProperties: false });

const SignInBody = Type.Object(
  {
    username: Type.String({ minLength: 1, maxLength: 255 }),
    password: Type.String({ minLength: 1, maxLength: 1024 }),
  },
  { additionalProperties: false },
);

/** Sign-in attempts allowed per client address per minute. */
export const SIGN_IN_LIMIT_PER_MINUTE = 10;

/**
 * /api/v2/auth: sign-in, sign-out and the signed-in user
 * (docs/agents/admin-auth.md). Registered only when ADMIN_ENABLED is on.
 */
export const authRoutes: FastifyPluginAsyncTypebox<AuthRoutesOptions> = async (app, options) => {
  const secure = options.siteUrl.startsWith('https://');
  const cookieOptions = { path: '/', httpOnly: true, secure, sameSite: 'strict' as const };

  app.addHook('onRequest', requireSameOrigin(options.siteUrl));

  app.post(
    '/sign-in',
    {
      config: { rateLimit: { max: SIGN_IN_LIMIT_PER_MINUTE, timeWindow: '1 minute' } },
      schema: {
        summary: 'Sign in',
        description:
          'Checks a username and password and starts a session, returned as the amsat_session cookie. ' +
          `Rate-limited to ${SIGN_IN_LIMIT_PER_MINUTE} attempts a minute per client.`,
        tags: ['Auth'],
        body: SignInBody,
        response: { 200: UserResponse, 401: ErrorResponse, 403: ErrorResponse, 429: ErrorResponse },
      },
    },
    async (request, reply) => {
      const { username, password } = request.body;
      const row = await app.db
        .selectFrom('users')
        .select([...USER_COLUMNS, 'password'])
        .where('username', '=', username)
        .executeTakeFirst();

      // Always run bcrypt, so the time taken doesn't reveal whether the
      // username exists.
      const valid = await verifyPassword(password, row?.password ?? DUMMY_HASH);
      if (row === undefined || !valid || row.disabled_at !== null) {
        request.log.warn({ username, ip: request.ip }, 'sign-in failed');
        return sendError(reply, 401, 'invalid_credentials', 'Username or password is incorrect.');
      }

      await purgeExpiredSessions(app.db);
      const token = await createSession(app.db, row.id);
      await app.db.updateTable('users').set({ last_login_at: sql<Date>`NOW()` }).where('id', '=', row.id).execute();
      request.log.info({ username, user_id: row.id }, 'signed in');

      void reply.setCookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_ABSOLUTE_HOURS * 3600 });
      const user = await app.db.selectFrom('users').select(USER_COLUMNS).where('id', '=', row.id).executeTakeFirstOrThrow();
      return { data: toUser(user) };
    },
  );

  app.post(
    '/sign-out',
    {
      schema: {
        summary: 'Sign out',
        description: 'Ends the current session, if any, and clears its cookie.',
        tags: ['Auth'],
        response: { 204: Type.Null(), 403: ErrorResponse },
      },
    },
    async (request, reply) => {
      const token = sessionToken(request);
      if (token !== undefined) {
        await deleteSession(app.db, token);
      }
      void reply.clearCookie(SESSION_COOKIE, cookieOptions);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/me',
    {
      onRequest: loadSessionUser,
      schema: {
        summary: 'The signed-in user',
        description: 'The user the session cookie belongs to; 401 when signed out or the session has ended.',
        tags: ['Auth'],
        response: { 200: UserResponse, 401: ErrorResponse },
      },
    },
    async (request, reply) => {
      if (request.sessionUser === null) {
        return sendError(reply, 401, 'not_signed_in', 'Not signed in.');
      }
      const user = await app.db
        .selectFrom('users')
        .select(USER_COLUMNS)
        .where('id', '=', request.sessionUser.id)
        .executeTakeFirstOrThrow();
      return { data: toUser(user) };
    },
  );
};
