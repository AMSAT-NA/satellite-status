import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';

import { ErrorResponse, sendError } from '../../auth/request.js';
import type { GpdataSyncConfig } from '../../config.js';
import { findRun, GpdataSyncRun, recentRuns } from '../../gpdata/runs.js';
import { triggerGpdataSync } from '../../gpdata/trigger.js';

export interface AdminGpdataSyncRoutesOptions {
  gpdataSync: GpdataSyncConfig | null;
}

/** How many runs the page lists: about the last week and a half of daily runs. */
export const RECENT_RUNS = 10;

const StatusResponse = Type.Object(
  {
    data: Type.Object(
      {
        runs: Type.Array(GpdataSyncRun, { description: `The last ${RECENT_RUNS} runs, newest first.` }),
        sync_now_available: Type.Boolean({
          description: 'false when this server has no API_V1_INTERNAL_URL or GPDATA_SYNC_TOKEN, so POST answers 503.',
        }),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);
const RunResponse = Type.Object({ data: GpdataSyncRun }, { additionalProperties: false });

/**
 * /api/v2/admin/gpdata-sync (#75): the recent gpdata-sync runs, and "Sync
 * now", which replaces v1's dashboard button. NORAD IDs come only from the
 * AMSAT GP feed (#25); the sync itself stays in v1, which also runs it
 * daily (docs/agents/gpdata-sync.md).
 */
export const adminGpdataSyncRoutes: FastifyPluginAsyncTypebox<AdminGpdataSyncRoutesOptions> = async (app, options) => {
  app.get(
    '/gpdata-sync',
    {
      schema: {
        summary: 'Recent gpdata-sync runs',
        tags: ['Admin: gpdata-sync'],
        response: { 200: StatusResponse, 401: ErrorResponse, 403: ErrorResponse },
      },
    },
    async () => ({
      data: { runs: await recentRuns(app.db, RECENT_RUNS), sync_now_available: options.gpdataSync !== null },
    }),
  );

  app.post(
    '/gpdata-sync',
    {
      schema: {
        summary: 'Run a gpdata-sync now',
        description:
          'Runs a sync and waits for it (up to 90 seconds). The daily run does the same; use this to pick up new ' +
          'NORAD IDs sooner, e.g. during a launch. 200 means a run was recorded: its status says whether it synced ' +
          '(ok) or stopped (aborted, error) and why.',
        tags: ['Admin: gpdata-sync'],
        response: {
          200: RunResponse,
          401: ErrorResponse,
          403: ErrorResponse,
          409: ErrorResponse,
          502: ErrorResponse,
          503: ErrorResponse,
        },
      },
    },
    async (request, reply) => {
      if (options.gpdataSync === null) {
        return sendError(reply, 503, 'sync_not_configured', 'Sync now is not set up on this server.');
      }

      const result = await triggerGpdataSync(options.gpdataSync);
      if (result.kind === 'busy') {
        return sendError(reply, 409, 'sync_in_progress', result.message);
      }

      const runId = result.runId;
      const run = runId === null ? null : await findRun(app.db, runId);
      request.log.info({ by: request.sessionUser?.id, run_id: runId, status: run?.status ?? null }, 'gpdata-sync run');

      if (result.kind === 'ran' && run !== null) {
        return { data: run };
      }
      if (result.kind === 'failed') {
        request.log.error({ reason: result.message }, 'gpdata-sync failed');
      }
      return sendError(
        reply,
        502,
        'sync_failed',
        result.kind === 'failed' ? result.message : 'The sync ran, but its run record was not found.',
      );
    },
  );
};
