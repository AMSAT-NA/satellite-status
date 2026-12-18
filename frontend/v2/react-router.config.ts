import type { Config } from '@react-router/dev/config';

export default {
  // Server rendering stays on for the public pages that will need it (link
  // previews, first paint with data). Admin routes load their data only in
  // the browser (clientLoader), so the server renders just their fallback.
  // See docs/agents/frontend-v2-stack.md.
  ssr: true,
} satisfies Config;
