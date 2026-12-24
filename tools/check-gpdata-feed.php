<?php

declare(strict_types=1);

/**
 * CI check (Issue #25): GPDATA_FEED_URL is set and serves a usable GP feed.
 *
 * The feed address has no default in the code; it lives only in the
 * GPDATA_FEED_URL repository variable, which CD writes to the server's
 * .env. This check runs the sync's own fetch-and-validate code
 * (gpdata_fetch_feed: https only, HTTP 200, a JSON list, at least
 * GPDATA_MIN_FEED_RECORDS records, each with AMSAT_NAME and a valid
 * NORAD_CAT_ID), so CI accepts exactly what a production run would.
 *
 * A failed fetch is retried every 10 seconds for about a minute: gpdata's
 * container regenerates its files when it restarts, so the feed is a 404
 * for a few seconds during each gpdata deploy (seen 2026-12-23). An outage
 * that outlasts the retries still fails. The sync itself doesn't retry.
 *
 * Usage: GPDATA_FEED_URL=https://... php tools/check-gpdata-feed.php
 */

require_once __DIR__ . '/../api/v1/lib/gpdata_sync.php';

const FEED_ATTEMPTS = 7;
const FEED_RETRY_SECONDS = 10;

$url = gpdata_feed_url();

if ($url === '') {
    fwrite(STDERR, "::error title=check-gpdata-feed::GPDATA_FEED_URL is empty. Set the repository variable "
        . "(Settings > Secrets and variables > Actions > Variables).\n");
    exit(1);
}

if (stripos($url, 'https://') !== 0) {
    fwrite(STDERR, "::error title=check-gpdata-feed::GPDATA_FEED_URL must be an https:// URL (got: {$url}).\n");
    exit(1);
}

for ($attempt = 1; ; $attempt++) {
    try {
        $records = gpdata_fetch_feed($url);
        break;
    } catch (GpdataFeedException $e) {
        if ($attempt >= FEED_ATTEMPTS) {
            fwrite(STDERR, "::error title=check-gpdata-feed::{$e->getMessage()} ({$url}), after {$attempt} attempts\n");
            exit(1);
        }
        printf("Attempt %d of %d failed: %s. Retrying in %d s.\n", $attempt, FEED_ATTEMPTS, $e->getMessage(), FEED_RETRY_SECONDS);
        sleep(FEED_RETRY_SECONDS);
    }
}

$withId = count(array_filter($records, static fn (array $r): bool => $r['norad_cat_id'] !== null));

printf("OK: %s serves %d records (%d with NORAD_CAT_ID).\n", $url, count($records), $withId);
