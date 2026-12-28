import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { verifyAgentToken } from './agent-token.js';
import { SESSION_COOKIE, readCookie, verifySessionToken } from '../services/session.js';
import { currentSessionVersion } from '../services/auth.js';

/**
 * Auth middleware — validates the caller identity.
 *
 * Three methods, checked in this order (`docs/llm-agent-contract.md` §2):
 * 1. Agent bearer (`Authorization: Bearer <jwt>`) — for LLM agents, MCP clients
 *    and scripts. Works in every mode; the token is signed with `AUTH_SECRET`
 *    and carries `sub:agent:<id>` plus `act:<userId>`.
 * 2. Browser session cookie (`rationo_session`, set by `/api/auth/login`) — the
 *    web UI path once password login is on (R-7.2). Signed with a different key
 *    derivation than the bearer, so the two can never be swapped.
 * 3. Dev mode only: `X-User-Id` header for local development.
 *
 * Password mode is on when `AUTH_MODE=password`, or automatically when
 * `NODE_ENV=production` (a public deployment must never accept a bare header).
 * In password mode `X-User-Id` is rejected even in development — mixing the two
 * would let anyone skip the login by adding a header. `/api/auth/*` is public
 * (login/logout/session) and an unknown `x-user-id` header is always ignored
 * rather than trusted.
 *
 * Production requires `AUTH_SECRET` (fail closed when missing). Error messages
 * are generic — no token, cookie or password value is ever logged or echoed.
 *
 * The resolved actor is exposed as the `actor` variable (`agent:<id>` for bearer
 * callers, `user` for a session or the dev header) so the audit trail records
 * *who* performed a mutation, not just on whose behalf (contract §8).
 */
export function passwordModeEnabled(): boolean {
  const mode = (process.env.AUTH_MODE ?? '').trim().toLowerCase();
  if (mode === 'password') return true;
  if (mode === 'dev') return false;
  return process.env.NODE_ENV === 'production';
}

export const authMiddleware = createMiddleware<{
  Variables: { userId: string; actor: string; authVia: 'bearer' | 'session' | 'dev' };
}>(async (c, next) => {
  const isProduction = process.env.NODE_ENV === 'production';
  const secret = process.env.AUTH_SECRET;

  if (isProduction && !secret) {
    throw new Error(
      'FATAL: AUTH_SECRET environment variable is required in production. ' +
        'Server cannot start with dev-mode auth in production.',
    );
  }

  // 1. Agent bearer — works in every mode.
  const authHeader = c.req.header('Authorization');
  if (authHeader) {
    if (!secret || !authHeader.startsWith('Bearer ')) {
      throw new HTTPException(401, { message: 'Missing or invalid Authorization header' });
    }
    const claims = verifyAgentToken(authHeader.slice(7), secret);
    if (!claims) {
      throw new HTTPException(401, { message: 'Invalid or expired token' });
    }
    c.set('userId', claims.userId);
    c.set('actor', claims.agentId);
    c.set('authVia', 'bearer');
    await next();
    return;
  }

  // 2. Browser session cookie — only when a secret exists to verify it.
  if (secret) {
    const token = readCookie(c.req.header('Cookie'), SESSION_COOKIE);
    if (token) {
      const session = verifySessionToken(token, secret);
      if (!session) {
        throw new HTTPException(401, { message: 'Session expired' });
      }
      // Server-side revocation check (R-9.9): a bump of session_version (logout,
      // password change) invalidates every already-issued cookie.
      const storedVersion = await currentSessionVersion(session.userId);
      if (storedVersion === null || storedVersion !== session.sessionVersion) {
        throw new HTTPException(401, { message: 'Session expired' });
      }
      c.set('userId', session.userId);
      c.set('actor', 'user');
      c.set('authVia', 'session');
      await next();
      return;
    }
  }

  // 3. Dev-mode shortcut — never available in production nor in password mode.
  if (isProduction || passwordModeEnabled()) {
    throw new HTTPException(401, { message: 'Missing or invalid Authorization header' });
  }

  const userId = c.req.header('X-User-Id');
  if (!userId) {
    throw new HTTPException(401, { message: 'Missing X-User-Id header (dev mode)' });
  }
  c.set('userId', userId);
  c.set('actor', 'user');
  c.set('authVia', 'dev');
  await next();
});
