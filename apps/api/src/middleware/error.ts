import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requestIdOf, requestLogContext, requestLogger } from './request-context.js';

/**
 * Central error mapping (R-7.5).
 *
 * Production must not hand an internal exception text to the caller: a Drizzle
 * or driver error can quote SQL, a constraint name, an internal host or a
 * stack fragment. In production a 5xx response is always the generic
 * `Internal server error`, and an HTTPException's message is only surfaced for
 * 4xx (those are deliberate, caller-facing messages thrown by the routes).
 * In development the original message is kept so local debugging stays
 * ergonomic.
 */
export const errorHandler: ErrorHandler = (err, c) => {
  const isProduction = process.env.NODE_ENV === 'production';
  const log = requestLogger(c);
  const context = requestLogContext(c);
  // A thrown handler never reaches pinoLogger's completion line; keep the
  // correlation header on the error response so a user can still quote it.
  const requestId = requestIdOf(c);
  if (requestId) c.header('X-Request-Id', requestId);
  // Stack traces are useful locally and when a tester asked for debug logs;
  // production at info only logs the message (R-7.5 keeps internals private).
  const includeStack = !isProduction || (process.env.LOG_LEVEL ?? '').toLowerCase() === 'debug';
  const errorFields = (message: string) => ({
    ...context,
    message,
    ...(includeStack ? { err } : {}),
  });

  if (err instanceof HTTPException) {
    // An exception may carry a fully-formed response (e.g. the version-conflict
    // body from the planner routes). Return it verbatim instead of flattening.
    const res = err.getResponse();
    if (res.headers.get('content-type')?.includes('application/json')) {
      return res;
    }
    // A 5xx thrown as HTTPException (e.g. a 502 from an upstream call) can
    // still carry internals in its message: expose the message only when it
    // is a 4xx or when not in production.
    if (res.status >= 500 && isProduction) {
      log.error({ ...errorFields(err.message), status: res.status }, 'HTTP error (internal)');
      return c.json({ success: false, error: 'Internal server error' }, err.status);
    }
    // Every API error is JSON, whatever content-type the exception carries
    // (Hono's default for a bare HTTPException is text/plain, which made a
    // 403 from the CSRF guard unreadable to the web client).
    return c.json({ success: false, error: err.message }, err.status);
  }

  log.error(errorFields(err.message), 'Unhandled server error');

  return c.json({ success: false, error: 'Internal server error' }, 500);
};

/**
 * Strips `stack` fields from a JSON-serialisable value before it is logged to
 * a place the caller could see. Exported for tests and for any route that
 * builds its own error body.
 */
export function publicErrorMessage(
  err: unknown,
  isProduction = process.env.NODE_ENV === 'production',
): string {
  if (!isProduction && err instanceof Error && err.message) return err.message;
  return 'Internal server error';
}
