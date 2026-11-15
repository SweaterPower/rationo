import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

describe('rateLimit middleware', () => {
  beforeEach(async () => {
    const { resetRateLimits } = await import('../middleware/rate-limit');
    resetRateLimits();
  });

  it('allows requests up to the limit and then returns 429', async () => {
    const { rateLimit } = await import('../middleware/rate-limit');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', async (c, next) => {
      c.set('userId', 'rate-user');
      await next();
    });
    app.use('/api/limited', rateLimit({ windowMs: 60_000, max: 2, keyPrefix: 'test' }));
    app.get('/api/limited', (c) => c.json({ ok: true }));
    app.onError((err, c) => {
      if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
      return c.json({ error: 'x' }, 500);
    });

    const first = await app.request('/api/limited');
    const second = await app.request('/api/limited');
    const third = await app.request('/api/limited');

    expect(first.status).toBe(200);
    expect(first.headers.get('X-RateLimit-Remaining')).toBe('1');
    expect(second.status).toBe(200);
    expect(second.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(third.status).toBe(429);
    expect(third.headers.get('Retry-After')).toBeTruthy();
  });

  it('isolates buckets per user', async () => {
    const { rateLimit } = await import('../middleware/rate-limit');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', async (c, next) => {
      c.set('userId', c.req.header('X-User-Id') ?? 'anon');
      await next();
    });
    app.use('/api/limited', rateLimit({ windowMs: 60_000, max: 1, keyPrefix: 'iso' }));
    app.get('/api/limited', (c) => c.json({ ok: true }));

    const a1 = await app.request('/api/limited', { headers: { 'X-User-Id': 'a' } });
    const a2 = await app.request('/api/limited', { headers: { 'X-User-Id': 'a' } });
    const b1 = await app.request('/api/limited', { headers: { 'X-User-Id': 'b' } });

    expect(a1.status).toBe(200);
    expect(a2.status).toBe(429);
    expect(b1.status).toBe(200);
  });
});
