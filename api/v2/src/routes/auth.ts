import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply } from 'fastify';
import { Type } from 'typebox';

import {
  completeEnrollment,
  enrollmentOptions,
  findEnrollment,
  relyingParty,
  signInOptions,
  verifySignIn,
} from '../auth/passkeys.js';
import { ErrorResponse, loadSessionUser, requireSameOrigin, sendError, sessionToken } from '../auth/request.js';
import { deleteSession, SESSION_COOKIE } from '../auth/sessions.js';
import { sessionCookieOptions, startSession as beginSession } from '../auth/start-session.js';
import { toUser, User, USER_COLUMNS } from '../auth/users.js';

export interface AuthRoutesOptions {
  siteUrl: string;
}

const UserResponse = Type.Object({ data: User }, { additionalProperties: false });
const MeResponse = Type.Object(
  {
    data: User,
    session: Type.Object(
      {
        method: Type.Union([Type.Literal('passkey'), Type.Literal('wildapricot')], {
          description: 'How this session was started. The admin needs a passkey session.',
        }),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

/**
 * WebAuthn options and answers are defined by the WebAuthn spec and passed
 * between the browser and @simplewebauthn as they are; the library checks
 * them. Here they only have to be JSON objects.
 */
const WebAuthnJson = Type.Object({}, { additionalProperties: true, description: 'WebAuthn JSON, passed through as is.' });
// An answer from navigator.credentials: the fields every one has.
const CredentialJson = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 1400 }),
    rawId: Type.String({ minLength: 1, maxLength: 1400 }),
    type: Type.Literal('public-key'),
    response: WebAuthnJson,
  },
  { additionalProperties: true, description: 'The browser\'s answer (PublicKeyCredential, as JSON), passed through as is.' },
);
const OptionsResponse = Type.Object({ data: Type.Object({ options: WebAuthnJson }) }, { additionalProperties: false });

const Token = Type.String({ minLength: 43, maxLength: 43, pattern: '^[A-Za-z0-9_-]+$', description: 'The token after # in the link.' });

const EnrollmentOptionsBody = Type.Object({ token: Token }, { additionalProperties: false });
const EnrollmentOptionsResponse = Type.Object(
  {
    data: Type.Object({
      user: Type.Object({ username: Type.String(), display_name: Type.Union([Type.String(), Type.Null()]) }),
      options: WebAuthnJson,
    }),
  },
  { additionalProperties: false },
);
const EnrollmentCompleteBody = Type.Object(
  {
    token: Token,
    name: Type.String({ minLength: 1, maxLength: 100, description: 'What to call this passkey, e.g. "MacBook".' }),
    credential: CredentialJson,
  },
  { additionalProperties: false },
);
const SignInBody = Type.Object({ credential: CredentialJson }, { additionalProperties: false });

/** Passkey and enrollment requests allowed per client address per minute. */
export const SIGN_IN_LIMIT_PER_MINUTE = 10;

const INVALID_LINK = 'This link has expired or has already been used. Ask an admin for a new one.';

/**
 * /api/v2/auth: passkey sign-in, enrollment links, sign-out and the
 * signed-in user (docs/agents/admin-auth.md). There are no passwords.
 * WildApricot member sign-in is in routes/wildapricot.ts.
 */
