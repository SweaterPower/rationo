import { createMiddleware } from 'hono/factory';
import { getRedis } from '../utils/cache.js';
import { requestLogger } from './request-context.js';

/**
 * Idempotency-Key support (contract §6).
 *
 * Mutating requests may carry `Idempotency-Key: <uuid>`. The first successful
 * response for a key is stored (status + body) for 24h; replays return that
 * cached response instead of running the operation again. This makes retried
 * agent/script calls safe.
 *
 * Design notes:
 *  - Only successful (2xx) responses are cached, so a failed first attempt can
 *    be retried with the same key.
 *  - A key in flight is held with a short lock to reject concurrent duplicates.
 *  - Redis is optional: if unavailable, the middleware is a pass-through. The
 *    pass-through is guaranteed: the pre-flight (replay + claim) is isolated
 *    from `next()`, so a Redis error can never skip the handler.
 */

const TTL_SECONDS = 24 * 60 * 60;
const LOCK_TTL_SECONDS = 30;

interface CachedResponse {
  status: number;
  body: string;
  contentType: string | null;
}

function keyFor(userId: string, idempotencyKey: string): string {
  return `idem:${userId}:${idempotencyKey}`;
}

export function idempotency() {
  return createMiddleware<{ Variables: { userId: string } }>(async (c, next) => {
    const log = requestLogger(c);
    const idempotencyKey = c.req.header('Idempotency-Key');
    // Only applies to mutating requests that opt in with a key.
    if (!idempotencyKey) return next();
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return next();

    const userId = c.get('userId') || 'anonymous';
    const cacheKey = keyFor(userId, idempotencyKey);
    const lockKey = `${cacheKey}:lock`;
    let redis: ReturnType<typeof getRedis> | undefined;
    let lockHeld = false;

    // Phase 1 — pre-flight. Any Redis problem here degrades to pass-through.
    try {
      redis = getRedis();

      // 1. Replay a previously stored response, if any.
      const stored = await redis.get(cacheKey);
      if (stored) {
        const cached = JSON.parse(stored) as CachedResponse;
        return new Response(cached.body, {
          status: cached.status,
          headers: cached.contentType
            ? { 'Content-Type': cached.contentType, 'Idempotent-Replay': 'true' }
            : { 'Idempotent-Replay': 'true' },
        });
      }

      // 2. Claim the key. If another request holds it, reject as in-flight.
      const claimed = await redis.set(lockKey, '1', 'EX', LOCK_TTL_SECONDS, 'NX');
      if (claimed !== 'OK') {
        return c.json(
          {
            success: false,
            error: 'A request with this Idempotency-Key is already in progress.',
            details: { reason: 'key_in_flight' },
          },
          409,
        );
      }
      lockHeld = true;
    } catch (err: any) {
      // Redis down or unexpected: never block the request, just log.
      log.warn({ err: err?.message }, 'Idempotency layer skipped');
      redis = undefined;
    }

    // Phase 2 — the operation always runs exactly once, whatever phase 1 did.
    try {
      await next();
    } finally {
      if (redis && lockHeld) {
        // 3. Persist the successful response for future replays.
        try {
          if (c.res && c.res.status >= 200 && c.res.status < 300) {
            const body = await c.res.clone().text();
            const cached: CachedResponse = {
              status: c.res.status,
              body,
              contentType: c.res.headers.get('content-type'),
            };
            await redis.set(cacheKey, JSON.stringify(cached), 'EX', TTL_SECONDS);
          }
        } catch (err: any) {
          log.warn({ err: err?.message }, 'Idempotency response not cached');
        }
        try {
          await redis.del(lockKey);
        } catch {
          // ignore
        }
      }
    }
  });
}
