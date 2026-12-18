import { defineConfig } from 'vitest/config';

// Component tests run in jsdom without the React Router Vite plugin, which
// is only for building the app.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
  },
});
