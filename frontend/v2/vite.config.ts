import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';

/**
 * Local development: `npm run dev` serves the app on :5173 and forwards
 * /api to api-v2 (by default the docker compose one on :8082). In
 * production Traefik puts both on one origin, so there is no proxy.
 *
 * The browser sees one origin, http://localhost:5173, as it sees
 * https://status.amsat.org in production. api-v2's SITE_URL must be that
 * origin: passkeys are bound to it, and state-changing requests must carry
 * it as their Origin (docs/agents/admin-auth.md). So start api-v2 with
 * SITE_URL=http://localhost:5173 (see README.md).
 */
const apiTarget = process.env['API_PROXY_TARGET'] ?? 'http://localhost:8082';

export default defineConfig({
  plugins: [reactRouter()],
  // The ~/ imports (tsconfig.json paths).
  resolve: { tsconfigPaths: true },
  server: {
    proxy: {
      '/api': { target: apiTarget },
    },
  },
});
