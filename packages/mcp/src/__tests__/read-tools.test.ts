import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { RationoApiClient } from '../api-client.js';
import { createServer } from '../server.js';
import { SERVER_NAME, SERVER_VERSION } from '../server-info.js';

const openConnections: Array<{ close: () => Promise<void> }> = [];

interface StubResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** Records every request and replays a queued response. */
function stubClient(
  responses: Array<StubResponse | (() => StubResponse)>,
  options: { userId?: string; agentToken?: string } = {},
) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), headers: (init.headers ?? {}) as Record<string, string> });
    const next = responses.length > 1 ? responses.shift()! : responses[0];
    const stub = typeof next === 'function' ? next() : (next ?? {});
    const status = stub.status ?? 200;
    const text = stub.body === undefined ? '' : JSON.stringify(stub.body);
    return new Response(text, { status, headers: stub.headers });
  }) as unknown as typeof fetch;

  const client = new RationoApiClient({
    apiUrl: 'http://api.test',
    userId: options.userId ?? '00000000-0000-4000-a000-000000000001',
    agentToken: options.agentToken,
    timeoutMs: 1000,
    fetchImpl,
  });

  return { client, calls };
}

async function connectClient(apiClient: RationoApiClient): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer({ client: apiClient });
  await server.connect(serverTransport);

  const client = new Client({ name: 'rationo-mcp-test', version: '0.0.0' });
  await client.connect(clientTransport);

  openConnections.push(client, server);
  return client;
}

afterEach(async () => {
  while (openConnections.length > 0) {
    const connection = openConnections.pop();
    await connection?.close();
  }
});

function resultText(result: Awaited<ReturnType<Client['callTool']>>): unknown {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]?.text ?? 'null');
}

describe('createServer', () => {
  it('completes the initialize handshake', async () => {
    const { client: apiClient } = stubClient([{ body: { success: true, data: [] } }]);
    const client = await connectClient(apiClient);

    const version = client.getServerVersion();
    expect(version?.name).toBe(SERVER_NAME);
    expect(version?.version).toBe(SERVER_VERSION);
  });

  it('advertises exactly the read-tool catalog', async () => {
    const { client: apiClient } = stubClient([{ body: { success: true, data: [] } }]);
    const client = await connectClient(apiClient);

    const { tools } = await client.listTools();
    const readTools = tools.filter((tool) => tool.annotations?.readOnlyHint === true);
    expect(readTools.map((tool) => tool.name).sort()).toEqual([
      'extract_recipe_url',
      'get_external_recipe',
      'get_meal_plan',
      'get_recipe',
      'list_meal_plans',
      'list_recipes',
      'list_shopping_list',
      'search_my_recipes',
      'search_recipes',
      'validate_recipe',
    ]);
    // The full catalogue: reads, R-3.4 writes, R-3.6 destructive and R-8.3 discovery tools.
    expect(tools).toHaveLength(20);
  });
});

