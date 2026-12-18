import type { Selectable } from 'kysely';
import { Type, type Static } from 'typebox';

import type { Database } from '../db/index.js';
import type { GpdataSyncRun as RunRow } from '../db/types.js';

/**
 * One gpdata-sync run (Issue #25), as the admin API shows it. The sync
 * itself is v1's (api/v1/lib/gpdata_sync.php); runs are read from
 * gpdata_sync_run, the same table v1's dashboard read.
 */
export const GpdataSyncRun = Type.Object(
  {
    id: Type.Integer(),
    trigger: Type.Union([Type.Literal('scheduled'), Type.Literal('manual')], {
      description: 'scheduled: the daily run. manual: someone pressed Sync now.',
    }),
    status: Type.Union([Type.Literal('running'), Type.Literal('ok'), Type.Literal('aborted'), Type.Literal('error')], {
      description:
        'ok: synced. aborted: the feed could not be used, nothing written (reason says why). ' +
        'error: a database error, nothing written. running: still going, or it died without finishing.',
    }),
    started_at: Type.String({ format: 'date-time' }),
    finished_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
    feed_records: Type.Union([Type.Integer(), Type.Null()]),
    matched: Type.Union([Type.Integer(), Type.Null()], { description: 'Catalog spacecraft matched to the feed with an ID.' }),
    changed: Type.Array(
      Type.Object({
        spacecraft: Type.String(),
        from: Type.Union([Type.Integer(), Type.Null()]),
        to: Type.Integer(),
      }),
      { description: 'NORAD IDs this run set or corrected.' },
    ),
    not_in_feed: Type.Array(Type.String(), {
      description: 'Catalog spacecraft with no match in the feed; their IDs were kept. Add them to the feed upstream.',
    }),
    in_feed_without_id: Type.Array(Type.String(), { description: 'In the feed, but without a NORAD ID yet.' }),
    ambiguous: Type.Array(Type.Object({ spacecraft: Type.String(), feed: Type.Array(Type.String()) }), {
      description: 'Names that matched several feed entries with different IDs; skipped, never guessed.',
    }),
    reason: Type.Union([Type.String(), Type.Null()], { description: 'Why an aborted or error run stopped.' }),
  },
  { additionalProperties: false },
);
export type GpdataSyncRun = Static<typeof GpdataSyncRun>;

const RUN_COLUMNS = [
  'id',
  'trigger_source',
  'status',
  'started_at',
  'finished_at',
  'feed_records',
  'matched',
  'detail',
] as const;

type Row = Pick<Selectable<RunRow>, (typeof RUN_COLUMNS)[number]>;

interface Detail {
  changed?: GpdataSyncRun['changed'];
  not_in_feed?: string[];
  in_feed_without_id?: string[];
  ambiguous?: GpdataSyncRun['ambiguous'];
  reason?: string;
}

function parseDetail(json: string | null): Detail {
  if (json === null || json === '') {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Detail) : {};
  } catch {
    return {};
  }
}

function toRun(row: Row): GpdataSyncRun {
  const detail = parseDetail(row.detail);
  return {
    id: row.id,
    trigger: row.trigger_source,
    status: row.status,
    started_at: row.started_at.toISOString(),
    finished_at: row.finished_at?.toISOString() ?? null,
    feed_records: row.feed_records,
    matched: row.matched,
    changed: detail.changed ?? [],
    not_in_feed: detail.not_in_feed ?? [],
    in_feed_without_id: detail.in_feed_without_id ?? [],
    ambiguous: detail.ambiguous ?? [],
    reason: detail.reason ?? null,
  };
}

/** The most recent runs, newest first. */
export async function recentRuns(db: Database, limit: number): Promise<GpdataSyncRun[]> {
  const rows = await db.selectFrom('gpdata_sync_run').select(RUN_COLUMNS).orderBy('id', 'desc').limit(limit).execute();
  return rows.map(toRun);
}

export async function findRun(db: Database, id: number): Promise<GpdataSyncRun | null> {
  const row = await db.selectFrom('gpdata_sync_run').select(RUN_COLUMNS).where('id', '=', id).executeTakeFirst();
  return row === undefined ? null : toRun(row);
}
