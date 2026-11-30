import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import { issueAgentToken } from '../middleware/agent-token';

// Mock the logger to avoid pino-pretty transport issues
vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => {
    await next();
  }),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const SECRET = 'test-auth-secret';

describe('auth middleware', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'development';
    process.env.AUTH_SECRET = SECRET;
  });

  afterEach(() => {
    delete process.env.NODE_ENV;
    delete process.env.AUTH_SECRET;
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

  it('accepts a valid agent bearer and resolves the acting user', async () => {
    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ userId: c.get('userId') }));

    const token = issueAgentToken({ userId: 'user-42', secret: SECRET });
    const res = await app.request('/test', {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.userId).toBe('user-42');
  });

  it('rejects a bearer signed with a different secret', async () => {
    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const token = issueAgentToken({ userId: 'user-42', secret: 'other-secret' });
    const res = await app.request('/test', {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(401);
  });

  it('rejects a tampered bearer', async () => {
    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const token = issueAgentToken({ userId: 'user-42', secret: SECRET });
    const [header, payload, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8'));
    claims.act = 'attacker';
    const forged = `${header}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;
    const res = await app.request('/test', {
      headers: { Authorization: `Bearer ${forged}` },
    });

    expect(res.status).toBe(401);
  });

  it('rejects an expired bearer', async () => {
    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const token = issueAgentToken({ userId: 'user-42', secret: SECRET, ttlSeconds: -3600 });
    const res = await app.request('/test', {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(401);
  });

  it('returns 401 for invalid Authorization header format in production', async () => {
    process.env.NODE_ENV = 'production';

    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const res = await app.request('/test', {
      headers: { Authorization: 'InvalidFormat' },
    });

    expect(res.status).toBe(401);
  });

  it('rejects X-User-Id in production even with AUTH_SECRET set', async () => {
    process.env.NODE_ENV = 'production';

    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const res = await app.request('/test', {
      headers: { 'X-User-Id': 'dev-user' },
    });

    expect(res.status).toBe(401);
  });

  it('accepts a valid agent bearer in production', async () => {
    process.env.NODE_ENV = 'production';

    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ userId: c.get('userId') }));

    const token = issueAgentToken({ userId: 'prod-user', secret: SECRET });
    const res = await app.request('/test', {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.userId).toBe('prod-user');
  });

  it('fails closed when AUTH_SECRET is missing in production', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.AUTH_SECRET;

    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ userId: c.get('userId') }));

    const res = await app.request('/test', {
      headers: { 'X-User-Id': 'dev-user' },
    });

    // Production + no AUTH_SECRET must never fall back to dev-mode auth.
    expect(res.status).toBe(500);
  });

  it('returns 401 without leaking the token when AUTH_SECRET is missing in dev', async () => {
    delete process.env.AUTH_SECRET;

    const { authMiddleware } = await import('../middleware/auth');

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', authMiddleware);
    app.get('/test', (c) => c.json({ ok: true }));

    const token = issueAgentToken({ userId: 'user-42', secret: SECRET });
    const res = await app.request('/test', {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(token);
  });
});
