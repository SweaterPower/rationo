/**
 * Browser sessions — HttpOnly cookie carrying a signed, expiring token.
 *
 * Shape mirrors the agent bearer (`middleware/agent-token.ts`): HMAC-SHA256 over
 * a compact payload, keyed with `AUTH_SECRET`, so no new dependency and no new
 * environment variable. That is deliberately *not* an agent token — the payload
 * carries `sub:<userId>` and `exp` only, so a stolen cookie can never be replayed
 * as an `Authorization: Bearer` (the agent verifier requires `sub:agent:*` and
 * `act`), and an agent token can never be dropped into the cookie.
 *
 * Cookie attributes (`docs/architecture.md` §10): `HttpOnly` always — browser JS
 * never sees it; `SameSite=Lax` — blocks cross-site POSTs (CSRF baseline);
 * `Secure` whenever the deployment is served over TLS (auto-detected behind the
 * reverse proxy, or forced with `SESSION_COOKIE_SECURE=1`; opt out on plain
 * `http://localhost` with `SESSION_COOKIE_SECURE=0`).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Cookie name. Prefixed so it cannot collide with anything else on the host. */
export const SESSION_COOKIE = 'rationo_session';

/**
 * CSRF cookie (R-7.5). Readable by the page on purpose: the web client echoes
 * it in the `X-CSRF-Token` header on mutating requests. It is NOT a secret on
 * its own — it only proves the request came from a page on this origin, which
 * is what a foreign site cannot do. It carries no user data and is not signed.
 */
export const CSRF_COOKIE = 'rationo_csrf';

/** 32 random bytes, URL-safe — enough entropy that guessing is not a threat. */
export function issueCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Serialises the CSRF cookie: readable (`HttpOnly` absent), Lax, Secure with TLS. */
export function csrfCookie(token: string, expiresAt: number, secure: boolean): string {
  const maxAge = Math.max(0, expiresAt - Math.floor(Date.now() / 1000));
  return [
    CSRF_COOKIE + '=' + token,
    'Max-Age=' + maxAge,
    'Path=/',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Serialises the cookie that clears the CSRF token (logout). */
export function clearedCsrfCookie(secure: boolean): string {
  return [
    CSRF_COOKIE + '=',
    'Max-Age=0',
    'Path=/',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Default session lifetime: 2 weeks. */
export const DEFAULT_SESSION_TTL_SECONDS = 14 * 24 * 60 * 60;

/** Accepted clock skew when validating `exp`, in seconds. */
const CLOCK_TOLERANCE_SECONDS = 60;

export interface SessionClaims {
  userId: string;
  expiresAt: number;
  /** User's session_version at issue time (R-9.9). Missing in legacy tokens = 0. */
  sessionVersion?: number;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function sign(payload: string, secret: string): Buffer {
  return createHmac('sha256', `rationo:session:${secret}`).update(payload).digest();
}

/** Builds a signed session token for one user. */
export function issueSessionToken(claims: SessionClaims, secret: string): string {
  const payload = b64url(
    JSON.stringify({
      sid: claims.userId,
      exp: claims.expiresAt,
      v: 1,
      sv: claims.sessionVersion ?? 0,
    }),
  );
  return payload + '.' + sign(payload, secret).toString('base64url');
}

/** Verifies a session token. Returns `null` for anything malformed or expired. */
export function verifySessionToken(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): SessionClaims | null {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;

  const payload = token.slice(0, dot);
  const provided = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = sign(payload, secret);
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(provided, expected)) return null;

  let raw: any;
  try {
    raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!raw || typeof raw.sid !== 'string' || typeof raw.exp !== 'number') return null;
  if (raw.exp + CLOCK_TOLERANCE_SECONDS < nowSeconds) return null;
  return {
    userId: raw.sid,
    expiresAt: raw.exp,
    sessionVersion: typeof raw.sv === 'number' ? raw.sv : 0,
  };
}

/**
 * Whether the session cookie should carry `Secure`.
 * `SESSION_COOKIE_SECURE` wins when set explicitly (1/true or 0/false);
 * otherwise TLS is inferred from the request (`X-Forwarded-Proto`) or the public
 * origin, so plain-loopback dev stays usable.
 *
 * Behind nginx the API only sees plain http, so `X-Forwarded-Proto` is the real
 * signal — and it is only believable when the peer is the local proxy (R-7.1).
 * Read it through the trust-proxy filter: a forwarded protocol from anywhere
 * else is a client's claim, not nginx's.
 */
export function cookieSecureFor(
  c: { header(name: string): string | undefined },
  peerIsProxy = true,
): boolean {
  const forced = process.env.SESSION_COOKIE_SECURE?.trim().toLowerCase();
  if (forced === '1' || forced === 'true' || forced === 'yes') return true;
  if (forced === '0' || forced === 'false' || forced === 'no') return false;

  const proto = peerIsProxy ? c.header('X-Forwarded-Proto') : undefined;
  if (proto) return proto.split(',')[0]!.trim().toLowerCase() === 'https';

  const origin = c.header('Origin') ?? '';
  if (origin.startsWith('https://')) return true;

  const publicUrl = process.env.PUBLIC_WEB_URL ?? process.env.APP_URL ?? '';
  if (publicUrl.startsWith('https://')) return true;

  return false;
}

/** Serialises the session `Set-Cookie` header (Max-Age from the expiry). */
export function sessionCookie(token: string, expiresAt: number, secure: boolean): string {
  const maxAge = Math.max(0, expiresAt - Math.floor(Date.now() / 1000));
  return [
    SESSION_COOKIE + '=' + token,
    'Max-Age=' + maxAge,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Serialises the cookie that clears the session (logout). */
export function clearedSessionCookie(secure: boolean): string {
  return [
    SESSION_COOKIE + '=',
    'Max-Age=0',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Reads one cookie value from a `Cookie` header without a parsing dependency. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      if (
        value.length >= 2 &&
        value.startsWith(String.fromCharCode(34)) &&
        value.endsWith(String.fromCharCode(34))
      ) {
        return value.slice(1, -1);
      }
      return value;
    }
  }
  return null;
}
