/**
 * Shared test setup for `@rationo/web`.
 *
 * Node-environment unit tests import this too, so everything here must be safe
 * without a DOM. Only jsdom tests get the matchers and the auto-cleanup.
 */
import { afterEach } from 'vitest';

if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  afterEach(() => {
    cleanup();
  });
}
