import { createHmac } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { RationoApiClient } from '../api-client.js';
import { createServer } from '../server.js';

/**
 * External agent on another host (R-7.4) — the live check against a REAL,
 * public API reachable over TLS.
 *
 * Skipped by a plain `npm test` (no RATIONO_LIVE_API_URL). Started through the
 * documented live path (`npm run test:live -w @rationo/mcp`, which sets
 * RATIONO_LIVE_API_URL and runs catalog-live.test.ts) it uses the extra
 * variables below when they are present:
 *
 *   RATIONO_LIVE_API_URL      https://<domain>/api   — must be https for this file
 *   RATIONO_LIVE_AGENT_TOKEN  token printed by scripts/agent-token.mjs on the server
 *   RATIONO_LIVE_AUTH_SECRET  optional: the signing secret, to prove a wrongly
 *                             signed token is refused over the wire
 *
 * What it proves, end to end, that the unit suites cannot:
 *
 *  1. the API is reachable over TLS at `https://<domain>/api`;
 *  2. the script's bearer is accepted over that connection, while a tampered
 *     token and no token at all are 401 (and the 401 body carries no token);
 *  3. the MCP server configured with that bearer lists tools and serves data;
 *  4. the bearer never leaks into a tool result or an error.
 *
 * If the live URL is plain http (the local dev stack), or no bearer was
 * provided, the cases that need https/bearer skip themselves with a message —
 * the run is still green, just without the external proof.
 */
const API_URL = (process.env.RATIONO_LIVE_API_URL ?? '').trim().replace(/\/+$/, '');
const TOKEN = process.env.RATIONO_LIVE_AGENT_TOKEN?.trim() ?? '';
const SECRET = process.env.RATIONO_LIVE_AUTH_SECRET?.trim() ?? '';
const IS_HTTPS = API_URL.startsWith('https://');

const describeExternal = API_URL ? describe : describe.skip;

type ToolResult = Awaited<ReturnType<Client['callTool']>>;

function payload(result: ToolResult): any {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]?.text ?? 'null');
}

async function callApi(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${API_URL}${path}`, init);
}

async function withMcp<T>(token: string, work: (client: Client) => Promise<T>): Promise<T> {
  const server = createServer({
    client: new RationoApiClient({ apiUrl: API_URL, agentToken: token, timeoutMs: 15_000 }),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'rationo-external-agent-test', version: '0.0.0' });
  await client.connect(clientTransport);
  try {
    return await work(client);
  } finally {
    await client.close();
    await server.close();
  }
}

describeExternal('external agent over TLS (R-7.4)', () => {
  it.skipIf(!IS_HTTPS)(
    'the API is reached over https and answers /health without a token',
    async () => {
      expect(IS_HTTPS).toBe(true);
      const res = await callApi('/health');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status?: string };
      expect(body.status).toBe('ok');
    },
  );

  it('rejects a missing or tampered bearer with a 401 that names no token', async () => {
    const bare = await callApi('/planner/plans');
    expect(bare.status).toBe(401);

    const tampered = TOKEN ? `${TOKEN.slice(0, -2)}xx` : 'not-a-token';
    const res = await callApi('/planner/plans', {
      headers: { Authorization: `Bearer ${tampered}` },
    });
    expect(res.status).toBe(401);
    const text = await res.text();
    if (TOKEN) expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('Bearer');
  });

  it.skipIf(!TOKEN)(
    'accepts the script-issued bearer (signed with the deployment secret)',
    async () => {
      const res = await callApi('/planner/plans', {
        headers: { Authorization: `Bearer ${TOKEN}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success?: boolean; data?: unknown };
      expect(body.success).toBe(true);
      expect(Array.isArray(body.data)).toBe(true);
    },
  );

  it.skipIf(!TOKEN)(
    'lists tools and reads through MCP with only the bearer — and leaks it nowhere',
    async () => {
      await withMcp(TOKEN, async (client) => {
        const { tools } = await client.listTools();
        expect(tools.length).toBeGreaterThan(10);

        const events = await client.callTool({ name: 'list_meal_plans', arguments: {} });
        expect(events.isError).toBeFalsy();
        const text = JSON.stringify(events);
        expect(text).not.toContain(TOKEN);
        expect(text).not.toContain('Bearer');
        expect(Array.isArray(payload(events))).toBe(true);
      });
    },
  );

  it.skipIf(!TOKEN)(
    'a tampered token fails at the MCP tool level with unauthorized, no secret in the error',
    async () => {
      const bad = `${TOKEN.slice(0, -2)}xx`;
      await withMcp(bad, async (client) => {
        const result = await client.callTool({ name: 'list_meal_plans', arguments: {} });
        expect(result.isError).toBe(true);
        const body = payload(result);
        expect(body.error.code).toBe('unauthorized');
        const text = JSON.stringify(result);
        expect(text).not.toContain(bad);
        expect(text).not.toContain('Bearer');
      });
    },
  );

  it.skipIf(!SECRET)(
    'a token signed with a different secret is refused over the wire',
    async () => {
      const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString(
        'base64url',
      );
      const now = Math.floor(Date.now() / 1000);
      const body = Buffer.from(
        JSON.stringify({
          sub: 'agent:00000000000000000000000000000000',
          act: 'user',
          exp: now + 300,
        }),
      ).toString('base64url');
      const sig = createHmac('sha256', `${SECRET}-wrong`)
        .update(`${header}.${body}`)
        .digest('base64url');
      const res = await callApi('/planner/plans', {
        headers: { Authorization: `Bearer ${header}.${body}.${sig}` },
      });
      expect(res.status).toBe(401);
    },
  );
});
