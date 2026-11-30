/**
 * Agent bearer tokens — `Authorization: Bearer <jwt>` for LLM agents,
 * MCP clients and scripts (`docs/llm-agent-contract.md` §2).
 *
 * Self-contained HS256 JWT signed with the existing `AUTH_SECRET`, so no new
 * dependency and no new environment variable are introduced. The header of the
 * token is the agent's user id (`sub:agent:<uuid>`); the body carries the
 * acting user id (`act:<uuid>`). The token therefore proves both "which agent"
 * and "on behalf of which user" without any prompt-visible secret.
 *
 * Secrets never appear in messages: every error here is a generic 401 and the
 * token value itself is never logged or echoed.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** Registered claim names (short keys keep the token small). */
const CLAIM_SUBJECT = 'sub';
const CLAIM_ACTOR = 'act';
const CLAIM_EXPIRES = 'exp';

/** Maximum accepted clock skew when checking `exp`. */
const CLOCK_TOLERANCE_SECONDS = 60;

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function hmac(data: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(data).digest();
}

/** Deterministic agent identity derived from the signing secret. */
export function agentIdFromSecret(secret: string): string {
  return `agent:${hmac('rationo:agent-id', secret).toString('hex').slice(0, 32)}`;
}

export interface AgentTokenClaims {
  /** Agent identity, `agent:<hex>`. */
  agentId: string;
  /** Acting user id (resource owner). */
  userId: string;
  /** Expiry as a unix timestamp in seconds. */
  expiresAt: number;
}

export interface IssueAgentTokenOptions {
  /** Acting user id the token is bound to. */
  userId: string;
  /** Signing secret (`AUTH_SECRET`). */
  secret: string;
  /** Token lifetime in seconds. Default: 30 days. */
  ttlSeconds?: number;
}

/**
 * Issues a bearer token for one agent acting on behalf of one user.
 *
 * The only writer of this function in-tree is the live smoke test; issuance for
 * real deployments lands with the `rationo-mcp login` flow (`mcp-strategy.md`
 * §6). Kept here so both sides of the wire share one token format.
 */
export function issueAgentToken(options: IssueAgentTokenOptions): string {
  const { userId, secret, ttlSeconds = 30 * 24 * 60 * 60 } = options;
  const agentId = agentIdFromSecret(secret);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowSeconds = Math.floor(Date.now() / 1000);
  const payload = b64url(
    JSON.stringify({
      [CLAIM_SUBJECT]: agentId,
      [CLAIM_ACTOR]: userId,
      [CLAIM_EXPIRES]: nowSeconds + ttlSeconds,
      iat: nowSeconds,
    }),
  );
  const signature = b64url(hmac(`${header}.${payload}`, secret));
  return `${header}.${payload}.${signature}`;
}

/**
 * Verifies a bearer token. Returns the claims on success and `null` on any
 * failure (bad shape, bad signature, expired) — the caller translates that
 * into a single generic 401.
 */
export function verifyAgentToken(token: string, secret: string): AgentTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) return null;

  const expected = b64url(hmac(`${header}.${payload}`, secret));
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(signature);
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }

  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }

  const agentId = claims[CLAIM_SUBJECT];
  const userId = claims[CLAIM_ACTOR];
  const expiresAt = claims[CLAIM_EXPIRES];
  if (typeof agentId !== 'string' || !agentId.startsWith('agent:')) return null;
  if (typeof userId !== 'string' || userId.length === 0) return null;
  if (typeof expiresAt !== 'number') return null;
  if (expiresAt + CLOCK_TOLERANCE_SECONDS < Math.floor(Date.now() / 1000)) return null;

  return { agentId, userId, expiresAt };
}
