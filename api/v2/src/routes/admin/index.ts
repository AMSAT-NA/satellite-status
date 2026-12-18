import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';

import { loadSessionUser, requireAdmin, requireSameOrigin } from '../../auth/request.js';
import { adminUserRoutes } from './users.js';

export interface AdminRoutesOptions {
  siteUrl: string;
}

/**
 * /api/v2/admin: everything here needs a signed-in, enabled admin, and
 * state-changing requests must come from our own origin
 * (docs/agents/admin-auth.md). Registered only when ADMIN_ENABLED is on.
 */
export const adminRoutes: FastifyPluginAsyncTypebox<AdminRoutesOptions> = async (app, options) => {
  app.addHook('onRequest', requireSameOrigin(options.siteUrl));
  app.addHook('onRequest', loadSessionUser);
  app.addHook('onRequest', requireAdmin);

  await app.register(adminUserRoutes);
};
