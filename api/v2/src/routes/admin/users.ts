import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { sql, type UpdateObject } from 'kysely';
import { Type } from 'typebox';

import { createEnrollment, enrollmentUrl, ENROLLMENT_HOURS } from '../../auth/passkeys.js';
import { ErrorResponse, sendError, sessionToken } from '../../auth/request.js';
import { deleteUserSessions } from '../../auth/sessions.js';
import { NO_PASSWORD, normalizeCallsign, toUser, User, USER_COLUMNS } from '../../auth/users.js';
import { isDuplicateKey } from '../../db/index.js';
import type { DB } from '../../db/types.js';

export interface AdminUserRoutesOptions {
  siteUrl: string;
}

const UserResponse = Type.Object({ data: User }, { additionalProperties: false });
const UserListResponse = Type.Object({ data: Type.Array(User) }, { additionalProperties: false });
const IdParams = Type.Object({ id: Type.Integer({ minimum: 1 }) });
const PasskeyParams = Type.Object({ id: Type.Integer({ minimum: 1 }), passkeyId: Type.Integer({ minimum: 1 }) });
const Email = Type.String({ format: 'email', maxLength: 255 });
const DisplayName = Type.Union([Type.String({ minLength: 1, maxLength: 255 }), Type.Null()]);
const Callsign = Type.Union([Type.String({ minLength: 1, maxLength: 20 }), Type.Null()]);

const CreateUserBody = Type.Object(
  {
    username: Type.String({ minLength: 1, maxLength: 255, pattern: '^[A-Za-z0-9._@-]+$' }),
    email: Email,
    display_name: Type.Optional(DisplayName),
    callsign: Type.Optional(Callsign),
    is_admin: Type.Optional(Type.Boolean({ default: false })),
  },
  { additionalProperties: false },
);

const UpdateUserBody = Type.Object(
  {
    email: Type.Optional(Email),
    display_name: Type.Optional(DisplayName),
    callsign: Type.Optional(Callsign),
    is_admin: Type.Optional(Type.Boolean()),
    disabled: Type.Optional(Type.Boolean({ description: 'true disables sign-in; false re-enables it.' })),
  },
  { additionalProperties: false, minProperties: 1 },
);

const Passkey = Type.Object(
  {
    id: Type.Integer(),
    name: Type.String(),
    created_at: Type.String({ format: 'date-time' }),
    last_used_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
    backed_up: Type.Boolean({ description: 'Synced to a cloud account (e.g. iCloud Keychain, Google Password Manager).' }),
  },
  { additionalProperties: false },
);
const PasskeyListResponse = Type.Object({ data: Type.Array(Passkey) }, { additionalProperties: false });
const EnrollmentResponse = Type.Object(
  {
    data: Type.Object({
      url: Type.String({ description: 'The one-time link to send the user. Shown once; only a hash is kept.' }),
      expires_at: Type.String({ format: 'date-time' }),
    }),
  },
  { additionalProperties: false },
);

/**
 * /api/v2/admin/users: the Users page (#75). Admins list, add and edit
 * users, grant or remove admin, disable or re-enable sign-in, make
 * passkey enrollment links and remove passkeys. Users are never deleted.
 * Guards: admin-only (admin/index.ts); nobody can demote or disable
 * themselves or remove their own last passkey, and the last enabled admin
 * can't be demoted or disabled (docs/agents/admin-auth.md).
 */
