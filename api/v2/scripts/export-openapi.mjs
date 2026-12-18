// Writes api-v2's OpenAPI document to openapi.json, which frontend-v2
// generates its API types from (docs/agents/frontend-v2-stack.md). Run with
// `npm run openapi` after changing a route's schema, and commit the result;
// test/openapi.test.ts fails while the committed file is stale.
import { writeFile } from 'node:fs/promises';

import { buildApp } from '../dist/app.js';
import { wildApricotClient } from '../dist/auth/wildapricot.js';
import { createDatabase } from '../dist/db/index.js';

// The database is never queried: the pool connects lazily, on first use.
const db = createDatabase({ host: '127.0.0.1', port: 1, user: 'x', password: 'x', database: 'x' });
// Nor is WildApricot: these values only satisfy the types.
const wildApricot = wildApricotClient({ siteUrl: 'https://launch.amsat.org', accountId: 1, clientId: 'x', clientSecret: 'x' });
const app = await buildApp({ db, siteUrl: 'https://status.amsat.org', wildApricot });
await app.ready();
await writeFile(new URL('../openapi.json', import.meta.url), `${JSON.stringify(app.swagger(), null, 2)}\n`);
await app.close();
