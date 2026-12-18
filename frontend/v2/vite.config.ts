import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';

/**
 * Local development: `npm run dev` serves the app on :5173 and forwards
 * /api to api-v2 (by default the docker compose one on :8082). In
 * production Traefik puts both on one origin, so there is no proxy.
 *
 * api-v2 accepts state-changing requests only with an Origin header equal
 * to its SITE_URL (docs/agents/admin-auth.md), so the proxy presents the
 * API's own origin, as Traefik's single origin does in production.
 */
const apiTarget = process.env['API_PROXY_TARGET'] ?? 'http://localhost:8082';

export default defineConfig({
  plugins: [reactRouter()],
  // The ~/ imports (tsconfig.json paths).
  resolve: { tsconfigPaths: true },
  server: {
    proxy: {
      '/api': {
        target: apiTarget,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            if (proxyReq.getHeader('origin') !== undefined) {
              proxyReq.setHeader('origin', new URL(apiTarget).origin);
            }
          });
        },
      },
    },
  },
});
