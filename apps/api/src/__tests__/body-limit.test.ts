import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { MAX_BODY_BYTES, requestBodyLimit } from '../middleware/body-limit.js';

function appWithLimit() {
  const app = new Hono();
  app.use('*', requestBodyLimit());
  app.post('/echo', async (c) => {
    const body = await c.req.text();
    return c.json({ success: true, length: body.length });
  });
  return app;
}

describe('request body limit (R-9.7)', () => {
  it('rejects a declared body over the limit with the JSON 413 envelope', async () => {
    const app = appWithLimit();
    const body = JSON.stringify({ data: 'x'.repeat(MAX_BODY_BYTES) });
    const res = await app.request('/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      success: false,
      error: 'Request body too large (max 100KB)',
    });
  });

  it('rejects a chunked/streamed body without Content-Length', async () => {
    const app = appWithLimit();
    const chunk = new Uint8Array(64 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.close();
      },
    });
    const request = new Request('http://localhost/echo', {
      method: 'POST',
      body: stream,
      headers: { 'Content-Type': 'application/json' },
      duplex: 'half',
    } as RequestInit);
    // No Content-Length header on a streamed request.
    expect(request.headers.has('content-length')).toBe(false);
    const res = await app.fetch(request);
    expect(res.status).toBe(413);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
  });

  it('lets a small body through untouched', async () => {
    const app = appWithLimit();
    const res = await app.request('/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hello: 'world' }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as any).toEqual({ success: true, length: 17 });
  });
});
