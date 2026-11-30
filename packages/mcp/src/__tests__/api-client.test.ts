import { describe, expect, it } from 'vitest';
import { RationoApiClient, RationoApiError } from '../api-client.js';

/**
 * R-3.2: the agent bearer is held by the client process and injected per call.
 * The token must never surface in tool results, error messages, or details.
 */
const TOKEN = 'super-secret-agent-token';

function clientWith(
  fetchImpl: typeof fetch,
  options: { userId?: string; agentToken?: string } = {},
): RationoApiClient {
  return new RationoApiClient({
    apiUrl: 'http://api.test',
    userId: options.userId,
    agentToken: options.agentToken,
    timeoutMs: 1000,
    fetchImpl,
  });
}

describe('RationoApiClient bearer handling', () => {
  it('attaches the bearer on every call, not just the first', async () => {
    const headersSeen: Array<Record<string, string>> = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      headersSeen.push((init.headers ?? {}) as Record<string, string>);
      return new Response(JSON.stringify({ success: true, data: { n: headersSeen.length } }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const client = clientWith(fetchImpl, { agentToken: TOKEN });
    await client.get('/a');
    await client.get('/b');

    expect(headersSeen).toHaveLength(2);
    for (const headers of headersSeen) {
      expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    }
  });

  it('prefers the bearer over the dev identity header', async () => {
    let seen: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen = (init.headers ?? {}) as Record<string, string>;
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
    }) as unknown as typeof fetch;

    const client = clientWith(fetchImpl, { userId: 'dev-user', agentToken: TOKEN });
    await client.get('/a');

    expect(seen.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(seen['X-User-Id']).toBeUndefined();
  });

  it('never leaks the token through a 401 tool error', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: 'unauthorized', message: `bad token ${TOKEN}` }), {
        status: 401,
      })) as unknown as typeof fetch;

    const client = clientWith(fetchImpl, { agentToken: TOKEN });

    let caught: unknown;
    try {
      await client.get('/a');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(RationoApiError);
    const toolError = (caught as RationoApiError).toToolError();
    const serialized = JSON.stringify(toolError);
    expect(serialized).not.toContain(TOKEN);
    expect(toolError.error.code).toBe('unauthorized');
    expect(toolError.error.message).toMatch(/missing or invalid/i);
    // Contract §12: a 401 is terminal — the message must not invite a retry.
    expect(toolError.error.message).not.toMatch(/retry once/i);
  });

  it('never leaks the token through a 5xx tool error', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ message: `stack trace with ${TOKEN}` }), {
        status: 500,
      })) as unknown as typeof fetch;

    const client = clientWith(fetchImpl, { agentToken: TOKEN });

    let caught: unknown;
    try {
      await client.get('/a');
    } catch (error) {
      caught = error;
    }

    const serialized = JSON.stringify((caught as RationoApiError).toToolError());
    expect(serialized).not.toContain(TOKEN);
  });
});
