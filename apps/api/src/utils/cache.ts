import Redis from 'ioredis';

let redis: Redis | null = null;

function getRedis(): Redis {
  if (!redis) {
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    redis = new Redis(url, {
      maxRetriesPerRequest: 3,
      retryStrategy(times) {
        if (times > 3) return null; // give up
        return Math.min(times * 200, 2000);
      },
      lazyConnect: true,
    });
  }
  return redis;
}

export async function connectRedis(): Promise<void> {
  const r = getRedis();
  try {
    await r.connect();
  } catch {
    // Redis not available — operations will silently no-op
  }
}

export async function closeRedis(): Promise<void> {
  if (redis) {
    await redis.quit();
    redis = null;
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
  const parts = [`recipe:search:${query.toLowerCase().replace(/\s+/g, '_')}`];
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
export function nutritionCacheKey(ingredient: string): string {
  return `nutrition:${ingredient.toLowerCase().replace(/\s+/g, '_')}`;
}

export function recipeNutritionCacheKey(recipeId: string): string {
  return `nutrition:recipe:${recipeId}`;
}

export { getRedis, DEFAULT_TTL, RECIPE_TTL, NUTRITION_TTL };
