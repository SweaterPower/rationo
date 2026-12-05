import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { rateLimit, resetRateLimits, rateLimitEntryCount } from '../middleware/rate-limit';

/**
 * In-memory fallback mode (NODE_ENV=test keeps the middleware off any real
 * Redis). Redis-mode behaviour is covered in rate-limit-redis.test.ts.
 */
describe('rateLimit middleware (in-memory sliding window)', () => {
  beforeEach(() => {
    resetRateLimits();
  });

  function buildApp(max: number, keyPrefix: string, windowMs = 60_000) {
    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', async (c, next) => {
      c.set('userId', c.req.header('X-User-Id') ?? 'rate-user');
      await next();
    });
    app.use('/api/limited', rateLimit({ windowMs, max, keyPrefix }));
    app.get('/api/limited', (c) => c.json({ ok: true }));
    app.onError((err, c) => {
      if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
      return c.json({ error: 'x' }, 500);
    });
    return app;
  }

  it('allows requests up to the limit and then returns 429', async () => {
    const app = buildApp(2, 'test');

    const first = await app.request('/api/limited');
    const second = await app.request('/api/limited');
    const third = await app.request('/api/limited');

    expect(first.status).toBe(200);
    expect(first.headers.get('X-RateLimit-Limit')).toBe('2');
    expect(first.headers.get('X-RateLimit-Remaining')).toBe('1');
    expect(second.status).toBe(200);
    expect(second.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(third.status).toBe(429);
    expect(third.headers.get('X-RateLimit-Remaining')).toBe('0');
    const retryAfter = third.headers.get('Retry-After');
    expect(retryAfter).toBeTruthy();
    expect(Number(retryAfter)).toBeGreaterThan(0);
    expect(Number(retryAfter)).toBeLessThanOrEqual(60);
  });

  it('isolates buckets per user', async () => {
    const app = buildApp(1, 'iso');

    const a1 = await app.request('/api/limited', { headers: { 'X-User-Id': 'a' } });
    const a2 = await app.request('/api/limited', { headers: { 'X-User-Id': 'a' } });
    const b1 = await app.request('/api/limited', { headers: { 'X-User-Id': 'b' } });

    expect(a1.status).toBe(200);
    expect(a2.status).toBe(429);
    expect(b1.status).toBe(200);
  });

  it('slides the window: an old hit stops counting against the limit', async () => {
    const app = buildApp(2, 'slide', 200);

    const first = await app.request('/api/limited'); // hit #1
    const second = await app.request('/api/limited'); // hit #2
    const third = await app.request('/api/limited'); // rejected, not recorded
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);

    // Wait until both hits have left the 200ms window: the rejection did not
    // extend the block, so the window slides open again.
    await new Promise((resolve) => setTimeout(resolve, 260));
    const fourth = await app.request('/api/limited');
    expect(fourth.status).toBe(200);
    expect(fourth.headers.get('X-RateLimit-Remaining')).toBe('1');
    const fifth = await app.request('/api/limited');
    expect(fifth.status).toBe(200);
    expect(fifth.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect((await app.request('/api/limited')).status).toBe(429);
  });

  /**
   * The map sweep runs only past 5000 tracked keys (pruneFallback). These two
   * tests reproduce the review bug: the old sweep compared hit timestamps —
   * always in the past — against `now` and wiped the whole map, so every
   * crossing of the 5000 threshold silently switched the limits off.
   */
  describe('fallback map sweep', () => {
    const FILLERS = 4999;

    it('does not reset an active window when the map crosses the sweep threshold', async () => {
      const fillers = buildApp(1, 'sweep-fill'); // 60s windows
      const victim = buildApp(1, 'sweep-victim');

      for (let i = 0; i < FILLERS; i++) {
        const res = await fillers.request('/api/limited', {
          headers: { 'X-User-Id': `filler-${i}` },
        });
        expect(res.status).toBe(200);
      }
      // Victim spends its single request — the window is now full.
      expect((await victim.request('/api/limited')).status).toBe(200);
      expect(rateLimitEntryCount()).toBe(FILLERS + 1);

      // The next new key crosses 5000 and triggers the sweep. Nothing has
      // expired yet (60s windows), so nothing may be dropped.
      expect(
        (
          await fillers.request('/api/limited', {
            headers: { 'X-User-Id': 'crossing' },
          })
        ).status,
      ).toBe(200);
      expect(rateLimitEntryCount()).toBe(FILLERS + 2);

      // The victim's window survived the sweep: still 429, not a fresh 200.
      const blocked = await victim.request('/api/limited');
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('X-RateLimit-Limit')).toBe('1');
      expect(blocked.headers.get('Retry-After')).toBeTruthy();
    });

    it('drops fully expired keys but keeps the active user\u2019s window', async () => {
      const shortLived = buildApp(1, 'sweep-short', 100); // 100ms windows
      const victim = buildApp(1, 'sweep-keep', 60_000); // 60s window

      for (let i = 0; i < FILLERS; i++) {
        await shortLived.request('/api/limited', {
          headers: { 'X-User-Id': `gone-${i}` },
        });
      }
      expect((await victim.request('/api/limited')).status).toBe(200);

      // Let every filler window expire; the victim's is still live.
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(
        (
          await shortLived.request('/api/limited', {
            headers: { 'X-User-Id': 'trigger' },
          })
        ).status,
      ).toBe(200);

      // Sweep ran: expired filler keys are gone, the live window is tracked.
      expect(rateLimitEntryCount()).toBeLessThan(10);
      const blocked = await victim.request('/api/limited');
      expect(blocked.status).toBe(429);
    });
  });
});