export const authRoutes: FastifyPluginAsyncTypebox<AuthRoutesOptions> = async (app, options) => {
  const rp = relyingParty(options.siteUrl);
  const cookieOptions = sessionCookieOptions(options.siteUrl);
  const rateLimit = { rateLimit: { max: SIGN_IN_LIMIT_PER_MINUTE, timeWindow: '1 minute' } };

  app.addHook('onRequest', requireSameOrigin(options.siteUrl));

  /** Starts a session for a user, sets the cookie, and returns the user. */
  async function startSession(reply: FastifyReply, userId: number) {
    await beginSession(app.db, reply, options.siteUrl, userId, 'passkey');
    const user = await app.db.selectFrom('users').select(USER_COLUMNS).where('id', '=', userId).executeTakeFirstOrThrow();
    return { data: toUser(user) };
  }

  app.post(
    '/passkey/options',
    {
      config: rateLimit,
      schema: {
        summary: 'Start a passkey sign-in',
        description:
          'Returns WebAuthn options (PublicKeyCredentialRequestOptionsJSON) for navigator.credentials.get. ' +
          'Their challenge works once, within a few minutes.',
        tags: ['Auth'],
        response: { 200: OptionsResponse, 403: ErrorResponse, 429: ErrorResponse },
      },
    },
    async () => ({ data: { options: await signInOptions(app.db, rp) } }),
  );

  app.post(
    '/passkey/sign-in',
    {
      config: rateLimit,
      schema: {
        summary: 'Sign in with a passkey',
        description:
          "Checks the browser's answer to the options from /passkey/options and starts a session, returned as " +
          `the amsat_session cookie. Rate-limited to ${SIGN_IN_LIMIT_PER_MINUTE} requests a minute per client.`,
        tags: ['Auth'],
        body: SignInBody,
        response: { 200: UserResponse, 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 429: ErrorResponse },
      },
    },
    async (request, reply) => {
      const userId = await verifySignIn(app.db, rp, request.body.credential as unknown as AuthenticationResponseJSON);
      const user =
        userId === null
          ? undefined
          : await app.db.selectFrom('users').select(['id', 'username', 'disabled_at']).where('id', '=', userId).executeTakeFirst();
      if (user === undefined || user.disabled_at !== null) {
        request.log.warn({ user_id: userId, ip: request.ip }, 'passkey sign-in failed');
        return sendError(reply, 401, 'passkey_not_accepted', "That passkey wasn't accepted. Ask an admin for a sign-in link if you need a new one.");
      }
      request.log.info({ username: user.username, user_id: user.id }, 'signed in');
      return startSession(reply, user.id);
    },
  );

  app.post(
    '/enrollment/options',
    {
      config: rateLimit,
      schema: {
        summary: 'Open an enrollment link',
        description:
          'For the token in a one-time link an admin made: who it is for, and WebAuthn options ' +
          '(PublicKeyCredentialCreationOptionsJSON) for navigator.credentials.create.',
        tags: ['Auth'],
        body: EnrollmentOptionsBody,
        response: { 200: EnrollmentOptionsResponse, 400: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 429: ErrorResponse },
      },
    },
    async (request, reply) => {
      const enrollment = await findEnrollment(app.db, request.body.token);
      if (enrollment === null) {
        return sendError(reply, 404, 'invalid_link', INVALID_LINK);
      }
      return {
        data: {
          user: { username: enrollment.username, display_name: enrollment.display_name },
          options: await enrollmentOptions(app.db, rp, enrollment),
        },
      };
    },
  );

  app.post(
    '/enrollment/complete',
    {
      config: rateLimit,
      schema: {
        summary: 'Register a passkey from an enrollment link',
        description:
          "Checks the browser's new passkey, registers it, uses up the link, and signs the user in " +
          '(amsat_session cookie).',
        tags: ['Auth'],
        body: EnrollmentCompleteBody,
        response: {
          200: UserResponse,
          400: ErrorResponse,
          403: ErrorResponse,
          404: ErrorResponse,
          422: ErrorResponse,
          429: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { token, name, credential } = request.body;
      const enrollment = await findEnrollment(app.db, token);
      if (enrollment === null) {
        return sendError(reply, 404, 'invalid_link', INVALID_LINK);
      }
      const ok = await completeEnrollment(
        app.db,
        rp,
        token,
        enrollment,
        name.trim() === '' ? 'Passkey' : name.trim(),
        credential as unknown as RegistrationResponseJSON,
      );
      if (!ok) {
        request.log.warn({ user_id: enrollment.user_id, ip: request.ip }, 'passkey enrollment failed');
        return sendError(reply, 422, 'passkey_not_accepted', "The passkey couldn't be registered. Open the link again and retry.");
      }
      request.log.info({ username: enrollment.username, user_id: enrollment.user_id }, 'passkey registered');
      return startSession(reply, enrollment.user_id);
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
        description:
          'The user the session cookie belongs to, and how they signed in; 401 when signed out or the session has ended.',
        tags: ['Auth'],
        response: { 200: MeResponse, 401: ErrorResponse },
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
      return { data: toUser(user), session: { method: request.sessionUser.method } };
    },
  );
};
