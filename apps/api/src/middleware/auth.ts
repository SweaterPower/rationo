import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { verifyAgentToken } from './agent-token.js';

/**
 * Auth middleware — validates the caller identity.
 *
 * Two methods coexist (`docs/llm-agent-contract.md` §2):
 * 1. Agent bearer (`Authorization: Bearer <jwt>`) — for LLM agents, MCP clients
 *    and scripts. Works in every mode; the token is signed with `AUTH_SECRET`
 *    and carries `sub:agent:<id>` plus `act:<userId>`.
 * 2. Dev mode only: `X-User-Id` header for local development.
 *
 * Production rejects `X-User-Id` outright and requires `AUTH_SECRET` to verify
 * bearers (fail closed when it is missing). Error messages are generic — the
 * token value is never logged or echoed.
 *
 * The resolved actor identity is exposed as the `actor` variable (`agent:<id>`
 * for bearer callers, `user` for the dev header) so the audit trail can record
 * *who* performed a mutation, not just on whose behalf (contract §8).
 */
export const authMiddleware = createMiddleware<{ Variables: { userId: string; actor: string } }>(
  async (c, next) => {
    const isProduction = process.env.NODE_ENV === 'production';
    const secret = process.env.AUTH_SECRET;

    if (isProduction && !secret) {
      throw new Error(
        'FATAL: AUTH_SECRET environment variable is required in production. ' +
          'Server cannot start with dev-mode auth in production.',
      );
    }

    // 1. Agent bearer — the only method allowed in production.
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
      await next();
      return;
    }

    // 2. Dev-mode shortcut — never available in production.
    if (isProduction) {
      throw new HTTPException(401, { message: 'Missing or invalid Authorization header' });
    }

    const userId = c.req.header('X-User-Id');
    if (!userId) {
      throw new HTTPException(401, { message: 'Missing X-User-Id header (dev mode)' });
    }
    c.set('userId', userId);
    c.set('actor', 'user');
    await next();
  },
);
