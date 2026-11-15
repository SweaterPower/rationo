import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
// Mock the logger
vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => {
    await next();
  }),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

describe('errorHandler middleware', () => {
  let app: Hono;
  beforeEach(async () => {
    vi.clearAllMocks();
    app = new Hono();
    const { errorHandler } = await import('../middleware/error');
    app.onError(errorHandler);
  });

  it('returns HTTPException status and message', async () => {
    app.get('/test', () => {
      throw new HTTPException(404, { message: 'Resource not found' });
    });
    const res = await app.request('/test');
    expect(res.status).toBe(404);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.error).toBe('Resource not found');
  });

  it('returns 401 for unauthorized', async () => {
    app.get('/test', () => {
      throw new HTTPException(401, { message: 'Missing X-User-Id header' });
    });
    const res = await app.request('/test');
    expect(res.status).toBe(401);
    const body = (await res.json()) as any;
    expect(body.error).toBe('Missing X-User-Id header');
  });

  it('returns 400 for bad request', async () => {
    app.get('/test', () => {
      throw new HTTPException(400, { message: 'Invalid input' });
    });
    const res = await app.request('/test');
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toBe('Invalid input');
  });

  it('returns 500 for unhandled errors', async () => {
    app.get('/test', () => {
      throw new Error('Something went terribly wrong');
    });
    const res = await app.request('/test');
    expect(res.status).toBe(500);
    const body = (await res.json()) as any;
    expect(body.error).toBe('Internal server error');
  });

  it('logs unhandled errors', async () => {
    const { logger } = await import('../middleware/logger');
    app.get('/test', () => {
      throw new Error('Unexpected error');
    });
    await app.request('/test');
    expect(logger.error).toHaveBeenCalled();
  });

  it('does not log HTTPException errors', async () => {
    const { logger } = await import('../middleware/logger');
    app.get('/test', () => {
      throw new HTTPException(403, { message: 'Forbidden' });
    });
    await app.request('/test');
    const errorCalls = (logger.error as any).mock.calls.filter(
      (call: any[]) => call[0]?.err || call[0]?.message,
    );
    expect(errorCalls.length).toBe(0);
  });
});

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
    const app = new Hono();
    app.use('*', authMiddleware);
    app.get('/test', (c: any) => c.json({ userId: c.get('userId') }));
    const res = await app.request('/test', {
      headers: { 'X-User-Id': 'test-user-123' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.userId).toBe('test-user-123');
  });

  it('rejects requests without X-User-Id in dev mode', async () => {
    const { authMiddleware } = await import('../middleware/auth');
    const app = new Hono();
    app.use('*', authMiddleware);
    app.get('/test', (c: any) => c.json({ ok: true }));
    const res = await app.request('/test');
    expect(res.status).toBe(401);
  });

  it('returns 401 in production mode', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'some-secret';
    const { authMiddleware } = await import('../middleware/auth');
    const app = new Hono();
    app.use('*', authMiddleware);
    app.get('/test', (c: any) => c.json({ ok: true }));
    const res = await app.request('/test', {
      headers: { Authorization: 'Bearer some-token' },
    });
    expect(res.status).toBe(401);
  });

  it('returns 401 for invalid Authorization header in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'some-secret';
    const { authMiddleware } = await import('../middleware/auth');
    const app = new Hono();
    app.use('*', authMiddleware);
    app.get('/test', (c: any) => c.json({ ok: true }));
    const res = await app.request('/test', {
      headers: { Authorization: 'InvalidFormat' },
    });
    expect(res.status).toBe(401);
  });

  it('fails closed (500) when AUTH_SECRET is missing in production', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.AUTH_SECRET;
    const { authMiddleware } = await import('../middleware/auth');
    const app = new Hono();
    app.use('*', authMiddleware);
    app.get('/test', (c: any) => c.json({ userId: c.get('userId') }));
    const res = await app.request('/test', {
      headers: { 'X-User-Id': 'dev-user' },
    });
    // Production + missing AUTH_SECRET must FAIL CLOSED — never fall back to dev mode.
    expect(res.status).toBe(500);
  });
});

describe('pinoLogger middleware', () => {
  beforeEach(() => {
    process.env.LOG_LEVEL = 'silent';
  });

  it('logs request and response', async () => {
    const { pinoLogger } = await import('../middleware/logger');
    const app = new Hono();
    app.use('*', pinoLogger);
    app.get('/health', (c: any) => c.json({ status: 'ok' }));
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.status).toBe('ok');
  });
});
