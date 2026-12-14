#!/usr/bin/env node
// Issues (or rotates) an agent bearer token for an external agent (R-7.4).
//
// The bearer is an HS256 JWT signed with the deployment's AUTH_SECRET — the same
// format the API accepts in `Authorization: Bearer <jwt>` and the same one the
// MCP server sends from `RATIONO_AGENT_TOKEN` (docs/llm-agent-contract.md §2).
// There is no "rationo-mcp login" yet: this script is the supported way to mint
// one token for one user, on the server, without editing apps/api source.
//
// Usage, inside the repo checkout on the machine that runs Rationo:
//
//   node scripts/agent-token.mjs --user <user-id>            # 30 days, to stdout
//   node scripts/agent-token.mjs --user <user-id> --ttl 7    # 7 days
//   node scripts/agent-token.mjs --user <user-id> --out token.txt   # write a 0600 file
//   node scripts/agent-token.mjs --env docker/.env.selfhost --user <id>
//
// (The flag is `--env`, not `--env-file`: Node itself consumes `--env-file`
// before this script sees argv and tries to execute the given path.)
//
// Rotation is the same command: issue a new one, install it where the agent
// reads it, and the old token is replaced (or let it expire). Revoking every
// token at once means changing AUTH_SECRET (docs/self-host.md).
//
// The secret comes from the environment or `--env` (default: .env at the
// repo root, then docker/.env.selfhost). The token is printed to stdout (or
// written with mode 600 with --out); it is never put in a URL, a log line or
// an error message. Exit codes: 0 ok, 1 bad usage or no AUTH_SECRET.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Default lifetime, in days — the same 30 days the API's issuer defaults to. */
export const DEFAULT_TTL_DAYS = 30;

/** Token header. Identical to apps/api/src/middleware/agent-token.ts. */
const JWT_HEADER = { alg: 'HS256', typ: 'JWT' };

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function hmac(data, secret) {
  return createHmac('sha256', secret).update(data).digest();
}

/** Deterministic agent identity derived from the signing secret. */
export function agentIdFromSecret(secret) {
  return `agent:${hmac('rationo:agent-id', secret).toString('hex').slice(0, 32)}`;
}

/**
 * Issues a bearer token for one agent acting on behalf of one user.
 *
 * The claims are exactly what the API verifies: `sub` = `agent:<hex>`,
 * `act` = the acting user id, `exp` = now + ttl (unix seconds), plus `iat`.
 * A test compares this token with the API's own verifier in both directions.
 */
export function issueAgentToken({ userId, secret, ttlDays = DEFAULT_TTL_DAYS, nowSeconds }) {
  if (!userId || typeof userId !== 'string') {
    throw new Error('issueAgentToken: userId is required');
  }
  if (!secret || typeof secret !== 'string') {
    throw new Error('issueAgentToken: secret is required');
  }
  if (!Number.isFinite(ttlDays) || ttlDays <= 0) {
    throw new Error('issueAgentToken: ttlDays must be a positive number');
  }

  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify(JWT_HEADER));
  const payload = b64url(
    JSON.stringify({
      sub: agentIdFromSecret(secret),
      act: userId,
      exp: now + Math.round(ttlDays * 24 * 60 * 60),
      iat: now,
    }),
  );
  return `${header}.${payload}.${b64url(hmac(`${header}.${payload}`, secret))}`;
}

/**
 * Verifies a token the same way the API does. Exported so the tests (and
 * anyone checking a token before installing it) use one implementation.
 */
export function verifyAgentToken(token, secret, nowSeconds) {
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

  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof claims.sub !== 'string' || !claims.sub.startsWith('agent:')) return null;
  if (typeof claims.act !== 'string' || claims.act.length === 0) return null;
  if (typeof claims.exp !== 'number') return null;
  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  if (claims.exp + 60 < now) return null;
  return { agentId: claims.sub, userId: claims.act, expiresAt: claims.exp };
}

/** Parses a `.env` file into a plain object (KEY=VALUE, # comments, quotes). */
export function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

function flag(name) {
  return process.argv.includes(name);
}

/** Finds AUTH_SECRET: the environment wins, then the env files in order. */
function resolveSecret(repoRoot) {
  if (process.env.AUTH_SECRET) return { secret: process.env.AUTH_SECRET, source: 'environment' };
  const explicit = arg('--env');
  const candidates = explicit
    ? [resolve(process.cwd(), explicit)]
    : [resolve(repoRoot, '.env'), resolve(repoRoot, 'docker', '.env.selfhost')];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const parsed = parseEnvFile(readFileSync(file, 'utf8'));
    if (parsed.AUTH_SECRET) return { secret: parsed.AUTH_SECRET, source: file };
  }
  return { secret: undefined, source: undefined };
}

function main() {
  const userId = arg('--user') ?? process.env.RATIONO_USER_ID ?? undefined;
  if (!userId) {
    console.error(
      'Usage: node scripts/agent-token.mjs --user <user-id> [--ttl <days>] [--out <file>] [--env <path>]',
    );
    console.error("  The user id is the 'id' of the Rationo user the agent acts for.");
    process.exit(1);
  }
  const ttlRaw = arg('--ttl');
  const ttlDays = ttlRaw === undefined ? DEFAULT_TTL_DAYS : Number(ttlRaw);
  if (!Number.isFinite(ttlDays) || ttlDays <= 0) {
    console.error('--ttl must be a positive number of days.');
    process.exit(1);
  }

  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const { secret, source } = resolveSecret(repoRoot);
  if (!secret) {
    console.error(
      'AUTH_SECRET is not set: export it or pass --env (docker/.env.selfhost). ' +
        'Run this on the machine that runs the API, where the same secret signs the tokens.',
    );
    process.exit(1);
  }

  const token = issueAgentToken({ userId: userId.trim(), secret, ttlDays });
  const outFile = arg('--out');
  if (outFile) {
    writeFileSync(resolve(process.cwd(), outFile), token + '\n', { mode: 0o600 });
    console.log(
      `Agent token written to ${outFile} (mode 600), valid ${ttlDays} day(s) for user ${userId}.`,
    );
    console.log('Install it as RATIONO_AGENT_TOKEN where the MCP server reads it.');
    return;
  }

  console.log(token);
  console.error(
    `Agent token for user ${userId}, valid ${ttlDays} day(s), signed with AUTH_SECRET from ${source === 'environment' ? 'the environment' : source}.`,
  );
  console.error('Keep it out of shell history, chat and git: install it as RATIONO_AGENT_TOKEN.');
}

// Only run when invoked as a command: the exports above are imported by the
// API test suite, where running main() would prompt for the user id.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
