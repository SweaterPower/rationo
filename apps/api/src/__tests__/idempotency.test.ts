import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';

// In-memory fake of the small Redis surface the middleware uses.
const store = new Map<string, string>();

const redisMock = {
  get: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
};

vi.mock('../utils/cache', () => ({
  getRedis: () => redisMock,
}));

vi.mock('../middleware/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

// Default healthy implementation; individual tests override it to simulate an outage.
function installHealthyRedis() {
  redisMock.get.mockReset();
  redisMock.set.mockReset();
  redisMock.del.mockReset();
  redisMock.get.mockImplementation(async (k: string) => store.get(k) ?? null);
  redisMock.set.mockImplementation(async (k: string, v: string, ...args: any[]) => {
    // set(k, v, 'EX', ttl[, 'NX'])
    if (args.includes('NX') && store.has(k)) return null;
    store.set(k, v);
    return 'OK';
  });
  redisMock.del.mockImplementation(async (k: string) => {
    store.delete(k);
  });
}

describe('idempotency middleware', () => {
  let app: Hono<{ Variables: { userId: string } }>;
  let handlerCalls: number;

  beforeEach(async () => {
    store.clear();
    installHealthyRedis();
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

  it('tags the in-flight conflict with details.reason key_in_flight', async () => {
    // No cached response yet, but the key is already claimed (NX loses).
    redisMock.get.mockResolvedValue(null);
    redisMock.set.mockResolvedValue(null);

    const res = await app.request('/api/things', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'inflight-1' },
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    // Legacy body untouched, machine-readable tag added (R-C2).
    expect(body.success).toBe(false);
    expect(body.error).toBe('A request with this Idempotency-Key is already in progress.');
    expect(body.details).toEqual({ reason: 'key_in_flight' });
    expect(handlerCalls).toBe(0);
  });

  it('passes the request through when Redis is down', async () => {
    redisMock.get.mockRejectedValue(new Error('connect ECONNREFUSED'));
    redisMock.set.mockRejectedValue(new Error('connect ECONNREFUSED'));
    redisMock.del.mockRejectedValue(new Error('connect ECONNREFUSED'));

    const first = await app.request('/api/things', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'down-1' },
    });
    expect(first.status).toBe(201);
    expect(handlerCalls).toBe(1);
    const body = (await first.json()) as any;
    expect(body.data.created).toBe(1);

    // No replay is possible without Redis, but every request still gets served exactly once.
    const second = await app.request('/api/things', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'down-1' },
    });
    expect(second.status).toBe(201);
    expect(handlerCalls).toBe(2);
  });

  it('passes the request through when the lock claim throws', async () => {
    redisMock.get.mockResolvedValue(null);
    redisMock.set.mockRejectedValue(new Error('Redis connection lost'));

    const res = await app.request('/api/things', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'down-2' },
    });
    expect(res.status).toBe(201);
    expect(handlerCalls).toBe(1);
  });

  it('does not double-serve when caching the response fails after the handler ran', async () => {
    redisMock.set.mockImplementation(async (_k: string, _v: string, ...args: any[]) => {
      if (args.includes('NX')) return 'OK';
      throw new Error('Redis went away mid-request');
    });

    const res = await app.request('/api/things', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'down-3' },
    });
    expect(res.status).toBe(201);
    expect(handlerCalls).toBe(1);
  });
});
