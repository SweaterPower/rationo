import { describe, it, expect, vi, afterEach } from 'vitest';
import { Hono } from 'hono';

vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => {
    await next();
  }),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

/**
 * R-7.5 — the CSRF token next to SameSite=Lax.
 *
 * The session cookie is Lax, which already keeps it off cross-site POSTs; the
 * token is the second lock: on a cookie session a mutation must echo the
 * readable `rationo_csrf` cookie in `X-CSRF-Token`. A bearer caller and the
 * dev header have no cookie session and are not checked; the login/logout
 * endpoints have no session yet (or are clearing it) and are exempt.
 */
const TOKEN = 'tok-abc123';

function buildApp(csrfMode?: string, authVia: 'session' | 'bearer' | 'dev' = 'session') {
  return import('../middleware/csrf').then(async ({ csrfProtection }) => {
    const { errorHandler } = await import('../middleware/error');
    const app = new Hono<{ Variables: { authVia: string } }>();
    app.onError(errorHandler);
    app.use('/api/*', async (c, next) => {
      c.set('authVia', authVia);
      await next();
    });
    app.use('/api/*', csrfProtection);
    app.get('/api/planner/plans', (c) => c.json({ success: true }));
    app.post('/api/planner/plans', (c) => c.json({ success: true }, 201));
    app.patch('/api/planner/plans/1', (c) => c.json({ success: true }));
    app.delete('/api/planner/plans/1', (c) => c.json({ success: true }));
    app.post('/api/auth/login', (c) => c.json({ success: true }));
    app.post('/api/auth/logout', (c) => c.json({ success: true }));
    return { app, csrfMode };
  });
}

const saved = { mode: process.env.CSRF_MODE, nodeEnv: process.env.NODE_ENV };
afterEach(() => {
  if (saved.mode === undefined) delete process.env.CSRF_MODE;
  else process.env.CSRF_MODE = saved.mode;
  if (saved.nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = saved.nodeEnv;
});

describe('CSRF guard (R-7.5)', () => {
  it('a cookie-session POST with matching header and cookie passes', async () => {
    process.env.CSRF_MODE = 'enforce';
    const { app } = await buildApp();
    const res = await app.request('/api/planner/plans', {
      method: 'POST',
      headers: { Cookie: 'rationo_session=x; rationo_csrf=' + TOKEN, 'X-CSRF-Token': TOKEN },
    });
    expect(res.status).toBe(201);
  });

  it('a cookie-session POST without the header is 403', async () => {
    process.env.CSRF_MODE = 'enforce';
    const { app } = await buildApp();
    const res = await app.request('/api/planner/plans', {
      method: 'POST',
      headers: { Cookie: 'rationo_session=x; rationo_csrf=' + TOKEN },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as any).error).toContain('CSRF');
  });

  it('a wrong header token is 403 even when the cookie is present', async () => {
    process.env.CSRF_MODE = 'enforce';
    const { app } = await buildApp();
    const res = await app.request('/api/planner/plans', {
      method: 'PATCH',
      headers: { Cookie: 'rationo_session=x; rationo_csrf=' + TOKEN, 'X-CSRF-Token': 'other' },
    });
    expect(res.status).toBe(403);
  });

  it('a session without the CSRF cookie is 403 (cookie trimmed or older login)', async () => {
    process.env.CSRF_MODE = 'enforce';
    const { app } = await buildApp();
    const res = await app.request('/api/planner/plans', {
      method: 'DELETE',
      headers: { Cookie: 'rationo_session=x', 'X-CSRF-Token': TOKEN },
    });
    expect(res.status).toBe(403);
  });

  it('GET is never checked', async () => {
    process.env.CSRF_MODE = 'enforce';
    const { app } = await buildApp();
    const res = await app.request('/api/planner/plans', {
      headers: { Cookie: 'rationo_session=x' },
    });
    expect(res.status).toBe(200);
  });

  it('a bearer caller (no cookie) is exempt', async () => {
    process.env.CSRF_MODE = 'enforce';
    const { app } = await buildApp(undefined, 'bearer');
    const res = await app.request('/api/planner/plans', {
      method: 'POST',
      headers: { Authorization: 'Bearer abc.def' },
    });
    expect(res.status).toBe(201);
  });

  it('login and logout are exempt (no session yet / clearing it)', async () => {
    process.env.CSRF_MODE = 'enforce';
    const { app } = await buildApp();
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { Cookie: 'rationo_session=x' },
    });
    const logout = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: 'rationo_session=x; rationo_csrf=' + TOKEN },
    });
    expect(login.status).toBe(200);
    expect(logout.status).toBe(200);
  });

  it('the mode defaults to enforce in production and off in development', async () => {
    delete process.env.CSRF_MODE;
    process.env.NODE_ENV = 'production';
    const { csrfMode } = await import('../middleware/csrf');
    expect(csrfMode()).toBe('enforce');

    process.env.NODE_ENV = 'development';
    expect(csrfMode()).toBe('off');
  });

  it('warn mode logs but lets the request through', async () => {
    process.env.CSRF_MODE = 'warn';
    const { app } = await buildApp();
    const res = await app.request('/api/planner/plans', {
      method: 'POST',
      headers: { Cookie: 'rationo_session=x' },
    });
    expect(res.status).toBe(201);
  });

  it('off mode disables the check entirely', async () => {
    process.env.CSRF_MODE = 'off';
    const { app } = await buildApp();
    const res = await app.request('/api/planner/plans', {
      method: 'POST',
      headers: { Cookie: 'rationo_session=x' },
    });
    expect(res.status).toBe(201);
  });

  it('the dev header (no cookie session) is not checked', async () => {
    process.env.CSRF_MODE = 'enforce';
    const { app } = await buildApp(undefined, 'dev');
    const res = await app.request('/api/planner/plans', {
      method: 'POST',
      headers: { 'X-User-Id': '00000000-0000-4000-a000-000000000001' },
    });
    expect(res.status).toBe(201);
  });

  it('tokensMatch compares the whole string, not a prefix', async () => {
    const { tokensMatch } = await import('../middleware/csrf');
    expect(tokensMatch('abc', 'abc')).toBe(true);
    expect(tokensMatch('abc', 'abd')).toBe(false);
    expect(tokensMatch('abc', 'abcd')).toBe(false);
    expect(tokensMatch(null, 'abc')).toBe(false);
    expect(tokensMatch('', '')).toBe(false);
  });
});
