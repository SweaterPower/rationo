import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';

// Mock the logger to avoid pino-pretty transport issues
vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => {
    await next();
  }),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

// In-memory stand-in for the database. The auth route + middleware only need
// "look a user up by email" and "look a user up by id", so a tiny fake keeps
// these tests about cookies and sessions rather than about Drizzle.
const state: {
  users: Array<{
    id: string;
    email: string;
    name: string | null;
    passwordHash: string;
    sessionVersion?: number;
  }>;
} = {
  users: [],
};

// The fake `eq()` builds a condition object this fake can read directly, so the
// test does not depend on Drizzle's internal SQL shape.
function fakeEq(column: any, value: string) {
  return { __eq: column?.name ?? column, value };
}
function matchCondition(cond: any, user: any): boolean {
  if (!cond || cond.__eq === undefined) return false;
  return cond.__eq === 'id' ? user.id === cond.value : user.email === cond.value;
}

vi.mock('@rationo/database', () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: (cond: any) => Promise.resolve(state.users.filter((u) => matchCondition(cond, u))),
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: (cond: any) => {
          const matched = state.users.filter((u) => matchCondition(cond, u));
          for (const user of matched) Object.assign(user, values);
          return {
            returning: async () =>
              matched.map((u) => ({ id: u.id, sessionVersion: u.sessionVersion ?? 0 })),
          };
        },
      }),
    }),
  }),
  users: {
    id: { name: 'id' },
    email: { name: 'email' },
    name: { name: 'name' },
    passwordHash: { name: 'passwordHash' },
    sessionVersion: { name: 'sessionVersion' },
    updatedAt: { name: 'updatedAt' },
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: (column: any, value: string) => fakeEq(column, value),
}));

const SECRET = 'test-auth-secret';
const PASSWORD = 'correct horse battery staple';

/** Builds an app with the real auth route + middleware, mirroring index.ts. */
async function buildApp() {
  const { authMiddleware } = await import('../middleware/auth');
  const authRoutes = (await import('../routes/auth')).default;
  const app = new Hono<{ Variables: { userId: string; actor: string } }>();
  app.route('/api/auth', authRoutes);
  app.use('/api/*', authMiddleware);
  app.get('/api/profile', (c) => c.json({ success: true, data: { userId: c.get('userId') } }));
  return app;
}

/** Seeds one user with a real scrypt hash, plus a user without a password. */
async function seedUser(id = '11111111-1111-4111-8111-111111111111') {
  const { hashPassword } = await import('../services/password');
  state.users = [
    {
      id,
      email: 'owner@example.com',
      name: 'Owner',
      passwordHash: await hashPassword(PASSWORD),
      sessionVersion: 0,
    },
    // A user without a password must never be able to log in.
    {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'nopass@example.com',
      name: null,
      passwordHash: '',
      sessionVersion: 0,
    },
  ];
  return id;
}

/** Pulls one attribute out of a Set-Cookie header. */
function cookieAttr(setCookie: string, name: string): string | undefined {
  return setCookie
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.toLowerCase().startsWith(name.toLowerCase()));
}

/** Returns just the `name=value` pair so it can be sent back as a Cookie. */
function cookiePair(setCookie: string): string {
  return setCookie.split(';')[0]!;
}

