import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { getRedis } from '../utils/cache.js';
import { logger } from './logger.js';
import { requestLogger } from './request-context.js';

/**
 * Sliding-window rate limiter.
 *
 * When Redis is available the window is tracked there (sorted set per key) so
 * multiple API instances share one limit; the check-and-record step runs as a
 * single atomic Lua script. When Redis is unreachable — or throws — the
 * middleware falls back to the in-process sliding window (timestamps per key),
 * which is what single-instance self-hosted deployments need.
 *
 * Only allowed requests are recorded: a rejected request does not extend the
 * block, so `Retry-After` is exactly when the client's next request goes
 * through. Keys are the authenticated user id (set by authMiddleware) with an
 * IP fallback. Responses carry `X-RateLimit-Limit` / `X-RateLimit-Remaining`;
 * rejections add `Retry-After` in seconds.
 */

interface RateLimitOptions {
  /** Window length in milliseconds. */
  windowMs: number;
  /** Maximum requests allowed per window. */
  max: number;
  /** Namespace so different routes don't share a bucket. */
  keyPrefix?: string;
}

/**
 * Atomic sliding-window check in Redis: drop hits older than the window; if
 * fewer than `max` hits remain, record the new one and report the new count;
 * otherwise report when enough hits expire for the next request to pass.
 * Expires the key shortly after the window ends.
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count < max then
  redis.call('ZADD', key, now, now .. '-' .. math.random(1000000))
  redis.call('PEXPIRE', key, window * 2)
  return {count + 1, 0}
end
local needed = count - max + 1
local expiring = redis.call('ZRANGE', key, 0, needed - 1, 'WITHSCORES')
local retryAt = tonumber(expiring[#expiring]) + window
return {max + 1, retryAt - now}
`;

/** In-memory sliding window state for one key (Redis-down fallback). */
interface FallbackWindow {
  /** Timestamps of recent allowed requests, oldest first. */
  hits: number[];
  /** When the newest hit leaves the window — the key can be dropped after it. */
  expiresAt: number;
}

/** In-memory sliding windows per key (Redis-down fallback). */
const fallbackHits = new Map<string, FallbackWindow>();

interface LimitCheck {
  /** Requests inside the window including this one; `max + 1` marks a rejection. */
  count: number;
  /** Milliseconds until the next request is allowed (0 = this one was allowed). */
  retryAfterMs: number;
}

/**
 * Drop fully expired windows when the map grows large (lazy sweep).
 * A key is expired only when its newest hit has left the window
 * (`expiresAt <= now`) — timestamps of live hits are always in the past, so
 * comparing them against `now` would wipe active windows and silently switch
 * the limits off.
 */
function pruneFallback(now: number): void {
  if (fallbackHits.size < 5000) return;
  for (const [key, window] of fallbackHits) {
    if (window.expiresAt <= now) fallbackHits.delete(key);
  }
}

/** In-process sliding window — used when Redis is unavailable. */
function checkFallback(key: string, windowMs: number, max: number, now: number): LimitCheck {
  pruneFallback(now);
  const hits = (fallbackHits.get(key)?.hits ?? []).filter((t) => t > now - windowMs);
  const newest = hits[hits.length - 1] ?? now;
  if (hits.length < max) {
    hits.push(now);
    fallbackHits.set(key, { hits, expiresAt: now + windowMs });
    return { count: hits.length, retryAfterMs: 0 };
  }
  fallbackHits.set(key, { hits, expiresAt: newest + windowMs });
  // Enough hits must expire before the next request fits under the limit.
  // max + 1 marks "this request is rejected" to the caller.
  const needed = hits.length - max + 1;
  const threshold = hits[needed - 1] ?? now;
  return { count: max + 1, retryAfterMs: Math.max(0, threshold + windowMs - now) };
}

/** Redis sliding window shared by all instances. Throws when Redis is down. */
async function checkRedis(
  key: string,
  windowMs: number,
  max: number,
  now: number,
): Promise<LimitCheck> {
  const redis = getRedis();
  const [count, retryAfterMs] = (await redis.eval(
    SLIDING_WINDOW_LUA,
    1,
    `ratelimit:${key}`,
    String(now),
    String(windowMs),
    String(max),
  )) as [number, number];
  return { count: Number(count), retryAfterMs: Number(retryAfterMs) };
}

/**
 * True when rate limiting should stay in-process even if Redis answers:
 * the test suite sets NODE_ENV=test, so unit tests never touch a real Redis.
 */
function forceInMemory(): boolean {
  return process.env.NODE_ENV === 'test';
}

async function checkLimit(
  key: string,
  windowMs: number,
  max: number,
  now: number,
  log: typeof logger = logger,
): Promise<LimitCheck> {
  if (forceInMemory()) return checkFallback(key, windowMs, max, now);
  try {
    return await checkRedis(key, windowMs, max, now);
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : err },
      'Rate limiter: Redis unavailable, falling back to in-memory sliding window',
    );
    return checkFallback(key, windowMs, max, now);
  }
}

export function rateLimit({ windowMs, max, keyPrefix = '' }: RateLimitOptions) {
  return createMiddleware<{ Variables: { userId: string } }>(async (c, next) => {
    const userId = c.get('userId') || c.req.header('x-forwarded-for') || 'anonymous';
    const key = `${keyPrefix}:${userId}`;
    const now = Date.now();

    const { count, retryAfterMs } = await checkLimit(key, windowMs, max, now, requestLogger(c));

    const remaining = Math.max(0, max - count);
    c.header('X-RateLimit-Limit', String(max));
    c.header('X-RateLimit-Remaining', String(remaining));

    if (count > max) {
      const retryAfter = Math.max(1, Math.ceil(retryAfterMs / 1000));
      c.header('Retry-After', String(retryAfter));
      throw new HTTPException(429, {
        message: `Too many requests. Try again in ${retryAfter}s.`,
      });
    }

    await next();
  });
}

/** Test helper — clears all in-memory rate-limit history. */
export function resetRateLimits(): void {
  fallbackHits.clear();
}

/** Test helper — how many in-memory windows are currently tracked. */
export function rateLimitEntryCount(): number {
  return fallbackHits.size;
}
