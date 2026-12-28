import { Hono } from 'hono';
import type { Context } from 'hono';
import type { CookieOptions } from 'hono/utils/cookie';
import { setCookie } from 'hono/cookie';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { AuthService } from '../services/auth.js';
import { requestLogger } from '../middleware/request-context.js';
import { isUntrustedPeer } from '../middleware/trust-proxy.js';
import {
  checkLoginThrottle,
  clearLoginThrottle,
  clientIp,
  loginThrottleKey,
  recordLoginFailure,
  throttleHeaders,
} from '../middleware/login-throttle.js';
import { currentSessionVersion, revokeUserSessions } from '../services/auth.js';
import {
  DEFAULT_SESSION_TTL_SECONDS,
  clearedCsrfCookie,
  clearedSessionCookie,
  cookieSecureFor,
  csrfCookie,
  issueCsrfToken,
  issueSessionToken,
  sessionCookie,
  verifySessionToken,
  CSRF_COOKIE,
  SESSION_COOKIE,
  readCookie,
} from '../services/session.js';

/**,
 * `/api/auth/*` — password login/logout for the browser UI.
 *
 * Mounted BEFORE the auth middleware in `index.ts`: login must be reachable
 * without a session, and the logout/session handlers do their own check.
 *
 * Failures are deliberately indistinguishable: a wrong password, an unknown
 * email and an account without a password all return the same 401 body, so the
 * endpoint leaks nothing about which emails exist. Credentials are never logged.
 */
const router = new Hono<{ Variables: { userId: string } }>();

const authService = new AuthService();

const loginSchema = z.object({
  email: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(1024),
});

const LOGIN_FAILED = 'Invalid email or password';

/**
 * Writes the session cookie the way Hono expects.
 *
 * Using `c.header('Set-Cookie', ...)` *before* the handler returns loses the
 * value when the handler then sets other response headers — Hono works on a
 * copy of the headers and only the `c.cookie()` API is carried back. That
 * silently dropped the cookie in a real browser while curl still saw it, so the
 * cookie goes through `c.cookie()` and the serialised string is split into the
 * cookie and its attributes once, here.
 */
function setSessionCookie(c: Context<{ Variables: { userId: string } }>, serialized: string): void {
  const parts = serialized.split(';').map((p) => p.trim());
  const pair = parts[0] ?? '';
  const attrs = parts.slice(1);
  const eq = pair.indexOf('=');
  const value = eq === -1 ? pair : pair.slice(eq + 1);
  const options: CookieOptions = {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: false,
  };
  for (const attr of attrs) {
    const eqIndex = attr.indexOf('=');
    const rawKey = eqIndex === -1 ? attr : attr.slice(0, eqIndex);
    const rawValue = eqIndex === -1 ? undefined : attr.slice(eqIndex + 1);
    const key = rawKey.trim().toLowerCase();
    if (key === 'max-age') options.maxAge = Number(rawValue);
    else if (key === 'path') options.path = rawValue?.trim() || '/';
    else if (key === 'httponly') options.httpOnly = true;
    else if (key === 'secure') options.secure = true;
    else if (key === 'samesite') {
      options.sameSite = (rawValue?.trim() || 'Lax') as CookieOptions['sameSite'];
    }
  }
  setCookie(c, SESSION_COOKIE, value, options);
}

/**
 * The CSRF companion cookie (R-7.5): readable by the page, echoed back in the
 * `X-CSRF-Token` header on mutations. Same attribute parsing as the session
 * cookie, minus HttpOnly — the web client has to read this one.
 */
