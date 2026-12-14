import { createMiddleware } from 'hono/factory';

/**
 * Trust-proxy middleware (backlog R-7.1).
 *
 * On the VPS the API listens on 127.0.0.1 and the existing nginx (which holds
 * the certificate for the domain) forwards to it. nginx is therefore the only
 * entity allowed to say what the real client looked like — it does so with
 * `X-Forwarded-For` / `X-Forwarded-Proto` / `X-Forwarded-Host`.
 *
 * Those headers are client-supplied strings, so they are believed only when
 * the TCP peer is loopback (127.0.0.1 / ::1), i.e. the proxy on the same
 * machine. A request that arrives from anywhere else with forwarded headers
 * has them removed before any handler or middleware can read them: otherwise
 * a stranger could pick their own rate-limit bucket (the login limiter keys on
 * the forwarded address) or claim their cookie was set over https.
 *
 * `TRUST_PROXY=loopback` (the default) enables exactly that rule.
 * `TRUST_PROXY=off` disables it — used by LAN/dev setups where nothing sits in
 * front of the API and every forwarded header is a lie.
 *
 * It must be the first thing mounted: everything after it (logger, rate limit,
 * auth, session cookie flags) reads the headers through this filter.
 */

const FORWARDED_HEADERS = [
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-forwarded-port',
  'x-real-ip',
  'forwarded',
];

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** The resolved policy. Anything unrecognised falls back to the safe default. */
export function trustProxyMode(): 'loopback' | 'off' {
  const mode = (process.env.TRUST_PROXY ?? '').trim().toLowerCase();
  if (mode === 'off' || mode === '0' || mode === 'false') return 'off';
  return 'loopback';
}

/**
 * The peer address as Node's server saw it.
 *
 * @hono/node-server calls the fetch handler with the raw http.IncomingMessage
 * as its `env` argument, so the socket is normally at `env.socket`. The
 * `env.incoming` shape is accepted too, because that is what tests pass in.
 * Undefined when the adapter cannot tell — and an unknown peer is never trusted
 * unless the server itself says the request never left this machine.
 */
export function peerAddress(c: { env?: unknown }): string | undefined {
  const env = c.env as
    | { socket?: { remoteAddress?: string }; incoming?: { socket?: { remoteAddress?: string } } }
    | undefined;
  return env?.socket?.remoteAddress ?? env?.incoming?.socket?.remoteAddress;
}

/** True when the peer is not the local proxy and forwarded headers are distrusted. */
export function isUntrustedPeer(c: { env?: unknown }): boolean {
  if (trustProxyMode() === 'off') return false;
  const address = peerAddress(c);
  if (address) return !LOOPBACK.has(address);
  // The adapter exposed no socket: fall back to the server's own view of the
  // connection. Only a locally bound request is believed; "unknown" is not.
  const server = (
    c.env as { server?: { requestIP?: (r?: unknown) => { address?: string } | null } }
  )?.server;
  const ip = server?.requestIP?.();
  return !ip?.address || !LOOPBACK.has(ip.address);
}

export function trustProxy() {
  return createMiddleware(async (c, next) => {
    if (isUntrustedPeer(c)) {
      for (const name of FORWARDED_HEADERS) {
        if (c.req.header(name) !== undefined) c.req.raw.headers.delete(name);
      }
    }
    await next();
  });
}
