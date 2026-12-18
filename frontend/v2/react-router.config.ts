import type { Config } from '@react-router/dev/config';

export default {
  // Server rendering stays on for the public pages that will need it (link
  // previews, first paint with data). Admin routes load their data only in
  // the browser (clientLoader), so the server renders just their fallback.
  // See docs/agents/frontend-v2-stack.md.
  ssr: true,
  // Every route is in the first page's manifest, so the browser never asks
  // the server for /__manifest: in production only the v2 admin's own paths
  // reach this server (frontend-v2-stack.md, "Sharing /admin with v1").
  routeDiscovery: { mode: 'initial' },
} satisfies Config;
