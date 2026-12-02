import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { logger as realLogger } from '../middleware/logger';

/**
 * Redis mode of the rate limiter (multi-instance sliding window) and its
 * fallback to the in-memory window when Redis is dead. `getRedis` is mocked
 * with the same semantics as the Lua script in rate-limit.ts.
 */
const redisMock = { eval: vi.fn() };

vi.mock('../utils/cache', () => ({ getRedis: () => redisMock }));
vi.mock('../middleware/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const rateLimit = (await import('../middleware/rate-limit')).rateLimit;
const resetRateLimits = (await import('../middleware/rate-limit')).resetRateLimits;
const { logger } = (await import('../middleware/logger')) as { logger: typeof realLogger };

/** Shared "Redis" sorted sets — stands in for all API instances. */
const redisStore = new Map<string, number[]>();

function installHealthyRedis() {
  redisMock.eval.mockReset();
  redisStore.clear();
  redisMock.eval.mockImplementation(
    async (
      _script: string,
      _numKeys: number,
      key: string,
      nowStr: string,
      windowStr: string,
      maxStr: string,
    ) => {
      const now = Number(nowStr);
      const window = Number(windowStr);
      const max = Number(maxStr);
      const hits = (redisStore.get(key) ?? []).filter((t) => t > now - window);
      if (hits.length < max) {
        hits.push(now);
        redisStore.set(key, hits);
        return [hits.length, 0];
      }
      redisStore.set(key, hits);
      const needed = hits.length - max + 1;
      const threshold = hits[needed - 1] ?? now;
      return [max + 1, threshold + window - now];
    },
  );
}

function buildApp(max: number, keyPrefix: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use('*', async (c, next) => {
    c.set('userId', c.req.header('X-User-Id') ?? 'redis-user');
    await next();
  });
  app.use('/api/limited', rateLimit({ windowMs: 60_000, max, keyPrefix }));
  app.get('/api/limited', (c) => c.json({ ok: true }));
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    return c.json({ error: 'x' }, 500);
  });
  return app;
}

describe('rateLimit middleware (Redis sliding window)', () => {
  beforeEach(() => {
    resetRateLimits();
    installHealthyRedis();
    (logger.warn as unknown as ReturnType<typeof vi.fn>).mockClear();
    // Leave the test-env guard so the middleware talks to the mocked Redis.
    process.env.NODE_ENV = 'development';
  });

  afterEach(() => {
    process.env.NODE_ENV = 'test';
  });

  it('shares one sliding window across instances via Redis', async () => {
    const instanceA = buildApp(3, 'shared');
    const instanceB = buildApp(3, 'shared');

    const r1 = await instanceA.request('/api/limited');
    const r2 = await instanceB.request('/api/limited');
    const r3 = await instanceA.request('/api/limited');
    const r4 = await instanceB.request('/api/limited'); // 4th hit — over the limit

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    expect(r3.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(r4.status).toBe(429);
    expect(r4.headers.get('X-RateLimit-Limit')).toBe('3');
    expect(r4.headers.get('X-RateLimit-Remaining')).toBe('0');
    const retryAfter = r4.headers.get('Retry-After');
    expect(retryAfter).toBeTruthy();
    expect(Number(retryAfter)).toBeGreaterThan(0);
    expect(Number(retryAfter)).toBeLessThanOrEqual(60);

    // The check went through Redis under the documented key namespace.
    expect(redisMock.eval).toHaveBeenCalled();
    const keys = redisMock.eval.mock.calls.map((call) => call[2] as string);
    expect(keys).toContain('ratelimit:shared:redis-user');
  });

  it('keeps counting per user in the shared window', async () => {
    const instanceA = buildApp(1, 'per-user');
    const instanceB = buildApp(1, 'per-user');

    const a1 = await instanceA.request('/api/limited', { headers: { 'X-User-Id': 'a' } });
    const a2 = await instanceB.request('/api/limited', { headers: { 'X-User-Id': 'a' } });
    const b1 = await instanceB.request('/api/limited', { headers: { 'X-User-Id': 'b' } });

    expect(a1.status).toBe(200);
    expect(a2.status).toBe(429);
    expect(b1.status).toBe(200);
  });

  it('falls back to the in-memory window when Redis is down', async () => {
    redisMock.eval.mockReset();
    redisMock.eval.mockRejectedValue(new Error('connect ECONNREFUSED'));

    const app = buildApp(2, 'down');

    const first = await app.request('/api/limited');
    const second = await app.request('/api/limited');
    const third = await app.request('/api/limited');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    expect(third.headers.get('Retry-After')).toBeTruthy();
    expect(third.headers.get('X-RateLimit-Limit')).toBe('2');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('recovers to the shared Redis window when it comes back', async () => {
    redisMock.eval.mockReset();
    redisMock.eval.mockRejectedValue(new Error('connect ECONNREFUSED'));

    const app = buildApp(2, 'recover');
    expect((await app.request('/api/limited')).status).toBe(200); // fallback hit
    expect((await app.request('/api/limited')).status).toBe(200); // fallback hit
    expect((await app.request('/api/limited')).status).toBe(429); // fallback window full

    installHealthyRedis();

    // Redis is back with a fresh shared window: the next hit is allowed.
    const fresh = await app.request('/api/limited');
    expect(fresh.status).toBe(200);

    // And the shared window still enforces the limit.
    expect((await app.request('/api/limited')).status).toBe(200);
    expect((await app.request('/api/limited')).status).toBe(429);
  });
});