function setCsrfCookie(c: Context<{ Variables: { userId: string } }>, serialized: string): void {
  const parts = serialized.split(';').map((p) => p.trim());
  const pair = parts[0] ?? '';
  const attrs = parts.slice(1);
  const eq = pair.indexOf('=');
  const value = eq === -1 ? pair : pair.slice(eq + 1);
  const options: CookieOptions = {
    path: '/',
    sameSite: 'Lax',
    secure: false,
  };
  for (const attr of attrs) {
    const eqIndex = attr.indexOf('=');
    const rawKey = eqIndex === -1 ? attr : attr.slice(0, eqIndex);
    const rawValue = eqIndex === -1 ? undefined : attr.slice(eqIndex + 1);
    const key = rawKey.trim().toLowerCase();
    if (key === 'max-age') options.maxAge = Number(rawValue);
    else if (key === 'path') options.path = rawValue?.trim() || '/';
    else if (key === 'secure') options.secure = true;
    else if (key === 'samesite') {
      options.sameSite = (rawValue?.trim() || 'Lax') as CookieOptions['sameSite'];
    }
  }
  setCookie(c, CSRF_COOKIE, value, options);
}

/** Session secret. Missing `AUTH_SECRET` means sessions cannot be trusted -> 503. */
function sessionSecret(): string | null {
  const secret = process.env.AUTH_SECRET;
  return secret && secret.length > 0 ? secret : null;
}

/**
 * The session cookie's `Secure` flag for this request. Note `c.req.header`, not
 * `c.header` — the latter is the *response* header accessor and always empty
 * here. TLS is decided from the forwarded protocol header first (behind nginx
 * the request reaches the API as plain http), then from the `Origin` the browser
 * sent, then from a configured public https URL.
 */
function isSecureRequest(c: Context): boolean {
  // Only the local proxy's X-Forwarded-Proto is believed; any other peer's
  // claim is dropped by the trust-proxy middleware (R-7.1).
  return cookieSecureFor({ header: (name) => c.req.header(name) }, !isUntrustedPeer(c));
}

/**
 * `POST /api/auth/login` — body `{ email, password }`.
 * On success sets the HttpOnly session cookie and returns the public user shape
 * (never the hash). On failure: 401 with a generic message.
 */
router.post('/login', zValidator('json', loginSchema), async (c) => {
  const log = requestLogger(c);
  const secret = sessionSecret();
  if (!secret) {
    log.error('AUTH_SECRET missing — refusing password login');
    return c.json({ success: false, error: 'Authentication is not configured' }, 503);
  }

  const { email, password } = c.req.valid('json');
  // Brute-force gate (R-7.3): a pair that failed too often is paused or
  // temporarily locked before the scrypt hash is even attempted. The key is
  // IP + email, so a real account cannot be hammered from one address and an
  // unknown email is counted identically — the limiter never reveals which.
  const ip = clientIp(c);
  const throttleKey = loginThrottleKey(ip, email);
  const gate = await checkLoginThrottle(throttleKey);
  if (!gate.allowed) {
    c.header('Cache-Control', 'no-store');
    for (const [name, value] of Object.entries(
      throttleHeaders(gate.retryAfterSeconds, gate.locked),
    )) {
      c.header(name, value);
    }
    log.warn(
      {
        email: email.trim().toLowerCase(),
        locked: gate.locked,
        retryAfterSeconds: gate.retryAfterSeconds,
      },
      'Password login throttled',
    );
    return c.json(
      {
        success: false,
        error: gate.locked
          ? 'Too many failed attempts. Try again later.'
          : 'Too many requests. Try again later.',
        retryAfterSeconds: gate.retryAfterSeconds,
      },
      429,
    );
  }

  const verified = await authService.verifyLogin(email, password);
  if (!verified) {
    const outcome = await recordLoginFailure(throttleKey);
    log.warn(
      {
        ip,
        email: email.trim().toLowerCase(),
        locked: outcome.locked,
        retryAfterSeconds: outcome.retryAfterSeconds,
      },
      'Password login failed',
    );
    if (outcome.retryAfterSeconds > 0) {
      for (const [name, value] of Object.entries(
        throttleHeaders(outcome.retryAfterSeconds, outcome.locked),
      )) {
        c.header(name, value);
      }
    }
    return c.json({ success: false, error: LOGIN_FAILED }, 401);
  }

  // A good password resets the pair's failure count and lock.
  await clearLoginThrottle(throttleKey);

  const { user, sessionVersion } = verified;
  const expiresAt = Math.floor(Date.now() / 1000) + DEFAULT_SESSION_TTL_SECONDS;
  const token = issueSessionToken({ userId: user.id, expiresAt, sessionVersion }, secret);
  const secure = isSecureRequest(c);
  setSessionCookie(c, sessionCookie(token, expiresAt, secure));
  // Rotate the CSRF token on every login so a token from an earlier session
  // is not silently reused (same lifetime as the session cookie).
  setCsrfCookie(c, csrfCookie(issueCsrfToken(), expiresAt, secure));
  // Login responses must never be cached by a proxy.
  c.header('Cache-Control', 'no-store');
  log.info({ userId: user.id }, 'Password login succeeded');
  return c.json({ success: true, data: { user } });
});