describe('password login (R-7.2)', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = SECRET;
    process.env.AUTH_MODE = 'password';
    delete process.env.SESSION_COOKIE_SECURE;
  });

  afterEach(() => {
    delete process.env.NODE_ENV;
    delete process.env.AUTH_SECRET;
    delete process.env.AUTH_MODE;
    delete process.env.SESSION_COOKIE_SECURE;
    state.users = [];
  });

  it('logs in with the right password and sets an HttpOnly, SameSite cookie', async () => {
    await seedUser();
    const app = await buildApp();

    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.user.email).toBe('owner@example.com');
    // The hash must never travel to the browser.
    expect(JSON.stringify(body)).not.toContain('scrypt$');

    const setCookie = res.headers.get('Set-Cookie')!;
    expect(setCookie).toBeTruthy();
    expect(cookiePair(setCookie)).toMatch(/^rationo_session=[^;]+$/);
    expect(cookieAttr(setCookie, 'HttpOnly')).toBeTruthy();
    expect(cookieAttr(setCookie, 'SameSite')).toMatch(/samesite=lax/i);
    // Plain http in tests: Secure is opt-in through X-Forwarded-Proto.
    expect(setCookie).not.toMatch(/;\s*Secure/i);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('rejects the wrong password with a generic 401 and no cookie', async () => {
    await seedUser();
    const app = await buildApp();

    const wrong = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'nope' }),
    });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('Set-Cookie')).toBeNull();
    const wrongBody = (await wrong.json()) as any;
    expect(wrongBody.success).toBe(false);

    // Unknown email must be indistinguishable from a wrong password.
    const unknown = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ghost@example.com', password: PASSWORD }),
    });
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual(wrongBody);
  });

  it('rejects a user that has no password set', async () => {
    await seedUser();
    const app = await buildApp();

    const empty = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nopass@example.com', password: '' }),
    });
    // Empty password fails validation before any lookup.
    expect(empty.status).toBe(400);

    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nopass@example.com', password: 'anything' }),
    });
    expect(res.status).toBe(401);
  });

  it('accepts the session cookie on protected routes', async () => {
    const userId = await seedUser();
    const app = await buildApp();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    const cookie = cookiePair(loginRes.headers.get('Set-Cookie')!);

    const res = await app.request('/api/profile', { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.userId).toBe(userId);
  });

  it('rejects X-User-Id in password mode even outside production', async () => {
    await seedUser();
    const app = await buildApp();

    const res = await app.request('/api/profile', {
      headers: { 'X-User-Id': '11111111-1111-4111-8111-111111111111' },
    });
    expect(res.status).toBe(401);
  });

  it('rejects a tampered session cookie', async () => {
    await seedUser();
    const app = await buildApp();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    const token = cookiePair(loginRes.headers.get('Set-Cookie')!).split('=')[1]!;
    const dot = token.indexOf('.');
    const payload = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    claims.sid = '22222222-2222-4222-8222-222222222222';
    const forged = Buffer.from(JSON.stringify(claims)).toString('base64url') + '.' + sig;

    const res = await app.request('/api/profile', {
      headers: { Cookie: 'rationo_session=' + forged },
    });
    expect(res.status).toBe(401);
  });

  it('treats an expired session as logged out and tells the UI it expired', async () => {
    const userId = await seedUser();
    const { issueSessionToken, SESSION_COOKIE } = await import('../services/session');
    const app = await buildApp();

    // Expiry far enough in the past that the 60 s clock tolerance is irrelevant.
    const expiredAt = Math.floor(Date.now() / 1000) - 3600;
    const token = issueSessionToken({ userId, expiresAt: expiredAt }, SECRET);

    const res = await app.request('/api/auth/session', {
      headers: { Cookie: SESSION_COOKIE + '=' + token },
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as any;
    expect(body.expired).toBe(true);
    // The stale cookie is cleared on the way out.
    expect(res.headers.get('Set-Cookie')).toMatch(/Max-Age=0/);

    // Protected routes refuse it too.
    const protectedRes = await app.request('/api/profile', {
      headers: { Cookie: SESSION_COOKIE + '=' + token },
    });
    expect(protectedRes.status).toBe(401);
  });

  it('logs out by clearing the cookie', async () => {
    await seedUser();
    const app = await buildApp();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    const cookie = cookiePair(loginRes.headers.get('Set-Cookie')!);

    const out = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(out.status).toBe(200);
    const cleared = out.headers.get('Set-Cookie')!;
    // Max-Age=0 plus an empty value is what actually deletes it in the browser.
    expect(cleared).toMatch(/^rationo_session=;/);
    expect(cookieAttr(cleared, 'Max-Age')).toBe('Max-Age=0');
    expect(cookieAttr(cleared, 'HttpOnly')).toBeTruthy();

    // Logout is idempotent: calling it with no cookie is still 200.
    const twice = await app.request('/api/auth/logout', { method: 'POST' });
    expect(twice.status).toBe(200);
  });

  it('reports the current user from a valid session', async () => {
    const userId = await seedUser();
    const app = await buildApp();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    const cookie = cookiePair(loginRes.headers.get('Set-Cookie')!);
    const res = await app.request('/api/auth/session', { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.user.id).toBe(userId);
    expect(body.data.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('marks the cookie Secure behind TLS, and honours the explicit opt-out', async () => {
    await seedUser();
    const app = await buildApp();

    // nginx is the local proxy: only its forwarded proto is believed (R-7.1),
    // so the request is made with a loopback peer.
    const res = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
        },
        body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
      },
      { socket: { remoteAddress: '127.0.0.1' } },
    );
    expect(res.headers.get('Set-Cookie')).toMatch(/;\s*Secure/i);

    // The same header from a stranger is a claim, not TLS: no Secure, and no
    // cookie that would be silently dropped on the plain-http LAN.
    const spoofed = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
        },
        body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
      },
      { socket: { remoteAddress: '203.0.113.9' } },
    );
    expect(spoofed.headers.get('Set-Cookie')).not.toMatch(/;\s*Secure/i);

    // An explicit opt-out wins (plain-http LAN development).
    process.env.SESSION_COOKIE_SECURE = '0';
    const res2 = await app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    expect(res2.headers.get('Set-Cookie')).not.toMatch(/;\s*Secure/i);
  });

  it('answers a cross-site preflight with an explicit origin and credentials', async () => {
    const { cors } = await import('hono/cors');
    const authRoutes = (await import('../routes/auth')).default;
    // The real stack mounts cors() globally; this app mirrors that so the
    // browser rule (no wildcard when credentials are allowed) is exercised.
    const withCors = new Hono();
    withCors.use('*', cors({ origin: (origin) => origin ?? '*', credentials: true }));
    withCors.route('/api/auth', authRoutes);
    const res = await withCors.request('/api/auth/login', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true');
  });

  it('refuses to log in when AUTH_SECRET is missing', async () => {
    await seedUser();
    delete process.env.AUTH_SECRET;
    const app = await buildApp();

    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    expect(res.status).toBe(503);
    expect(res.headers.get('Set-Cookie')).toBeNull();
  });

  it('rate-limits and temporarily locks a pair after repeated failures, then resets on success (R-7.3)', async () => {
    await seedUser();
    const { loginThrottle } = await import('../middleware/login-throttle');
    loginThrottle.reset();
    const app = await buildApp();
    const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' };
    const attempt = (password: string) =>
      app.request('/api/auth/login', {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: 'owner@example.com', password }),
      });

    // Free attempts answer the generic 401 — indistinguishable from an unknown email.
    for (let i = 0; i < 3; i++) {
      const res = await attempt('wrong-' + i);
      expect(res.status).toBe(401);
      expect((await res.json()) as any).toEqual({
        success: false,
        error: 'Invalid email or password',
      });
    }
    // From the fourth attempt the pair is paused: 429 before the password is even checked.
    const paused = await attempt('wrong-3');
    expect(paused.status).toBe(429);
    expect(paused.headers.get('Retry-After')).toBe('1');
    expect(paused.headers.get('X-Login-Throttle')).toBe('paused');
    expect(paused.headers.get('Cache-Control')).toBe('no-store');
    // Even the right password is refused while the pause is on.
    const rightWhilePaused = await attempt(PASSWORD);
    expect(rightWhilePaused.status).toBe(429);

    // After the lock threshold the pair is temporarily locked.
    for (let i = 0; i < 3; i++) loginThrottle.recordFailure('203.0.113.9\u0000owner@example.com');
    const locked = await attempt(PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.headers.get('X-Login-Throttle')).toBe('locked');
    expect(Number(locked.headers.get('Retry-After'))).toBeGreaterThan(60);
    const lockedBody = (await locked.json()) as any;
    expect(lockedBody.error).toMatch(/Too many failed attempts/);

    // A successful login (while the pair is still allowed) resets the counter.
    loginThrottle.reset();
    for (let i = 0; i < 2; i++) expect((await attempt('wrong')).status).toBe(401);
    const ok = await attempt(PASSWORD);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Set-Cookie')).toBeTruthy();
    expect(loginThrottle.failuresFor('203.0.113.9\u0000owner@example.com')).toBe(0);
    // With the history cleared the free attempts are available again.
    expect((await attempt('wrong')).status).toBe(401);
  });

  it('sets the readable CSRF cookie at login and clears it at logout (R-7.5)', async () => {
    await seedUser();
    const app = await buildApp();

    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    expect(login.status).toBe(200);
    const cookies = login.headers.getSetCookie();
    const csrf = cookies.find((c) => c.startsWith('rationo_csrf='));
    expect(csrf).toBeDefined();
    // Readable by the page (no HttpOnly), same Lax protection as the session.
    expect(csrf).not.toMatch(/HttpOnly/i);
    expect(csrf).toMatch(/SameSite=Lax/i);
    expect(csrf).toMatch(/Path=\//);
    const token = csrf!.split(';')[0]!.split('=')[1]!;
    expect(token.length).toBeGreaterThanOrEqual(32);

    const logout = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: 'rationo_csrf=' + token, 'X-CSRF-Token': token },
    });
    expect(logout.status).toBe(200);
    const cleared = logout.headers.getSetCookie().find((c) => c.startsWith('rationo_csrf='));
    expect(cleared).toBeDefined();
    expect(cleared).toMatch(/Max-Age=0/i);
  });

  it('a cookie-session mutation without the CSRF header is 403 when CSRF is enforced', async () => {
    await seedUser();
    const savedCsrf = process.env.CSRF_MODE;
    process.env.CSRF_MODE = 'enforce';
    try {
      const { authMiddleware } = await import('../middleware/auth');
      const { csrfProtection } = await import('../middleware/csrf');
      const authRoutes = (await import('../routes/auth')).default;
      const { errorHandler } = await import('../middleware/error');
      const app = new Hono<{ Variables: { userId: string; actor: string; authVia: string } }>();
      app.route('/api/auth', authRoutes);
      app.use('/api/*', authMiddleware);
      app.use('/api/*', csrfProtection);
      app.onError(errorHandler);
      app.post('/api/planner/plans', (c) => c.json({ success: true }, 201));

      const login = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
      });
      const setCookies = login.headers.getSetCookie();
      const session = setCookies.find((c) => c.startsWith('rationo_session='))!.split(';')[0]!;
      const csrfPair = setCookies.find((c) => c.startsWith('rationo_csrf='))!.split(';')[0]!;
      const csrfToken = csrfPair.split('=')[1]!;
      const cookie = session + '; ' + csrfPair;

      const blocked = await app.request('/api/planner/plans', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(blocked.status).toBe(403);
      expect(((await blocked.json()) as any).error).toBe('CSRF token missing or invalid');

      const allowed = await app.request('/api/planner/plans', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(allowed.status).toBe(201);
    } finally {
      if (savedCsrf === undefined) delete process.env.CSRF_MODE;
      else process.env.CSRF_MODE = savedCsrf;
    }
  });

  it('revokes the session server-side on logout (R-9.9)', async () => {
    await seedUser();
    const app = await buildApp();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    const cookie = cookiePair(loginRes.headers.get('Set-Cookie')!);

    // The cookie still works before logout.
    expect((await app.request('/api/profile', { headers: { Cookie: cookie } })).status).toBe(200);

    const out = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(out.status).toBe(200);

    // Even a copied cookie is dead afterwards.
    expect((await app.request('/api/profile', { headers: { Cookie: cookie } })).status).toBe(401);
    expect((await app.request('/api/auth/session', { headers: { Cookie: cookie } })).status).toBe(
      401,
    );

    // A fresh login works again.
    const relogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    expect(relogin.status).toBe(200);
  });

  it('revokes old sessions when the password changes (R-9.9)', async () => {
    const userId = await seedUser();
    const app = await buildApp();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    const cookie = cookiePair(loginRes.headers.get('Set-Cookie')!);

    const { AuthService } = await import('../services/auth');
    await new AuthService().setPassword(userId, 'a brand new strong password');

    expect((await app.request('/api/profile', { headers: { Cookie: cookie } })).status).toBe(401);

    const oldPass = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    expect(oldPass.status).toBe(401);

    const newPass = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'a brand new strong password' }),
    });
    expect(newPass.status).toBe(200);
  });
});
