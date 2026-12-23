import { logger } from './logger.js';

/**
 * Helpers for request-scoped logging (R-9.11).
 *
 * `pinoLogger` stores a child logger and the request id on the Hono context;
 * middleware and route handlers log through `requestLogger(c)` so every line
 * carries the same `requestId`. When the middleware did not run (unit tests,
 * scripts that call a handler directly) this falls back to the root logger.
 * Kept in its own module so tests that mock `./logger` still get real helpers.
 */

interface RequestContextReader {
  get?: (key: string) => unknown;
}

function readContext(c: unknown, key: string): unknown {
  return (c as RequestContextReader | null | undefined)?.get?.(key);
}

export function requestLogger(c: unknown): typeof logger {
  return (readContext(c, 'requestLogger') as typeof logger | undefined) ?? logger;
}

export function requestIdOf(c: unknown): string | undefined {
  const id = readContext(c, 'requestId');
  return typeof id === 'string' ? id : undefined;
}

export function requestLogContext(c: unknown): {
  method: string | undefined;
  path: string | undefined;
  userId: string | null;
  actor: string | null;
} {
  const req = c as { req?: { method?: string; path?: string } } | null | undefined;
  return {
    method: req?.req?.method,
    path: req?.req?.path,
    userId: (readContext(c, 'userId') as string | undefined) ?? null,
    actor: (readContext(c, 'actor') as string | undefined) ?? null,
  };
}
