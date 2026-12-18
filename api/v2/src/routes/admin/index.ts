import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';

import { loadSessionUser, requireAdmin, requireSameOrigin } from '../../auth/request.js';
import type { GpdataSyncConfig } from '../../config.js';
import { adminDashboardRoutes } from './dashboard.js';
import { adminGpdataSyncRoutes } from './gpdata-sync.js';
import { adminUserRoutes } from './users.js';

export interface AdminRoutesOptions {
  siteUrl: string;
  gpdataSync: GpdataSyncConfig | null;
}

/**
 * /api/v2/admin: everything here needs a signed-in, enabled admin, and
 * state-changing requests must come from our own origin
 * (docs/agents/admin-auth.md).
 */
export const adminRoutes: FastifyPluginAsyncTypebox<AdminRoutesOptions> = async (app, options) => {
  app.addHook('onRequest', requireSameOrigin(options.siteUrl));
  app.addHook('onRequest', loadSessionUser);
  app.addHook('onRequest', requireAdmin);

  await app.register(adminDashboardRoutes);
  await app.register(adminUserRoutes, { siteUrl: options.siteUrl });
  await app.register(adminGpdataSyncRoutes, { gpdataSync: options.gpdataSync });
};
