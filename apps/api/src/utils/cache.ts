import Redis from 'ioredis';
import { logger } from '../middleware/logger.js';

let redis: Redis | null = null;
let lastConnectionError: string | null = null;

function getRedis(): Redis {
  if (!redis) {
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    redis = new Redis(url, {
      maxRetriesPerRequest: 3,
      // Fail commands fast while Redis is down instead of queueing them; the
      // cache is optional and callers already have local fallbacks.
      enableOfflineQueue: false,
      retryStrategy(times) {
        // Keep reconnecting with a capped backoff. Returning null here stops
        // the client for good, so a Redis restart would need an app restart.
        return Math.min(times * 200, 2000);
      },
      lazyConnect: true,
    });
    redis.on('error', (err: Error) => {
      // ioredis retries every 2s while Redis is down; log a state change once,
      // not the same error on every attempt.
      if (err.message !== lastConnectionError) {
        lastConnectionError = err.message;
        logger.warn({ err: err.message }, 'Redis connection error');
      }
    });
    redis.on('ready', () => {
      lastConnectionError = null;
    });
  }
  return redis;
}

/**
 * Whether the shared Redis client is actually connected and usable.
 */
export function isRedisReady(): boolean {
  return redis?.status === 'ready';
}

/**
 * Attempt the initial connection and report whether Redis is ready.
 *
 * A failed initial connect does not stop the client: retryStrategy keeps it
 * reconnecting in the background, so Redis recovering later restores cache,
 * rate-limit and queue without a process restart. Callers that need to react
 * to that recovery can use whenRedisReady().
 */
export async function connectRedis(): Promise<boolean> {
  const r = getRedis();
  if (r.status === 'ready') return true;
  try {
    await r.connect();
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'Redis unavailable; retrying in background',
    );
  }
  return isRedisReady();
}

/**
 * Run a callback when the shared Redis client becomes ready. Fires
 * immediately when it is already connected.
 */
export function whenRedisReady(callback: () => void): void {
  const r = getRedis();
  if (r.status === 'ready') {
    callback();
    return;
  }
  r.once('ready', callback);
}

export async function closeRedis(): Promise<void> {
  if (redis) {
    await redis.quit().catch(() => {
      redis?.disconnect();
    });
    redis = null;
    lastConnectionError = null;
  }
}

export interface CacheOptions {
  ttl: number; // seconds
}

const DEFAULT_TTL = 3600; // 1 hour
const RECIPE_TTL = 7 * 24 * 3600; // 7 days
const NUTRITION_TTL = 24 * 3600; // 24 hours

/**
 * Get a value from cache. Returns null if cache is unavailable or missing.
 */
export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const r = getRedis();
    const val = await r.get(key);
    if (!val) return null;
    return JSON.parse(val) as T;
  } catch {
    return null; // silent fail — cache is optional
  }
}

/**
 * Set a value in cache with optional TTL.
 */
export async function cacheSet(key: string, value: unknown, ttl?: number): Promise<void> {
  try {
    const r = getRedis();
    const serialized = JSON.stringify(value);
    if (ttl) {
      await r.setex(key, ttl, serialized);
    } else {
      await r.set(key, serialized);
    }
  } catch {
    // silent fail
  }
}

/**
 * Delete a key from cache.
 */
export async function cacheDel(key: string): Promise<void> {
  try {
    const r = getRedis();
    await r.del(key);
  } catch {
    // silent fail
  }
}

/**
 * Build a cache key for recipe searches.
 */
export function recipeSearchCacheKey(
  query: string,
  filters?: Record<string, string | undefined>,
): string {
  // v2: results are normalized ({id, source, sourceId, sourceUrl, ...}); old
  // cached arrays keep their legacy shape and must not be served to agents.
  const parts = [`recipe:search:v2:${query.toLowerCase().replace(/\s+/g, '_')}`];
  if (filters) {
    for (const [k, v] of Object.entries(filters)) {
      if (v) parts.push(`${k}=${v}`);
    }
  }
  return parts.join(':');
}

/**
 * Build a cache key for recipe details.
 */
export function recipeDetailCacheKey(source: string, id: string): string {
  return `recipe:detail:${source}:${id}`;
}

/**
 * Build a cache key for nutrition lookups.
 */
// Bump when nutrition lookup semantics change so stale zero/partial results
// cached by older code are not reused.
const NUTRITION_CACHE_VERSION = 'v2';

export function nutritionCacheKey(ingredient: string): string {
  return `nutrition:${NUTRITION_CACHE_VERSION}:${ingredient.toLowerCase().replace(/\s+/g, '_')}`;
}

export function recipeNutritionCacheKey(recipeId: string): string {
  return `nutrition:recipe:${NUTRITION_CACHE_VERSION}:${recipeId}`;
}

export { getRedis, DEFAULT_TTL, RECIPE_TTL, NUTRITION_TTL };
