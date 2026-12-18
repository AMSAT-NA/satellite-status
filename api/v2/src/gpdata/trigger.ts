import type { GpdataSyncConfig } from '../config.js';

/** v1's frontend allowed 90 s; a run fetches the feed (30 s timeout) and writes. */
const SYNC_TIMEOUT_MS = 90_000;

export type TriggerResult =
  | { kind: 'ran'; runId: number }
  | { kind: 'busy'; message: string }
  | { kind: 'failed'; message: string; runId: number | null };

function messageOf(body: unknown): string | null {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const error = (body as { error?: { message?: unknown } }).error;
    if (typeof error?.message === 'string') {
      return error.message;
    }
  }
  return null;
}

function runIdOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * Runs one gpdata-sync now through v1's POST /gpdata-sync.php, the same
 * endpoint v1's "Sync now" button used. v1 records the run in
 * gpdata_sync_run and answers with its id; one run at a time (409 if
 * another holds the lock).
 */
export async function triggerGpdataSync(config: GpdataSyncConfig): Promise<TriggerResult> {
  let response: Response;
  try {
    response = await fetch(`${config.apiV1Url}/gpdata-sync.php`, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.token}` },
      signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
    return {
      kind: 'failed',
      message: timedOut ? 'The sync did not answer within 90 seconds.' : 'The v1 API could not be reached.',
      runId: null,
    };
  }

  const body: unknown = await response.json().catch(() => null);

  if (response.status === 200) {
    const runId = runIdOf((body as { data?: { run_id?: unknown } } | null)?.data?.run_id);
    if (runId !== null) {
      return { kind: 'ran', runId };
    }
    return { kind: 'failed', message: 'The v1 API answered without a run id.', runId: null };
  }
  if (response.status === 409) {
    return { kind: 'busy', message: messageOf(body) ?? 'Another gpdata-sync run is in progress.' };
  }
  const runId = runIdOf((body as { error?: { details?: { run_id?: unknown } } } | null)?.error?.details?.run_id);
  return { kind: 'failed', message: `v1 answered HTTP ${response.status}: ${messageOf(body) ?? 'no details'}`, runId };
}