describe('read tools', () => {
  it('list_recipes unwraps the data envelope', async () => {
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: [{ id: 'r1', title: 'Oatmeal' }] } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({ name: 'list_recipes', arguments: {} });

    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toEqual([{ id: 'r1', title: 'Oatmeal' }]);
    expect(calls[0]?.url).toBe('http://api.test/api/planner/recipes');
  });

  it('get_recipe calls the per-recipe route', async () => {
    const recipeId = '600f31cd-87c6-4db6-8bcf-69b9657d09e4';
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: { id: recipeId, title: 'Oatmeal' } } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({ name: 'get_recipe', arguments: { recipeId } });

    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toEqual({ id: recipeId, title: 'Oatmeal' });
    expect(calls[0]?.url).toBe(`http://api.test/api/planner/recipes/${recipeId}`);
  });

  it('list_meal_plans and get_meal_plan hit the planner plan routes', async () => {
    const planId = 'c48c5dea-9171-4997-b60e-921408425082';
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: [{ id: planId, itemCount: 2 }] } },
      { body: { success: true, data: { id: planId, items: [] } } },
    ]);
    const client = await connectClient(apiClient);

    await client.callTool({ name: 'list_meal_plans', arguments: {} });
    await client.callTool({ name: 'get_meal_plan', arguments: { planId } });

    expect(calls.map((c) => c.url)).toEqual([
      'http://api.test/api/planner/plans',
      `http://api.test/api/planner/plans/${planId}`,
    ]);
  });

  it('list_shopping_list reads the derived list for a plan', async () => {
    const planId = 'c48c5dea-9171-4997-b60e-921408425082';
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: { planId, items: [{ name: 'milk', checked: true }] } } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({ name: 'list_shopping_list', arguments: { planId } });

    expect(resultText(result)).toEqual({ planId, items: [{ name: 'milk', checked: true }] });
    expect(calls[0]?.url).toBe(`http://api.test/api/planner/plans/${planId}/shopping-list`);
  });

  it('sends the dev identity header when no bearer is configured', async () => {
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: [] } }]);
    const client = await connectClient(apiClient);

    await client.callTool({ name: 'list_recipes', arguments: {} });

    expect(calls[0]?.headers['X-User-Id']).toBe('00000000-0000-4000-a000-000000000001');
    expect(calls[0]?.headers.Authorization).toBeUndefined();
  });

  it('prefers the agent bearer and never leaks it into tool output', async () => {
    const { client: apiClient, calls } = stubClient(
      [{ status: 401, body: { success: false, message: 'Unauthorized' } }],
      { agentToken: 'secret-token-value' },
    );
    const client = await connectClient(apiClient);

    const result = await client.callTool({ name: 'list_recipes', arguments: {} });

    expect(calls[0]?.headers.Authorization).toBe('Bearer secret-token-value');
    expect(calls[0]?.headers['X-User-Id']).toBeUndefined();
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).not.toContain('secret-token-value');
  });
});

describe('error mapping', () => {
  it('maps 404 to a not_found tool error', async () => {
    const { client: apiClient } = stubClient([
      { status: 404, body: { success: false, message: 'Recipe not found' } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'get_recipe',
      arguments: { recipeId: '11111111-1111-4111-8111-111111111111' },
    });

    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatchObject({
      ok: false,
      error: { code: 'not_found', status: 404 },
    });
  });

  it('maps 403 to forbidden', async () => {
    const { client: apiClient } = stubClient([
      { status: 403, body: { success: false, message: 'Forbidden' } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'get_meal_plan',
      arguments: { planId: '11111111-1111-4111-8111-111111111111' },
    });

    expect(resultText(result)).toMatchObject({ error: { code: 'forbidden', status: 403 } });
  });

  it('maps 429 to rate_limited with retry_after_seconds', async () => {
    const { client: apiClient } = stubClient([
      {
        status: 429,
        body: { success: false, message: 'Too many requests' },
        headers: { 'Retry-After': '7' },
      },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({ name: 'list_recipes', arguments: {} });

    expect(resultText(result)).toMatchObject({
      error: { code: 'rate_limited', details: { retry_after_seconds: 7 } },
    });
  });

  it('maps 500 to internal_error and hides backend internals', async () => {
    const { client: apiClient } = stubClient([
      { status: 500, body: { success: false, message: 'boom: relation "x" does not exist' } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({ name: 'list_recipes', arguments: {} });
    const payload = resultText(result) as { error: { code: string; message: string } };

    expect(payload.error.code).toBe('internal_error');
    expect(payload.error.message).not.toContain('relation');
  });

  it('maps an unreachable API to network_error', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const apiClient = new RationoApiClient({
      apiUrl: 'http://api.test',
      userId: '00000000-0000-4000-a000-000000000001',
      timeoutMs: 500,
      fetchImpl,
    });
    const client = await connectClient(apiClient);

    const result = await client.callTool({ name: 'list_recipes', arguments: {} });

    expect(resultText(result)).toMatchObject({ error: { code: 'network_error' } });
  });

  it('rejects a malformed plan id before calling the API', async () => {
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: [] } }]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({ name: 'get_meal_plan', arguments: { planId: 'nope' } });

    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
