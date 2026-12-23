import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { requestLogger } from './request-context.js';
import { CSRF_COOKIE, readCookie } from '../services/session.js';

/**
 * CSRF guard for session-cookie mutations (R-7.5).
 *
 * The session cookie (R-7.2) is HttpOnly and `SameSite=Lax`, which already
 * keeps it off cross-site POST/PATCH/DELETE. A token on top is the second lock
 * the backlog asks for — `SameSite` is a browser policy, not a guarantee every
 * browser or proxy configuration honours.
 *
 * How the token travels: the API sets a readable, non-HttpOnly cookie
 * `rationo_csrf` next to the session (same `Path=/`, `SameSite=Lax`, `Secure`
 * when the session is), and the web client echoes that value in the
 * `X-CSRF-Token` request header. A foreign page cannot read the cookie
 * (different origin) and cannot set the header (a custom header forces a
 * preflight that the CORS allow-list refuses), so it cannot forge a passing
 * request even if a browser sent the session.
 *
 * Who is checked:
 *   - a request authenticated by the session cookie — must present the matching
 *     header on unsafe methods (POST/PUT/PATCH/DELETE);
 *   - an agent bearer request — exempt (no cookie is involved, so no ambient
 *     authority to ride) and so are the public auth endpoints;
 *   - in dev-header mode there is no session cookie to protect — the check is
 *     inactive, same as the auth middleware's dev shortcut.
 *
 * Mode: `CSRF_MODE` = `enforce` (default in production: missing header -> 403),
 * `warn` (log only, for a rollout), `off`. A wrong token is always 403.
 */

export const CSRF_HEADER = 'x-csrf-token';

/** Methods that never change state; they are never CSRF-checked. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Paths that establish or clear the session and have no cookie to protect. */
const AUTH_PATHS = ['/api/auth/login', '/api/auth/logout'];

type Cookies = { read: (header: string | undefined, name: string) => string | null };

export type CsrfMode = 'enforce' | 'warn' | 'off';

/** Reads the configured mode; production defaults to `enforce`. */
export function csrfMode(): CsrfMode {
  const raw = (process.env.CSRF_MODE ?? '').trim().toLowerCase();
  if (raw === 'off' || raw === '0' || raw === 'false') return 'off';
  if (raw === 'warn') return 'warn';
  if (raw === 'enforce' || raw === '1' || raw === 'true') return 'enforce';
  return process.env.NODE_ENV === 'production' ? 'enforce' : 'off';
}

/** True for a request that mutates state (must carry a CSRF token). */
export function isUnsafeMethod(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

/**
 * Comparison of two tokens of arbitrary length without an early exit. Both
 * tokens come from the server, so this only avoids the timing shortcut of
 * `===`; the length is compared first because the values are fixed-length.
 */
export function tokensMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isAuthPath(path: string): boolean {
  return AUTH_PATHS.some((p) => path === p || path.startsWith(p + '/'));
}

interface CsrfContext {
  req: { method: string; path: string; header: (name: string) => string | undefined };
  get: (key: string) => unknown;
}

/**
 * The decision itself, separate from Hono so it can be unit-tested:
 * returns why a request must be rejected, or `null` when it passes.
 */
export function csrfVerdict(
  c: CsrfContext,
  deps: { mode?: CsrfMode; cookies: Cookies },
): string | null {
  const mode = deps.mode ?? csrfMode();
  if (mode === 'off') return null;
  const method = (c.req.header('X-HTTP-Method-Override') || c.req.method).toUpperCase();
  if (!isUnsafeMethod(method)) return null;
  // Only cookie sessions have ambient authority; bearer and dev header do not.
  if (c.get('authVia') !== 'session') return null;
  if (isAuthPath(c.req.path)) return null;

  const cookieToken = deps.cookies.read(c.req.header('Cookie'), CSRF_COOKIE);
  const headerToken = c.req.header(CSRF_HEADER);
  if (cookieToken && tokensMatch(headerToken, cookieToken)) return null;

  const reason = !cookieToken
    ? 'CSRF cookie missing'
    : !headerToken
      ? 'X-CSRF-Token header missing'
      : 'X-CSRF-Token does not match the CSRF cookie';

  if (mode === 'warn') {
    requestLogger(c).warn(
      { path: c.req.path, method: c.req.method, reason },
      'CSRF check would block',
    );
    return null;
  }
  return reason;
}

export const csrfProtection = createMiddleware(async (c, next) => {
  const verdict = csrfVerdict(c as unknown as CsrfContext, {
    cookies: { read: readCookie },
  });
  if (verdict) {
    requestLogger(c).warn(
      { path: c.req.path, method: c.req.method, reason: verdict },
      'CSRF check failed',
    );
    throw new HTTPException(403, { message: 'CSRF token missing or invalid' });
  }
  await next();
});
