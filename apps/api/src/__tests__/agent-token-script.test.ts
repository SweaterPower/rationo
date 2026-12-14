import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { issueAgentToken, agentIdFromSecret, verifyAgentToken } from '../middleware/agent-token';

// scripts/agent-token.mjs is the supported way to mint a token for an agent on
// another host (R-7.4). It runs without tsx (plain .mjs on the operator's
// machine and in the production image), so it carries its own copy of the JWT
// format — this test keeps that copy honest: a token from the script must be
// accepted by the API verifier and the other way round.
const require = createRequire(import.meta.url);
const script = require('../../../../scripts/agent-token.mjs') as {
  issueAgentToken: (opts: { userId: string; secret: string; ttlDays?: number }) => string;
  verifyAgentToken: (
    token: string,
    secret: string,
    nowSeconds?: number,
  ) => {
    agentId: string;
    userId: string;
    expiresAt: number;
  } | null;
  agentIdFromSecret: (secret: string) => string;
  parseEnvFile: (text: string) => Record<string, string>;
};

const SECRET = 'test-agent-secret';

describe('scripts/agent-token.mjs', () => {
  it('issues a token the API verifier accepts', () => {
    const token = script.issueAgentToken({ userId: 'user-42', secret: SECRET });
    const claims = verifyAgentToken(token, SECRET);
    expect(claims).not.toBeNull();
    expect(claims!.userId).toBe('user-42');
    expect(claims!.agentId).toBe(agentIdFromSecret(SECRET));
    expect(claims!.agentId).toBe(script.agentIdFromSecret(SECRET));
    // default lifetime is the API's 30 days (within a minute of it)
    const ttl = claims!.expiresAt - Math.floor(Date.now() / 1000);
    expect(ttl).toBeGreaterThan(30 * 24 * 60 * 60 - 120);
    expect(ttl).toBeLessThanOrEqual(30 * 24 * 60 * 60 + 120);
  });

  it('verifies tokens issued by the API', () => {
    const token = issueAgentToken({ userId: 'user-7', secret: SECRET, ttlSeconds: 3600 });
    const claims = script.verifyAgentToken(token, SECRET);
    expect(claims).not.toBeNull();
    expect(claims!.userId).toBe('user-7');
    expect(claims!.agentId).toBe(script.agentIdFromSecret(SECRET));
  });

  it('rejects a token signed with another secret, a tampered one and an expired one', () => {
    const other = script.issueAgentToken({ userId: 'user-1', secret: 'other', ttlDays: 1 });
    expect(verifyAgentToken(other, SECRET)).toBeNull();

    const token = script.issueAgentToken({ userId: 'user-1', secret: SECRET, ttlDays: 1 });
    const [h, p, s] = token.split('.');
    const claims = JSON.parse(Buffer.from(p!, 'base64url').toString('utf8'));
    claims.act = 'attacker';
    const forged = `${h}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${s}`;
    expect(verifyAgentToken(forged, SECRET)).toBeNull();

    const now = Math.floor(Date.now() / 1000);
    const expired = script.issueAgentToken({ userId: 'user-1', secret: SECRET, ttlDays: 0.001 });
    expect(script.verifyAgentToken(expired, SECRET, now + 3 * 24 * 60 * 60)).toBeNull();
  });

  it('honours a custom ttl in days and never embeds the secret', () => {
    const now = Math.floor(Date.now() / 1000);
    const token = script.issueAgentToken({ userId: 'u', secret: SECRET, ttlDays: 2 });
    const claims = verifyAgentToken(token, SECRET);
    const days = (claims!.expiresAt - now) / (24 * 60 * 60);
    expect(days).toBeGreaterThan(1.99);
    expect(days).toBeLessThan(2.01);
    expect(token).not.toContain(SECRET);
  });

  it('parses an env file for the secret lookup', () => {
    const parsed = script.parseEnvFile(
      '# comment\nAUTH_SECRET="abc123"\nPOSTGRES_PASSWORD=pa ss \n\nEMPTY=\n',
    );
    expect(parsed.AUTH_SECRET).toBe('abc123');
    expect(parsed.POSTGRES_PASSWORD).toBe('pa ss');
    expect(parsed.EMPTY).toBe('');
  });
});
