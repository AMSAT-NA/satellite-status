import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { sql, type UpdateObject } from 'kysely';
import { Type } from 'typebox';

import { hashPassword, MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH, passwordProblem } from '../../auth/passwords.js';
import { ErrorResponse, sendError, sessionToken } from '../../auth/request.js';
import { deleteUserSessions } from '../../auth/sessions.js';
import { normalizeCallsign, toUser, User, USER_COLUMNS } from '../../auth/users.js';
import type { DB } from '../../db/types.js';

const UserResponse = Type.Object({ data: User }, { additionalProperties: false });
const UserListResponse = Type.Object({ data: Type.Array(User) }, { additionalProperties: false });
const IdParams = Type.Object({ id: Type.Integer({ minimum: 1 }) });

// Length is checked by passwordProblem(), which explains the rule in plain
// words, so the schema only requires a non-empty string.
const Password = Type.String({
  minLength: 1,
  description: `At least ${MIN_PASSWORD_LENGTH} characters, at most ${MAX_PASSWORD_BYTES} bytes.`,
});
const Email = Type.String({ format: 'email', maxLength: 255 });
const DisplayName = Type.Union([Type.String({ minLength: 1, maxLength: 255 }), Type.Null()]);
const Callsign = Type.Union([Type.String({ minLength: 1, maxLength: 20 }), Type.Null()]);

const CreateUserBody = Type.Object(
  {
    username: Type.String({ minLength: 1, maxLength: 255, pattern: '^[A-Za-z0-9._@-]+$' }),
    email: Email,
    password: Password,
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

const PasswordBody = Type.Object({ password: Password }, { additionalProperties: false });

/** MariaDB's error for a duplicate key (ER_DUP_ENTRY). */
function isDuplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { errno?: number }).errno === 1062;
}

/**
 * /api/v2/admin/users: the Users page (#75). Admins list, add and edit
 * users, reset passwords, grant or remove admin, and disable or re-enable
 * sign-in. Users are never deleted. Guards: admin-only (admin/index.ts);
 * nobody can demote or disable themselves, and the last enabled admin
 * can't be demoted or disabled (docs/agents/admin-auth.md).
 */
export const adminUserRoutes: FastifyPluginAsyncTypebox = async (app) => {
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
        summary: 'Add a local user',
        description: 'Adds a user who signs in with a username and password. Not an admin unless is_admin is true.',
        tags: ['Admin: users'],
        body: CreateUserBody,
        response: { 201: UserResponse, 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 409: ErrorResponse },
      },
    },
    async (request, reply) => {
      const body = request.body;
      const problem = passwordProblem(body.password);
      if (problem !== null) {
        return sendError(reply, 400, 'invalid_password', problem);
      }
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
            password: await hashPassword(body.password),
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
          await trx.deleteFrom('user_session').where('user_id', '=', id).execute();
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

  app.put(
    '/users/:id/password',
    {
      schema: {
        summary: "Set a user's password",
        description:
          "Sets a new password and ends the user's other sessions. An admin's own current session stays signed in.",
        tags: ['Admin: users'],
        params: IdParams,
        body: PasswordBody,
        response: { 204: Type.Null(), 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const problem = passwordProblem(request.body.password);
      if (problem !== null) {
        return sendError(reply, 400, 'invalid_password', problem);
      }
      const result = await app.db
        .updateTable('users')
        .set({ password: await hashPassword(request.body.password) })
        .where('id', '=', id)
        .executeTakeFirst();
      if (result.numUpdatedRows === 0n) {
        return sendError(reply, 404, 'not_found', `No user with id ${id}.`);
      }

      const me = request.sessionUser!;
      await deleteUserSessions(app.db, id, id === me.id ? sessionToken(request) : undefined);
      request.log.info({ by: me.id, user_id: id }, 'password set');
      return reply.code(204).send(null);
    },
  );
};
