import { describe, expect, it } from 'vitest';
import { agentIdFromSecret, issueAgentToken, verifyAgentToken } from '../middleware/agent-token';

const SECRET = 'test-auth-secret';

describe('agent bearer tokens', () => {
  it('round-trips claims through issue/verify', () => {
    const token = issueAgentToken({ userId: 'user-1', secret: SECRET });
    const claims = verifyAgentToken(token, SECRET);

    expect(claims).not.toBeNull();
    expect(claims!.userId).toBe('user-1');
    expect(claims!.agentId).toBe(agentIdFromSecret(SECRET));
    expect(claims!.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('derives a stable, secret-scoped agent id', () => {
    expect(agentIdFromSecret(SECRET)).toBe(agentIdFromSecret(SECRET));
    expect(agentIdFromSecret(SECRET)).not.toBe(agentIdFromSecret('other'));
    expect(agentIdFromSecret(SECRET)).toMatch(/^agent:[0-9a-f]{32}$/);
  });

  it('rejects tokens signed with another secret', () => {
    const token = issueAgentToken({ userId: 'user-1', secret: 'other-secret' });
    expect(verifyAgentToken(token, SECRET)).toBeNull();
  });

  it('rejects tampered payloads', () => {
    const token = issueAgentToken({ userId: 'user-1', secret: SECRET });
    const [header, payload, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8'));
    claims.act = 'attacker';
    const forged = `${header}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;

    expect(verifyAgentToken(forged, SECRET)).toBeNull();
  });

  it('rejects expired tokens', () => {
    const token = issueAgentToken({ userId: 'user-1', secret: SECRET, ttlSeconds: -3600 });
    expect(verifyAgentToken(token, SECRET)).toBeNull();
  });

  it('rejects garbage and wrong shapes', () => {
    expect(verifyAgentToken('', SECRET)).toBeNull();
    expect(verifyAgentToken('not-a-jwt', SECRET)).toBeNull();
    expect(verifyAgentToken('a.b', SECRET)).toBeNull();
    expect(verifyAgentToken('a.b.c', SECRET)).toBeNull();
  });

  it('never embeds the secret in the token', () => {
    const token = issueAgentToken({ userId: 'user-1', secret: SECRET });
    expect(token).not.toContain(SECRET);
  });
});
