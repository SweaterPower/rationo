import { randomUUID } from 'node:crypto';
import { createMiddleware } from 'hono/factory';
import pino from 'pino';

const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  transport:
    process.env.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
});

/** Header names an incoming correlation id may travel under. */
export const REQUEST_ID_HEADER = 'X-Request-Id';

// Accept a caller-supplied id (a proxy, an agent, a bug report) only when it
// is short and visible-ASCII; anything else gets a fresh UUID. This keeps a
// hostile header from injecting newlines or megabytes into every log line.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;
const REQUEST_ID_MAX_LENGTH = 128;

function normalizeRequestId(raw: string | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value || value.length > REQUEST_ID_MAX_LENGTH) return null;
  return REQUEST_ID_PATTERN.test(value) ? value : null;
}

interface RequestContextReader {
  set: (key: string, value: unknown) => void;
}

function readContext(c: unknown, key: string): unknown {
  return (c as { get?: (key: string) => unknown }).get?.(key);
}

export const pinoLogger = createMiddleware(async (c, next) => {
  const start = Date.now();
  const requestId = normalizeRequestId(c.req.header(REQUEST_ID_HEADER)) ?? randomUUID();
  const log = logger.child({ requestId });
  const context = c as unknown as RequestContextReader;
  context.set('requestId', requestId);
  context.set('requestLogger', log);
  // Set before the handler runs so error responses carry it too.
  c.header(REQUEST_ID_HEADER, requestId);

  const method = c.req.method;
  const path = c.req.path;
  let status = 500;
  try {
    await next();
    status = c.res.status;
  } catch (err) {
    // Hono's onError builds the final response after this middleware unwinds,
    // so derive the status from an HTTPException instead of reading c.res.
    const maybeStatus = (err as { status?: unknown } | null)?.status;
    status = typeof maybeStatus === 'number' ? maybeStatus : 500;
    throw err;
  } finally {
    const durationMs = Date.now() - start;
    log.info(
      {
        method,
        path,
        status,
        durationMs,
        userId: (readContext(c, 'userId') as string | undefined) ?? null,
        actor: (readContext(c, 'actor') as string | undefined) ?? null,
      },
      'request completed',
    );
  }
});

export { logger };
