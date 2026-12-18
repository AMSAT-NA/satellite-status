import type { FastifyReply, FastifyRequest, onRequestHookHandler } from 'fastify';
import { Type } from 'typebox';

import { findSessionUser, SESSION_COOKIE, type SessionUser } from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user, set by loadSessionUser; null when signed out. */
    sessionUser: SessionUser | null;
  }
}

/** The error body every api-v2 error uses. */
export const ErrorResponse = Type.Object(
  {
    error: Type.Object({
      code: Type.String({ description: 'Stable, machine-readable code, e.g. not_signed_in.' }),
      message: Type.String({ description: 'Human-readable explanation.' }),
    }),
  },
  { additionalProperties: false },
);

export function sendError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

export function sessionToken(request: FastifyRequest): string | undefined {
  const token = request.cookies[SESSION_COOKIE];
  return token === undefined || token === '' ? undefined : token;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF, second layer (the first is the SameSite=Strict cookie): a
 * state-changing request must say it comes from our own origin. Browsers
 * always send Origin on these requests, so a missing one means it isn't a
 * page of ours.
 */
export function requireSameOrigin(siteUrl: string): onRequestHookHandler {
  return async (request, reply) => {
    if (!UNSAFE_METHODS.has(request.method)) {
      return;
    }
    if (request.headers.origin !== siteUrl) {
      return sendError(reply, 403, 'bad_origin', 'This request must come from the status site itself.');
    }
  };
}

/**
 * Sets request.sessionUser from the session cookie. An onRequest hook, so
 * authorization is decided before the body is even validated: a signed-out
 * caller learns nothing about what the endpoint accepts.
 */
export const loadSessionUser: onRequestHookHandler = async function (request) {
  const token = sessionToken(request);
  request.sessionUser = token === undefined ? null : await findSessionUser(this.db, token);
};

/**
 * 401 unless signed in, 403 unless an admin who signed in with a passkey.
 * A WildApricot sign-in never opens the admin, even for an admin, so admin
 * access doesn't depend on WildApricot (docs/agents/wildapricot-auth.md).
 * Runs after loadSessionUser.
 */
export const requireAdmin: onRequestHookHandler = async (request, reply) => {
  if (request.sessionUser === null) {
    return sendError(reply, 401, 'not_signed_in', 'Sign in first.');
  }
  if (!request.sessionUser.is_admin) {
    return sendError(reply, 403, 'not_admin', 'Only admins can do this.');
  }
  if (request.sessionUser.method !== 'passkey') {
    return sendError(reply, 403, 'passkey_required', 'The admin pages need a passkey sign-in.');
  }
};
