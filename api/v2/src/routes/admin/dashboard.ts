import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { sql } from 'kysely';
import { Type } from 'typebox';

import { ErrorResponse } from '../../auth/request.js';
import { GpdataSyncRun, recentRuns } from '../../gpdata/runs.js';

const Count = Type.Integer({ minimum: 0 });

const DashboardResponse = Type.Object(
  {
    data: Type.Object(
      {
        catalog: Type.Object(
          {
            entries: Type.Integer({ minimum: 0, description: 'Catalog rows (one per spacecraft and mode, until the #26 split).' }),
            without_norad_id: Type.Integer({ minimum: 0, description: 'Catalog rows gpdata-sync has no NORAD ID for yet.' }),
          },
          { additionalProperties: false },
        ),
        reports: Type.Object(
          {
            last_24_hours: Count,
            last_7_days: Count,
            reporters_last_7_days: Type.Integer({ minimum: 0, description: 'Distinct callsigns.' }),
          },
          { additionalProperties: false, description: 'By observation time.' },
        ),
        users: Type.Object(
          {
            enabled: Count,
            admins: Type.Integer({ minimum: 0, description: 'Enabled admins.' }),
          },
          { additionalProperties: false },
        ),
        last_gpdata_sync: Type.Union([GpdataSyncRun, Type.Null()]),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

/**
 * /api/v2/admin/dashboard (#75): the counts and last gpdata-sync run the
 * admin's front page shows. The catalog counts become spacecraft, modes and
 * categories with the #26 split.
 */
export const adminDashboardRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/dashboard',
    {
      schema: {
        summary: 'Admin dashboard',
        tags: ['Admin: dashboard'],
        response: { 200: DashboardResponse, 401: ErrorResponse, 403: ErrorResponse },
      },
    },
    async () => {
      const db = app.db;
      const [catalog, reports, users, runs] = await Promise.all([
        db
          .selectFrom('satellite_name')
          .select((eb) => [
            eb.fn.countAll<number>().as('entries'),
            eb.fn.count<number>(eb.case().when('norad_cat_id', 'is', null).then(1).end()).as('without_norad_id'),
          ])
          .executeTakeFirstOrThrow(),
        db
          .selectFrom('satellite')
          .where('observation_time', '>=', sql<Date>`UTC_TIMESTAMP() - INTERVAL 7 DAY`)
          .select((eb) => [
            eb.fn.countAll<number>().as('last_7_days'),
            eb.fn
              .count<number>(eb.case().when('observation_time', '>=', sql<Date>`UTC_TIMESTAMP() - INTERVAL 1 DAY`).then(1).end())
              .as('last_24_hours'),
            eb.fn.count<number>('callsign').distinct().as('reporters_last_7_days'),
          ])
          .executeTakeFirstOrThrow(),
        db
          .selectFrom('users')
          .where('disabled_at', 'is', null)
          .select((eb) => [
            eb.fn.countAll<number>().as('enabled'),
            eb.fn.count<number>(eb.case().when('is_admin', '=', 1).then(1).end()).as('admins'),
          ])
          .executeTakeFirstOrThrow(),
        recentRuns(db, 1),
      ]);

      return {
        data: {
          catalog: { entries: Number(catalog.entries), without_norad_id: Number(catalog.without_norad_id) },
          reports: {
            last_24_hours: Number(reports.last_24_hours),
            last_7_days: Number(reports.last_7_days),
            reporters_last_7_days: Number(reports.reporters_last_7_days),
          },
          users: { enabled: Number(users.enabled), admins: Number(users.admins) },
          last_gpdata_sync: runs[0] ?? null,
        },
      };
    },
  );
};
