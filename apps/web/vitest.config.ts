import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
  },
  // Next compiles JSX with the automatic runtime; without this the DOM tests
  // throw "React is not defined" when they render a page.
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    globals: true,
    // Server-side units keep running in node; pages/components that need a DOM
    // opt in with `// @vitest-environment jsdom` at the top of the file.
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Only jsdom tests pay for the matchers and the auto-cleanup; the setup file
    // is a no-op without a document, so node tests can share it.
    setupFiles: ['./vitest.setup.ts'],
  },
});
