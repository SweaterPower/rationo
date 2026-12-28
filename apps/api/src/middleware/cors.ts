import { cors } from 'hono/cors';

/**
 * CORS allow-list (backlog R-7.4).
 *
 * The API is called from two kinds of browsers/procs:
 *
 * 1. The Rationo web UI — served same-origin behind nginx, so it needs no
 *    cross-origin grant at all in the supported deployment (docs/self-host.md).
 * 2. A cross-origin client — an agent console or MCP client served from another
 *    origin, listed in `CORS_ORIGINS` (comma-separated, exact match:
 *    scheme + host + port).
 *
 * The old default reflected *every* origin and allowed credentials, which is
 * why the web login cookie needed it. That is too broad once the API is public:
 * any page on the internet could make credentialed calls to a victim's browser.
 * So the rule is now:
 *
 * - `CORS_ORIGINS` set: only those origins are reflected; everything else gets
 *   no CORS headers at all (the browser blocks the read; the request still runs
 *   the auth check, which is the real gate for agents — a bearer token is not a
 *   cookie and cannot be replayed by a foreign page).
 * - `CORS_ORIGINS` unset: no cross-origin grant for browser credentials; a
 *   same-origin request needs no CORS headers and keeps working. Set
 *   `CORS_ORIGINS=*` explicitly to restore the old "reflect any origin" dev
 *   behaviour.
 *
 * `Authorization` and `Idempotency-Key`/`If-Match` are allowed request
 * headers so an allow-listed console can send the bearer; `X-CSRF-Token` is
 * allowed for cookie-authenticated mutations (R-7.5); `credentials` stays
 * on for the cookie flow when an origin is allowed.
 */

/** Parses the allow-list into exact origins; `*` means "reflect any". */
export function parseAllowedOrigins(raw: string | undefined): {
  allowAny: boolean;
  origins: string[];
} {
  const origins = (raw ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return { allowAny: origins.includes('*'), origins: origins.filter((o) => o !== '*') };
}

/** True when this Origin may receive CORS headers. An absent Origin is not a CORS request. */
export function isOriginAllowed(origin: string | undefined, raw: string | undefined): boolean {
  const { allowAny, origins } = parseAllowedOrigins(raw);
  if (!origin) return false;
  if (allowAny) return true;
  return origins.includes(origin);
}

export function corsAllowlist(raw: string | undefined = process.env.CORS_ORIGINS) {
  return cors({
    origin: (origin) => (isOriginAllowed(origin, raw) ? origin : null),
    credentials: true,
    allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'If-Match', 'X-CSRF-Token'],
  });
}
