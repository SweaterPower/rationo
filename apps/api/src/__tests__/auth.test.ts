import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';

// Mock the logger to avoid pino-pretty transport issues
vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => {
    await next();
  }),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

describe('auth middleware', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'development';
    delete process.env.AUTH_SECRET;
  });

  afterEach(() => {
    delete process.env.NODE_ENV;
  });

  it('allows requests with X-User-Id header in dev mode', async () => {
    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ userId: c.get('userId') }));

    const res = await app.request('/test', {
      headers: { 'X-User-Id': 'test-user-123' },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.userId).toBe('test-user-123');
  });

  it('rejects requests without X-User-Id in dev mode', async () => {
    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const res = await app.request('/test');
    expect(res.status).toBe(401);
  });

  it('returns 401 in production mode (not implemented, caught by catch block)', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'some-secret';

    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const res = await app.request('/test', {
      headers: { Authorization: 'Bearer some-token' },
    });

    expect(res.status).toBe(401);
  });

  it('fails closed when AUTH_SECRET is missing in production', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.AUTH_SECRET;

    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const res = await app.request('/test', {
      headers: { 'X-User-Id': 'dev-user' },
    });

    // Production + no AUTH_SECRET must never fall back to dev-mode auth.
    expect(res.status).toBe(500);
  });
});
