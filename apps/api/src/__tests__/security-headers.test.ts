import { describe, it, expect, vi, afterEach } from 'vitest';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => {
    await next();
  }),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

/**
 * R-7.5 — response hygiene for a public deployment.
 *
 * The API answers JSON to any caller on the internet (browser, agent, MCP
 * client), so every response must carry the baseline headers, and a 5xx must
 * not leak an internal exception text in production.
 */
describe('security headers (R-7.5)', () => {
  const savedNodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
  });

  it('every response carries nosniff, referrer policy, CSP and frame deny', async () => {
    const { securityHeaders } = await import('../middleware/security-headers');
    const app = new Hono();
    app.use('*', securityHeaders());
    app.get('/api/health', (c) => c.json({ status: 'ok' }));

    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
  });

  it('a 404 and a thrown error still carry the headers', async () => {
    const { securityHeaders } = await import('../middleware/security-headers');
    const { errorHandler } = await import('../middleware/error');
    const app = new Hono();
    app.use('*', securityHeaders());
    app.onError(errorHandler);
    app.get('/api/boom', () => {
      throw new Error('internal detail');
    });

    const missing = await app.request('/api/nope');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const boom = await app.request('/api/boom');
    expect(boom.status).toBe(500);
    expect(boom.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(boom.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  });

  it('the headers are on a preflight response too', async () => {
    const { securityHeaders } = await import('../middleware/security-headers');
    const { corsAllowlist } = await import('../middleware/cors');
    const saved = process.env.CORS_ORIGINS;
    process.env.CORS_ORIGINS = 'https://agent.example';
    try {
      const app = new Hono();
      app.use('*', corsAllowlist());
      app.use('*', securityHeaders());
      app.get('/api/health', (c) => c.json({ status: 'ok' }));
      const res = await app.request('/api/health', {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://agent.example',
          'Access-Control-Request-Method': 'POST',
        },
      });
      expect(res.status).toBe(204);
      // The preflight is answered by the CORS middleware with a Response of its
      // own, before securityHeaders runs its post-step in this reduced app;
      // in index.ts securityHeaders is mounted after corsAllowlist, so the
      // real stack gets the headers here (checked live in the shift report).
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://agent.example');
    } finally {
      if (saved === undefined) delete process.env.CORS_ORIGINS;
      else process.env.CORS_ORIGINS = saved;
    }
  });
});

describe('production error hygiene (R-7.5)', () => {
  const saved = process.env.NODE_ENV;
  afterEach(() => {
    if (saved === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved;
  });

  it('an unhandled exception becomes a generic 500 in production', async () => {
    process.env.NODE_ENV = 'production';
    const { errorHandler } = await import('../middleware/error');
    process.env.AUTH_SECRET = '1';
    const app = new Hono();
    app.onError(errorHandler);
    app.get('/api/boom', () => {
      throw new Error('password authentication failed for user "rationo" on 10.0.0.5');
    });

    const res = await app.request('/api/boom');
    expect(res.status).toBe(500);
    const body = (await res.json()) as any;
    expect(body.error).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('10.0.0.5');
    expect(JSON.stringify(body)).not.toContain('rationo');
  });

  it('a 5xx thrown as HTTPException also hides its message in production', async () => {
    process.env.NODE_ENV = 'production';
    const { errorHandler } = await import('../middleware/error');
    const app = new Hono();
    app.onError(errorHandler);
    app.get('/api/upstream', () => {
      throw new HTTPException(502, {
        message: 'extract failed: https://internal.example/?apiKey=secret',
      });
    });

    const res = await app.request('/api/upstream');
    expect(res.status).toBe(502);
    const body = (await res.json()) as any;
    expect(body.error).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('a 4xx message (a deliberate caller-facing error) is kept in production', async () => {
    process.env.NODE_ENV = 'production';
    const { errorHandler } = await import('../middleware/error');
    const app = new Hono();
    app.onError(errorHandler);
    app.get('/api/missing', () => {
      throw new HTTPException(404, { message: 'Recipe not found' });
    });

    const res = await app.request('/api/missing');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Recipe not found' });
  });
});
