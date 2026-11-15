import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';

/**
 * Simple in-process fixed-window rate limiter.
 *
 * Self-hosted deployments are typically a single API instance, so an in-memory
 * limiter is sufficient and avoids making Redis a hard dependency. Keys are the
 * authenticated user id (set by authMiddleware) with an IP fallback.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

interface RateLimitOptions {
  /** Window length in milliseconds. */
  windowMs: number;
  /** Maximum requests allowed per window. */
  max: number;
  /** Namespace so different routes don't share a bucket. */
  keyPrefix?: string;
}

/** Drop expired buckets when the map grows large (lazy sweep). */
function prune(now: number): void {
  if (buckets.size < 5000) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function rateLimit({ windowMs, max, keyPrefix = '' }: RateLimitOptions) {
  return createMiddleware<{ Variables: { userId: string } }>(async (c, next) => {
    const userId = c.get('userId') || c.req.header('x-forwarded-for') || 'anonymous';
    const key = `${keyPrefix}:${userId}`;
    const now = Date.now();
    prune(now);

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count++;

    const remaining = Math.max(0, max - bucket.count);
    c.header('X-RateLimit-Limit', String(max));
    c.header('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      c.header('Retry-After', String(retryAfter));
      throw new HTTPException(429, {
        message: `Too many requests. Try again in ${retryAfter}s.`,
      });
    }

    await next();
  });
}

/** Test helper — clears all rate-limit buckets. */
export function resetRateLimits(): void {
  buckets.clear();
}