/**
 * `POST /api/auth/logout` — clears the cookie. Idempotent: no session, no 401.
 * Always reports success so the UI can just navigate to /login.
 */
router.post('/logout', async (c) => {
  const secret = sessionSecret();
  const token = secret ? readCookie(c.req.header('Cookie'), SESSION_COOKIE) : null;
  if (secret && token) {
    const claims = verifySessionToken(token, secret);
    if (claims) {
      // Server-side revocation (R-9.9): a copied cookie stops working too.
      // Best-effort: a DB hiccup must not make logout fail for the UI.
      await revokeUserSessions(claims.userId).catch((err) =>
        requestLogger(c).warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Logout revocation failed',
        ),
      );
    }
  }
  const secure = isSecureRequest(c);
  setSessionCookie(c, clearedSessionCookie(secure));
  setCsrfCookie(c, clearedCsrfCookie(secure));
  c.header('Cache-Control', 'no-store');
  return c.json({ success: true });
});

/**
 * `GET /api/auth/session` — who am I? The web UI calls this on load to decide
 * between the app shell and `/login`. 401 when the cookie is missing, forged or
 * expired (the body carries `expired: true` for a dead token so the UI can say
 * so instead of silently bouncing). Also clears the stale cookie.
 */
router.get('/session', async (c) => {
  const secret = sessionSecret();
  c.header('Cache-Control', 'no-store');
  if (!secret) {
    return c.json({ success: false, error: 'Authentication is not configured' }, 503);
  }

  const token = readCookie(c.req.header('Cookie'), SESSION_COOKIE);
  if (!token) {
    return c.json({ success: false, error: 'Not authenticated' }, 401);
  }

  const claims = verifySessionToken(token, secret);
  if (!claims) {
    setSessionCookie(c, clearedSessionCookie(isSecureRequest(c)));
    return c.json({ success: false, error: 'Session expired', expired: true }, 401);
  }

  const currentVersion = await currentSessionVersion(claims.userId);
  if (currentVersion === null || claims.sessionVersion !== currentVersion) {
    // User gone or session was revoked server-side (R-9.9).
    setSessionCookie(c, clearedSessionCookie(isSecureRequest(c)));
    return c.json({ success: false, error: 'Session expired', expired: true }, 401);
  }

  const user = await authService.findById(claims.userId);
  if (!user) {
    // The session is valid but the user row was deleted: treat as logged out.
    setSessionCookie(c, clearedSessionCookie(isSecureRequest(c)));
    return c.json({ success: false, error: 'Session expired', expired: true }, 401);
  }

  // A valid session without its CSRF companion (cookie jar trimmed, a login
  // from an older build) gets a fresh token here, so pages that load the
  // session first can still mutate. The token is not rotated on every GET.
  const hasCsrf = readCookie(c.req.header('Cookie'), CSRF_COOKIE);
  if (!hasCsrf) {
    setCsrfCookie(c, csrfCookie(issueCsrfToken(), claims.expiresAt, isSecureRequest(c)));
  }

  return c.json({
    success: true,
    data: { user, expiresAt: claims.expiresAt },
  });
});

export default router;
