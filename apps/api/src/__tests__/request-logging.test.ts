import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import { logger, pinoLogger } from '../middleware/logger.js';
import { errorHandler } from '../middleware/error.js';

function makeChildLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

describe('request logging (R-9.11)', () => {
  let child: ReturnType<typeof makeChildLogger>;

  beforeEach(() => {
    child = makeChildLogger();
    vi.spyOn(logger, 'child').mockReturnValue(child as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reuses a valid incoming X-Request-Id and returns it on the response', async () => {
    const app = new Hono();
    app.use('*', pinoLogger);
    app.use('*', async (c: any, next: any) => {
      c.set('userId', 'user-1');
      c.set('actor', 'agent:a1');
      await next();
    });
    app.get('/test', (c: any) => c.json({ ok: true }));

    const res = await app.request('/test', { headers: { 'X-Request-Id': 'req-123' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-request-id')).toBe('req-123');
    expect(logger.child).toHaveBeenCalledWith({ requestId: 'req-123' });

    const completion = child.info.mock.calls.find(([, msg]) => msg === 'request completed');
    expect(completion).toBeTruthy();
    expect(completion![0]).toMatchObject({
      method: 'GET',
      path: '/test',
      status: 200,
      userId: 'user-1',
      actor: 'agent:a1',
    });
    expect(typeof completion![0].durationMs).toBe('number');
  });

  it('generates a UUID when no request id is supplied or it is malformed', async () => {
    const app = new Hono();
    app.use('*', pinoLogger);
    app.get('/test', (c: any) => c.json({ ok: true }));

    const generated = await app.request('/test');
    expect(generated.headers.get('x-request-id')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    const malformed = await app.request('/test', { headers: { 'X-Request-Id': 'bad id!' } });
    expect(malformed.headers.get('x-request-id')).not.toBe('bad id!');
    expect(malformed.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('logs a 500 with request context, stack and X-Request-Id on the response', async () => {
    const app = new Hono();
    app.use('*', pinoLogger);
    app.use('*', async (c: any, next: any) => {
      c.set('userId', 'user-err');
      await next();
    });
    app.get('/boom', () => {
      throw new Error('boom');
    });
    app.onError(errorHandler);

    const res = await app.request('/boom', { headers: { 'X-Request-Id': 'req-err' } });
    expect(res.status).toBe(500);
    expect(res.headers.get('x-request-id')).toBe('req-err');

    const errorCall = child.error.mock.calls.find(([, msg]) => msg === 'Unhandled server error');
    expect(errorCall).toBeTruthy();
    expect(logger.child).toHaveBeenCalledWith({ requestId: 'req-err' });
    expect(errorCall![0]).toMatchObject({
      method: 'GET',
      path: '/boom',
      userId: 'user-err',
      message: 'boom',
    });
    expect(errorCall![0].err).toBeInstanceOf(Error);
    expect(String(errorCall![0].err.stack)).toContain('boom');

    const completion = child.info.mock.calls.find(([, msg]) => msg === 'request completed');
    expect(completion![0]).toMatchObject({ method: 'GET', path: '/boom', status: 500 });
  });

  it('hides the stack in production unless debug logging is on', async () => {
    const previousEnv = process.env.NODE_ENV;
    const previousLevel = process.env.LOG_LEVEL;
    try {
      process.env.NODE_ENV = 'production';
      process.env.LOG_LEVEL = 'info';
      const app = new Hono();
      app.use('*', pinoLogger);
      app.get('/boom', () => {
        throw new Error('prod-boom');
      });
      app.onError(errorHandler);

      await app.request('/boom');
      const prodCall = child.error.mock.calls.find(([, msg]) => msg === 'Unhandled server error');
      expect(prodCall).toBeTruthy();
      expect(prodCall![0].message).toBe('prod-boom');
      expect(prodCall![0].err).toBeUndefined();

      child.error.mockClear();
      process.env.LOG_LEVEL = 'debug';
      await app.request('/boom');
      const debugCall = child.error.mock.calls.find(([, msg]) => msg === 'Unhandled server error');
      expect(debugCall![0].err).toBeInstanceOf(Error);
    } finally {
      process.env.NODE_ENV = previousEnv;
      process.env.LOG_LEVEL = previousLevel;
    }
  });

  it('never logs credentials, cookies or request bodies', async () => {
    const app = new Hono();
    app.use('*', pinoLogger);
    app.post('/echo', async (c: any) => {
      await c.req.json();
      return c.json({ ok: true });
    });

    await app.request('/echo', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer super-secret-token',
        Cookie: 'rationo_session=secret-cookie',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password: 'hunter2', title: 'secret body' }),
    });

    const logged = JSON.stringify([...child.info.mock.calls, ...child.warn.mock.calls]);
    expect(logged).not.toContain('super-secret-token');
    expect(logged).not.toContain('secret-cookie');
    expect(logged).not.toContain('hunter2');
    expect(logged).not.toContain('secret body');
  });
});
