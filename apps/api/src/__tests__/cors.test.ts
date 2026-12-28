import { describe, it, expect, afterEach } from 'vitest';
import { Hono } from 'hono';
import { corsAllowlist, isOriginAllowed, parseAllowedOrigins } from '../middleware/cors';

/**
 * CORS allow-list (R-7.4). The API is public now, so a random page on the
 * internet must not receive credentialed CORS headers; an agent console served
 * from another origin must — it names its origin in CORS_ORIGINS.
 */
describe('CORS allow-list', () => {
  const saved = process.env.CORS_ORIGINS;
  afterEach(() => {
    if (saved === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = saved;
  });

  it('parses a comma-separated list and a wildcard', () => {
    expect(parseAllowedOrigins('https://a.example, https://b.example')).toEqual({
      allowAny: false,
      origins: ['https://a.example', 'https://b.example'],
    });
    expect(parseAllowedOrigins('*')).toEqual({ allowAny: true, origins: [] });
    expect(parseAllowedOrigins(undefined)).toEqual({ allowAny: false, origins: [] });
  });

  it('allows only exact listed origins', () => {
    const list = 'https://a.example, http://localhost:3100';
    expect(isOriginAllowed('https://a.example', list)).toBe(true);
    expect(isOriginAllowed('http://localhost:3100', list)).toBe(true);
    // A lookalike with a different scheme, port or suffix is not the same origin.
    expect(isOriginAllowed('http://a.example', list)).toBe(false);
    expect(isOriginAllowed('https://a.example:444', list)).toBe(false);
    expect(isOriginAllowed('https://b.example', list)).toBe(false);
    expect(isOriginAllowed('https://a.example.evil.test', list)).toBe(false);
    // An absent Origin is not a CORS request and never gets headers.
    expect(isOriginAllowed(undefined, list)).toBe(false);
    expect(isOriginAllowed(undefined, '*')).toBe(false);
  });

  it('unset list means no cross-origin grant (unlike the old reflect-any)', () => {
    expect(isOriginAllowed('https://evil.example', undefined)).toBe(false);
    expect(isOriginAllowed('http://localhost:3000', '')).toBe(false);
  });

  it('a listed origin gets reflected headers on a preflight, with credentials', async () => {
    process.env.CORS_ORIGINS = 'https://agent.example';
    const app = new Hono();
    app.use('*', corsAllowlist());
    app.get('/api/health', (c) => c.json({ status: 'ok' }));

    const res = await app.request('/api/health', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://agent.example',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization, idempotency-key, if-match, x-csrf-token',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://agent.example');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    const allowHeaders = res.headers.get('Access-Control-Allow-Headers')?.toLowerCase() ?? '';
    expect(allowHeaders).toContain('authorization');
    // Cookie-authenticated mutations need X-CSRF-Token (R-7.5, R-10.1).
    expect(allowHeaders).toContain('x-csrf-token');
  });

  it('an unlisted origin gets no CORS headers, but the request still runs', async () => {
    process.env.CORS_ORIGINS = 'https://agent.example';
    const app = new Hono();
    app.use('*', corsAllowlist());
    app.get('/api/health', (c) => c.json({ status: 'ok' }));

    const res = await app.request('/api/health', { headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(200);
    // Without Allow-Origin the browser refuses to expose the response, whatever
    // else the response carries: this is what stops a foreign page reading it.
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('wildcard opts back into reflecting any origin', async () => {
    process.env.CORS_ORIGINS = '*';
    const app = new Hono();
    app.use('*', corsAllowlist());
    app.get('/api/health', (c) => c.json({ status: 'ok' }));

    const res = await app.request('/api/health', { headers: { Origin: 'http://localhost:3100' } });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3100');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true');
  });
});
