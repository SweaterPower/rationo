import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import { trustProxy, isUntrustedPeer } from '../middleware/trust-proxy';

/**
 * R-7.1: X-Forwarded-* is believed only from the local proxy (loopback peer),
 * which is what nginx is on the VPS. Everything else has its claim stripped
 * before the rate limiter or the session cookie logic could read it.
 *
 * Two ways the peer reaches the filter, both covered below:
 *  - @hono/node-server passes the raw http.IncomingMessage as the fetch
 *    handler's `env`; its socket carries the address (`env.socket`);
 *  - some adapters only expose `env.server.requestIP()`.
 */
function buildApp() {
  const app = new Hono();
  app.use('*', trustProxy());
  app.get('/probe', (c) =>
    c.json({
      for: c.req.header('X-Forwarded-For') ?? null,
      proto: c.req.header('X-Forwarded-Proto') ?? null,
      host: c.req.header('X-Forwarded-Host') ?? null,
      realIp: c.req.header('X-Real-IP') ?? null,
    }),
  );
  return app;
}

const socket = (address: string) => ({ socket: { remoteAddress: address } });
const remoteIp = (address: string) => ({ server: { requestIP: () => ({ address }) } });

const spoof = {
  'X-Forwarded-For': '1.2.3.4',
  'X-Forwarded-Proto': 'https',
  'X-Forwarded-Host': 'evil.example',
  'X-Real-IP': '1.2.3.4',
};

const STRIPPED = { for: null, proto: null, host: null, realIp: null };
const KEPT = { for: '1.2.3.4', proto: 'https', host: 'evil.example', realIp: '1.2.3.4' };

describe('trust-proxy (R-7.1)', () => {
  const original = process.env.TRUST_PROXY;

  beforeEach(() => {
    delete process.env.TRUST_PROXY;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = original;
  });

  it('believes forwarded headers from the loopback proxy socket', async () => {
    const res = await buildApp().request('/probe', { headers: spoof }, socket('127.0.0.1'));
    expect(await res.json()).toEqual(KEPT);
  });

  it('believes them from an IPv6 loopback socket and the IPv4-mapped form', async () => {
    for (const peer of ['::1', '::ffff:127.0.0.1']) {
      const res = await buildApp().request('/probe', { headers: spoof }, socket(peer));
      expect(((await res.json()) as { proto: string | null }).proto).toBe('https');
    }
  });

  it.each(['10.0.0.7', '203.0.113.9', '::ffff:10.0.0.7'])(
    'strips forwarded headers from a non-loopback socket (%s)',
    async (peer) => {
      const res = await buildApp().request('/probe', { headers: spoof }, socket(peer));
      expect(await res.json()).toEqual(STRIPPED);
    },
  );

  it('strips them when the peer address is unknown', async () => {
    const res = await buildApp().request('/probe', { headers: spoof }, {});
    expect(await res.json()).toEqual(STRIPPED);
  });

  it('uses server.requestIP() when the adapter exposes no socket', async () => {
    const local = await buildApp().request('/probe', { headers: spoof }, remoteIp('127.0.0.1'));
    expect(await local.json()).toEqual(KEPT);
    const remote = await buildApp().request('/probe', { headers: spoof }, remoteIp('198.51.100.7'));
    expect(await remote.json()).toEqual(STRIPPED);
  });

  it('TRUST_PROXY=off keeps every header (nothing in front, LAN/dev)', async () => {
    process.env.TRUST_PROXY = 'off';
    const res = await buildApp().request('/probe', { headers: spoof }, socket('10.0.0.7'));
    expect(await res.json()).toEqual(KEPT);
  });

  it('an unrecognised TRUST_PROXY value falls back to loopback', async () => {
    process.env.TRUST_PROXY = 'everyone';
    const res = await buildApp().request('/probe', { headers: spoof }, socket('203.0.113.9'));
    expect(await res.json()).toEqual(STRIPPED);
  });

  it('reports the peer as untrusted exactly outside loopback', () => {
    expect(isUntrustedPeer({ env: socket('127.0.0.1') })).toBe(false);
    expect(isUntrustedPeer({ env: socket('198.51.100.1') })).toBe(true);
    expect(isUntrustedPeer({ env: {} })).toBe(true);
  });
});
