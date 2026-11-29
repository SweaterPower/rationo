import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';

// In-memory fake of the small Redis surface the middleware uses.
const store = new Map<string, string>();

vi.mock('../utils/cache', () => ({
  getRedis: () => ({
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    set: vi.fn(async (k: string, v: string, ...args: any[]) => {
      // set(k, v, 'EX', ttl[, 'NX'])
      if (args.includes('NX') && store.has(k)) return null;
      store.set(k, v);
      return 'OK';
    }),
    del: vi.fn(async (k: string) => {
      store.delete(k);
    }),
  }),
}));

vi.mock('../middleware/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

describe('idempotency middleware', () => {
  let app: Hono<{ Variables: { userId: string } }>;
  let handlerCalls: number;

  beforeEach(async () => {
    store.clear();
    handlerCalls = 0;
    const { idempotency } = await import('../middleware/idempotency');
    app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', async (c, next) => {
      c.set('userId', 'user-1');
      await next();
    });
    app.use('/api/*', idempotency());
    app.post('/api/things', (c) => {
      handlerCalls++;
      return c.json({ success: true, data: { created: handlerCalls } }, 201);
    });
    app.get('/api/things', (c) => {
      handlerCalls++;
      return c.json({ success: true });
    });
  });

  it('runs the handler when no Idempotency-Key is supplied', async () => {
    const res = await app.request('/api/things', { method: 'POST' });
    expect(res.status).toBe(201);
    expect(handlerCalls).toBe(1);
  });

  it('replays the cached response for a repeated key', async () => {
    const first = await app.request('/api/things', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'k1' },
    });
    expect(first.status).toBe(201);
    expect(handlerCalls).toBe(1);

    const second = await app.request('/api/things', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'k1' },
    });
    expect(second.status).toBe(201);
    // Handler must NOT run a second time.
    expect(handlerCalls).toBe(1);
    const body = (await second.json()) as any;
    expect(body.data.created).toBe(1);
  });

  it('treats different keys independently', async () => {
    await app.request('/api/things', { method: 'POST', headers: { 'Idempotency-Key': 'a' } });
    await app.request('/api/things', { method: 'POST', headers: { 'Idempotency-Key': 'b' } });
    expect(handlerCalls).toBe(2);
  });

  it('does not cache GET requests even with a key', async () => {
    await app.request('/api/things', { method: 'GET', headers: { 'Idempotency-Key': 'g' } });
    await app.request('/api/things', { method: 'GET', headers: { 'Idempotency-Key': 'g' } });
    expect(handlerCalls).toBe(2);
  });
});
