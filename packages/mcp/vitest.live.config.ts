import { defineConfig } from 'vitest/config';

/**
 * Config for the live catalogue run only (task R-C1).
 *
 * `test:live` must never be green without touching a real API: the suite skips
 * itself when `RATIONO_LIVE_API_URL` is absent, which is right for `npm test`
 * but would turn a mis-wired live run into 15 silent skips. `globalSetup` runs
 * before collection and fails the run instead.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/__tests__/catalog-live.test.ts', 'src/__tests__/external-agent-live.test.ts'],
    globalSetup: ['./src/__tests__/live-env.global-setup.ts'],
  },
});