export const adminUserRoutes: FastifyPluginAsyncTypebox<AdminUserRoutesOptions> = async (app, options) => {
  app.get(
    '/users',
    {
      schema: {
        summary: 'List users',
        tags: ['Admin: users'],
        response: { 200: UserListResponse, 401: ErrorResponse, 403: ErrorResponse },
      },
    },
    async () => {
      const rows = await app.db.selectFrom('users').select(USER_COLUMNS).orderBy('username').execute();
      return { data: rows.map(toUser) };
    },
  );

  app.post(
    '/users',
    {
      schema: {
        summary: 'Add a user',
        description:
          'Adds a user, not an admin unless is_admin is true. They sign in with a passkey, which they register ' +
          'through an enrollment link (POST /admin/users/{id}/enrollment).',
        tags: ['Admin: users'],
        body: CreateUserBody,
        response: { 201: UserResponse, 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 409: ErrorResponse },
      },
    },
    async (request, reply) => {
      const body = request.body;
      let callsign: string | null = null;
      if (body.callsign !== undefined && body.callsign !== null) {
        callsign = normalizeCallsign(body.callsign);
        if (callsign === null) {
          return sendError(reply, 400, 'invalid_callsign', `"${body.callsign}" isn't a valid callsign.`);
        }
      }

      let id: number;
      try {
        const result = await app.db
          .insertInto('users')
          .values({
            username: body.username,
            email: body.email,
            password: NO_PASSWORD,
            display_name: body.display_name ?? null,
            callsign,
            is_admin: body.is_admin === true ? 1 : 0,
          })
          .executeTakeFirstOrThrow();
        id = Number(result.insertId);
      } catch (error) {
        if (isDuplicateKey(error)) {
          return sendError(reply, 409, 'username_taken', `There is already a user named "${body.username}".`);
        }
        throw error;
      }

      request.log.info({ by: request.sessionUser?.id, user_id: id, is_admin: body.is_admin === true }, 'user added');
      const row = await app.db.selectFrom('users').select(USER_COLUMNS).where('id', '=', id).executeTakeFirstOrThrow();
      return reply.code(201).send({ data: toUser(row) });
    },
  );

  app.patch(
    '/users/:id',
    {
      schema: {
        summary: 'Edit a user',
        description:
          'Changes details, admin rights or whether the user can sign in. Removing admin or disabling ends the ' +
          "user's sessions. Nobody can demote or disable themselves, and the last enabled admin stays an admin.",
        tags: ['Admin: users'],
        params: IdParams,
        body: UpdateUserBody,
        response: {
          200: UserResponse,
          400: ErrorResponse,
          401: ErrorResponse,
          403: ErrorResponse,
          404: ErrorResponse,
          409: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const body = request.body;
      const me = request.sessionUser!;

      if (id === me.id && (body.is_admin === false || body.disabled === true)) {
        return sendError(reply, 409, 'cannot_lock_out_self', "You can't remove your own admin rights or disable yourself.");
      }

      const changes: UpdateObject<DB, 'users'> = {};
      if (body.email !== undefined) changes.email = body.email;
      if (body.display_name !== undefined) changes.display_name = body.display_name;
      if (body.callsign !== undefined) {
        if (body.callsign === null) {
          changes.callsign = null;
        } else {
          const callsign = normalizeCallsign(body.callsign);
          if (callsign === null) {
            return sendError(reply, 400, 'invalid_callsign', `"${body.callsign}" isn't a valid callsign.`);
          }
          changes.callsign = callsign;
        }
      }
      if (body.is_admin !== undefined) changes.is_admin = body.is_admin ? 1 : 0;
      if (body.disabled !== undefined) changes.disabled_at = body.disabled ? sql<Date>`COALESCE(disabled_at, NOW())` : null;

      const outcome = await app.db.transaction().execute(async (trx) => {
        // Lock the enabled admins, so two requests can't each remove one of
        // the last two.
        const admins = await trx
          .selectFrom('users')
          .select(['id'])
          .where('is_admin', '=', 1)
          .where('disabled_at', 'is', null)
          .forUpdate()
          .execute();
        const target = await trx
          .selectFrom('users')
          .select(['id', 'is_admin', 'disabled_at'])
          .where('id', '=', id)
          .forUpdate()
          .executeTakeFirst();
        if (target === undefined) {
          return 'not_found' as const;
        }

        const isEnabledAdmin = target.is_admin === 1 && target.disabled_at === null;
        const losesAdmin = isEnabledAdmin && (body.is_admin === false || body.disabled === true);
        if (losesAdmin && admins.filter((a) => a.id !== id).length === 0) {
          return 'last_admin' as const;
        }

        await trx.updateTable('users').set(changes).where('id', '=', id).execute();
        if (body.is_admin === false || body.disabled === true) {
          await trx.deleteFrom('auth_session').where('user_id', '=', id).execute();
        }
        return 'ok' as const;
      });

      if (outcome === 'not_found') {
        return sendError(reply, 404, 'not_found', `No user with id ${id}.`);
      }
      if (outcome === 'last_admin') {
        return sendError(reply, 409, 'last_admin', 'This is the last enabled admin; make someone else an admin first.');
      }

      request.log.info({ by: me.id, user_id: id, changes: Object.keys(body) }, 'user updated');
      const row = await app.db.selectFrom('users').select(USER_COLUMNS).where('id', '=', id).executeTakeFirstOrThrow();
      return { data: toUser(row) };
    },
  );

  app.post(
    '/users/:id/enrollment',
    {
      schema: {
        summary: 'Make a passkey enrollment link',
        description:
          `Makes a one-time link, valid for ${ENROLLMENT_HOURS} hours, with which the user registers a passkey: ` +
          'their first one, or one for another device. Replaces any unused link for the user. Send it to them ' +
          'privately; whoever opens it can add a passkey to this account.',
        tags: ['Admin: users'],
        params: IdParams,
        response: { 201: EnrollmentResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const user = await app.db.selectFrom('users').select(['id', 'disabled_at']).where('id', '=', id).executeTakeFirst();
      if (user === undefined) {
        return sendError(reply, 404, 'not_found', `No user with id ${id}.`);
      }
      if (user.disabled_at !== null) {
        return sendError(reply, 409, 'user_disabled', 'This user is disabled; enable them first.');
      }
      const me = request.sessionUser!;
      const { token, expiresAt } = await createEnrollment(app.db, id, me.id);
      request.log.info({ by: me.id, user_id: id }, 'enrollment link made');
      return reply.code(201).send({ data: { url: enrollmentUrl(options.siteUrl, token), expires_at: expiresAt.toISOString() } });
    },
  );

  app.get(
    '/users/:id/passkeys',
    {
      schema: {
        summary: "List a user's passkeys",
        tags: ['Admin: users'],
        params: IdParams,
        response: { 200: PasskeyListResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const user = await app.db.selectFrom('users').select('id').where('id', '=', id).executeTakeFirst();
      if (user === undefined) {
        return sendError(reply, 404, 'not_found', `No user with id ${id}.`);
      }
      const rows = await app.db
        .selectFrom('auth_passkey')
        .select(['id', 'name', 'created_at', 'last_used_at', 'backed_up'])
        .where('user_id', '=', id)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return {
        data: rows.map((p) => ({
          id: p.id,
          name: p.name,
          created_at: p.created_at.toISOString(),
          last_used_at: p.last_used_at?.toISOString() ?? null,
          backed_up: p.backed_up === 1,
        })),
      };
    },
  );

  app.delete(
    '/users/:id/passkeys/:passkeyId',
    {
      schema: {
        summary: 'Remove a passkey',
        description:
          "Removes a passkey (a lost or replaced device) and ends the user's sessions; an admin's own current " +
          "session stays signed in. Nobody can remove their own last passkey.",
        tags: ['Admin: users'],
        params: PasskeyParams,
        response: { 204: Type.Null(), 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse },
      },
    },
    async (request, reply) => {
      const { id, passkeyId } = request.params;
      const me = request.sessionUser!;
      const outcome = await app.db.transaction().execute(async (trx) => {
        const passkeys = await trx.selectFrom('auth_passkey').select('id').where('user_id', '=', id).forUpdate().execute();
        if (!passkeys.some((p) => p.id === passkeyId)) {
          return 'not_found' as const;
        }
        if (id === me.id && passkeys.length === 1) {
          return 'last_passkey' as const;
        }
        await trx.deleteFrom('auth_passkey').where('id', '=', passkeyId).execute();
        return 'ok' as const;
      });
      if (outcome === 'not_found') {
        return sendError(reply, 404, 'not_found', `User ${id} has no passkey ${passkeyId}.`);
      }
      if (outcome === 'last_passkey') {
        return sendError(reply, 409, 'last_passkey', "You can't remove your only passkey. Add another one first.");
      }
      await deleteUserSessions(app.db, id, id === me.id ? sessionToken(request) : undefined);
      request.log.info({ by: me.id, user_id: id, passkey_id: passkeyId }, 'passkey removed');
      return reply.code(204).send(null);
    },
  );
};
