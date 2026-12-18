import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import Fastify, { type FastifyError, type FastifyServerOptions } from 'fastify';

import type { GpdataSyncConfig } from './config.js';
import type { Database } from './db/index.js';
import { sendError } from './auth/request.js';
import type { WildApricotClient } from './auth/wildapricot.js';
import { adminRoutes } from './routes/admin/index.js';
import { authRoutes } from './routes/auth.js';
import { healthRoutes } from './routes/health.js';
import { versionsRoutes } from './routes/versions.js';
import { wildApricotRoutes } from './routes/wildapricot.js';
import { API_VERSION } from './version.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Database;
  }
}

/** Every api-v2 route lives under this prefix (v1 is under /api/v1). */
export const API_PREFIX = '/api/v2';

export interface AppOptions {
  db: Database;
  /** Public base URL, scheme + host, no trailing slash (SITE_URL). */
  siteUrl: string;
  /** Member sign-in (docs/agents/wildapricot-auth.md); tests pass a fake. */
  wildApricot: WildApricotClient;
  /** Where "Sync now" runs gpdata-sync (v1); null or left out: not set up. */
  gpdataSync?: GpdataSyncConfig | null;
  logger?: FastifyServerOptions['logger'];
}

/**
 * Builds the app without listening, so tests can call it with
 * app.inject() and server.ts can start it.
 */
export async function buildApp(options: AppOptions) {
  const app = Fastify({
    logger: options.logger ?? false,
    // The container is only reachable through Traefik, which sets
    // X-Forwarded-For, so request.ip is the real client (rate limits).
    trustProxy: true,
    // Reject unknown body fields instead of silently dropping them, so a
    // typo such as "isAdmin" is an error, not an ignored change.
    ajv: { customOptions: { removeAdditional: false } },
  }).withTypeProvider<TypeBoxTypeProvider>();

  app.decorate('db', options.db);
  app.decorateRequest('sessionUser', null);
  app.addHook('onClose', async (instance) => {
    await instance.db.destroy();
  });

  // Validation failures use the same error body as everything else. Set
  // before any route plugin, which inherits the handler when registered.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.validation !== undefined) {
      return sendError(reply, 400, 'invalid_request', error.message);
    }
    if (error.statusCode !== undefined && error.statusCode < 500) {
      return reply.code(error.statusCode).send(error);
    }
    request.log.error({ err: error }, 'unhandled error');
    return sendError(reply, 500, 'internal_error', 'Something went wrong on our side.');
  });

  // OpenAPI is generated from the same route schemas that validate
  // requests and responses, so the docs can't drift from the code.
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'AMSAT Satellite Status API v2',
        version: API_VERSION,
        description: 'Version 2 of the AMSAT satellite status API. In development: v1 (/api/v1) is the stable API.',
      },
      tags: [
        { name: 'Status', description: 'Service health' },
        { name: 'Auth', description: 'Sign-in (passkeys, or WildApricot for members) and sessions (cookie amsat_session)' },
        { name: 'Admin: dashboard', description: "The admin's front page: counts and the last gpdata-sync run. Admins only." },
        { name: 'Admin: users', description: 'Who can sign in, and who is an admin. Admins only.' },
        { name: 'Admin: gpdata-sync', description: 'NORAD IDs from the AMSAT GP feed: recent runs and Sync now. Admins only.' },
      ],
    },
  });
  await app.register(swaggerUi, { routePrefix: `${API_PREFIX}/docs` });

  await app.register(healthRoutes, { prefix: API_PREFIX });
  await app.register(cookie);
  // Only routes that ask for a limit (sign-in) get one.
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) => ({
      statusCode: context.statusCode,
      error: { code: 'rate_limited', message: `Too many attempts. Try again in ${context.after}.` },
    }),
  });
  await app.register(authRoutes, { prefix: `${API_PREFIX}/auth`, siteUrl: options.siteUrl });
  await app.register(wildApricotRoutes, {
    prefix: `${API_PREFIX}/auth/wildapricot`,
    siteUrl: options.siteUrl,
    wildApricot: options.wildApricot,
  });
  await app.register(adminRoutes, {
    prefix: `${API_PREFIX}/admin`,
    siteUrl: options.siteUrl,
    gpdataSync: options.gpdataSync ?? null,
  });
  // /api (versions index) and /api/v2/ (v2's root); see routes/versions.ts.
  await app.register(versionsRoutes, { siteUrl: options.siteUrl });

  app.setNotFoundHandler((request, reply) => {
    void reply.code(404).send({
      error: { code: 'not_found', message: `No route for ${request.method} ${request.url}.` },
    });
  });

  return app;
}
