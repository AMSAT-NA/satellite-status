import { randomBytes, timingSafeEqual } from 'node:crypto';

import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply } from 'fastify';
import { Type } from 'typebox';

import { startSession } from '../auth/start-session.js';
import { NO_PASSWORD, normalizeCallsign } from '../auth/users.js';
import { canSignIn, type WildApricotClient, type WildApricotMember } from '../auth/wildapricot.js';
import type { Database } from '../db/index.js';

export interface WildApricotRoutesOptions {
  siteUrl: string;
  wildApricot: WildApricotClient;
}

/** Holds the state value between leaving for WildApricot and coming back. */
export const STATE_COOKIE = 'amsat_wa_state';
const STATE_MAX_AGE_SECONDS = 600;

/** Where members land after signing in, or failing to. */
export const ACCOUNT_PAGE = '/account';

/** Why sign-in didn't work, as ?sign_in= on the account page. */
export type SignInFailure = 'failed' | 'unavailable' | 'not_member' | 'disabled';

/** Sign-in starts allowed per client address per minute. */
export const WILDAPRICOT_LIMIT_PER_MINUTE = 10;

const CallbackQuery = Type.Object(
  {
    code: Type.Optional(Type.String({ maxLength: 2048 })),
    state: Type.Optional(Type.String({ maxLength: 128 })),
    error: Type.Optional(Type.String({ maxLength: 256 })),
  },
  // WildApricot may add parameters of its own.
  { additionalProperties: true },
);

function sameState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Creates or refreshes a member's users row from their WildApricot record,
 * matched by contact ID only (decision 3). Name, callsign and member number
 * are re-read at every sign-in; email is never stored (decision 4). Returns
 * the user's id, or null if an admin has disabled them.
 */
export async function upsertMember(db: Database, member: WildApricotMember): Promise<number | null> {
  const displayName = [member.firstName, member.lastName].filter((part) => part !== null).join(' ') || null;
  const profile = {
    display_name: displayName,
    callsign: member.callsign === null ? null : normalizeCallsign(member.callsign),
    amsat_member_number: member.memberNumber === null ? null : member.memberNumber.slice(0, 20),
  };
  const existing = await db
    .selectFrom('users')
    .select(['id', 'disabled_at'])
    .where('wildapricot_contact_id', '=', member.contactId)
    .executeTakeFirst();
  if (existing !== undefined) {
    if (existing.disabled_at !== null) {
      return null;
    }
    await db.updateTable('users').set(profile).where('id', '=', existing.id).execute();
    return existing.id;
  }
  const result = await db
    .insertInto('users')
    .values({
      username: `wa-${member.contactId}`,
      password: NO_PASSWORD,
      email: null,
      wildapricot_contact_id: member.contactId,
      ...profile,
    })
    .executeTakeFirstOrThrow();
  return Number(result.insertId);
}

/**
 * /api/v2/auth/wildapricot: member sign-in through AMSAT's WildApricot site
 * (docs/agents/wildapricot-auth.md). Both routes are browser navigations,
 * not API calls: they answer with redirects.
 */
export const wildApricotRoutes: FastifyPluginAsyncTypebox<WildApricotRoutesOptions> = async (app, options) => {
  const redirectUri = `${options.siteUrl}/api/v2/auth/wildapricot/callback`;
  const secure = options.siteUrl.startsWith('https://');
  // Lax, not Strict: the browser comes back from launch.amsat.org, a
  // cross-site navigation, and a Strict cookie wouldn't be sent with it.
  const stateCookieOptions = { path: '/api/v2/auth/wildapricot', httpOnly: true, secure, sameSite: 'lax' as const };

  function toAccount(reply: FastifyReply, failure?: SignInFailure) {
    void reply.clearCookie(STATE_COOKIE, stateCookieOptions);
    return reply.redirect(failure === undefined ? ACCOUNT_PAGE : `${ACCOUNT_PAGE}?sign_in=${failure}`, 302);
  }

  app.get(
    '/start',
    {
      config: { rateLimit: { max: WILDAPRICOT_LIMIT_PER_MINUTE, timeWindow: '1 minute' } },
      schema: {
        summary: 'Sign in with WildApricot',
        description:
          "A link for the browser, not an API call: redirects to AMSAT's WildApricot sign-in page, which " +
          'sends the member back to /callback.',
        tags: ['Auth'],
        response: { 302: Type.Null() },
      },
    },
    async (_request, reply) => {
      const state = randomBytes(32).toString('base64url');
      void reply.setCookie(STATE_COOKIE, state, { ...stateCookieOptions, maxAge: STATE_MAX_AGE_SECONDS });
      return reply.redirect(options.wildApricot.authorizeUrl(state, redirectUri), 302);
    },
  );

  app.get(
    '/callback',
    {
      config: { rateLimit: { max: WILDAPRICOT_LIMIT_PER_MINUTE, timeWindow: '1 minute' } },
      schema: {
        summary: 'Return from WildApricot',
        description:
          'Where WildApricot sends the member back. Checks the state, reads their contact record, and starts a ' +
          `session (amsat_session cookie). Always redirects to ${ACCOUNT_PAGE}, with ?sign_in=<reason> if it didn't work.`,
        tags: ['Auth'],
        querystring: CallbackQuery,
        response: { 302: Type.Null() },
      },
    },
    async (request, reply) => {
      const { code, state, error } = request.query;
      const expected = request.cookies[STATE_COOKIE];
      if (error !== undefined || code === undefined || state === undefined || expected === undefined || !sameState(state, expected)) {
        request.log.warn({ ip: request.ip, wa_error: error, has_state_cookie: expected !== undefined }, 'wildapricot sign-in failed');
        return toAccount(reply, 'failed');
      }

      let member: WildApricotMember;
      try {
        member = await options.wildApricot.fetchMember(code, redirectUri);
      } catch (err) {
        request.log.error({ err }, 'wildapricot sign-in: could not read the member');
        return toAccount(reply, 'unavailable');
      }

      // Names only, never values: which properties and fields WildApricot sent.
      request.log.info({ wa_contact_id: member.contactId, wa_keys: member.seen?.keys, wa_fields: member.seen?.fields }, 'wildapricot contact read');
      if (!canSignIn(member)) {
        request.log.info({ wa_contact_id: member.contactId, status: member.status }, 'wildapricot sign-in refused: not a current member');
        return toAccount(reply, 'not_member');
      }
      const userId = await upsertMember(app.db, member);
      if (userId === null) {
        request.log.warn({ wa_contact_id: member.contactId }, 'wildapricot sign-in refused: user disabled');
        return toAccount(reply, 'disabled');
      }

      await startSession(app.db, reply, options.siteUrl, userId, 'wildapricot');
      request.log.info({ user_id: userId, wa_contact_id: member.contactId }, 'signed in with wildapricot');
      return toAccount(reply);
    },
  );
};
