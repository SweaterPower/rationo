import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { RationoApiClient } from '../api-client.js';
import { createServer } from '../server.js';

const openConnections: Array<{ close: () => Promise<void> }> = [];

const RECIPE_ID = '600f31cd-87c6-4db6-8bcf-69b9657d09e4';
const PLAN_ID = 'c48c5dea-9171-4997-b60e-921408425082';
const ITEM_ID = '9f1a6c58-2f4a-4f6c-9a44-3a4d4e2b1c77';

interface StubResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Records every request (method, headers, parsed body) and replays a response. */
function stubClient(responses: Array<StubResponse | (() => StubResponse)> = [{}]) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({
      url: String(url),
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const next = responses.length > 1 ? responses.shift()! : responses[0];
    const stub = typeof next === 'function' ? next() : (next ?? {});
    const status = stub.status ?? 200;
    const text = stub.body === undefined ? '' : JSON.stringify(stub.body);
    return new Response(text, { status, headers: stub.headers });
  }) as unknown as typeof fetch;

  const client = new RationoApiClient({
    apiUrl: 'http://api.test',
    userId: '00000000-0000-4000-a000-000000000001',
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

function resultText(result: Awaited<ReturnType<Client['callTool']>>): any {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]?.text ?? 'null');
}

describe('write tool catalog', () => {
  it('advertises the write tools as non-read-only', async () => {
    const { client: apiClient } = stubClient();
    const client = await connectClient(apiClient);

    const { tools } = await client.listTools();
    const writes = tools
      .filter((tool) => tool.annotations?.readOnlyHint === false)
      .map((tool) => tool.name)
      .sort();

    expect(writes).toEqual([
      'add_meal_plan_item',
      'create_meal_plan',
      'create_recipe',
      'delete_meal_plan',
      'delete_recipe',
      'import_recipe',
      'regenerate_shopping_list',
      'remove_meal_plan_item',
      'update_meal_plan_item',
      'update_recipe',
    ]);
  });

  it('documents the retry key on every mutating tool', async () => {
    const { client: apiClient } = stubClient();
    const client = await connectClient(apiClient);

    const { tools } = await client.listTools();
    const writes = tools.filter((tool) => tool.annotations?.readOnlyHint === false);

    expect(writes).toHaveLength(10);
    for (const tool of writes) {
      const schema = tool.inputSchema as { properties?: Record<string, unknown> };
      expect(Object.keys(schema.properties ?? {}), tool.name).toContain('idempotencyKey');
    }
  });

  it('marks exactly the delete/regenerate tools as destructive', async () => {
    const { client: apiClient } = stubClient();
    const client = await connectClient(apiClient);

    const { tools } = await client.listTools();
    const destructive = tools
      .filter((tool) => tool.annotations?.destructiveHint === true)
      .map((tool) => tool.name)
      .sort();

    expect(destructive).toEqual([
      'delete_meal_plan',
      'delete_recipe',
      'regenerate_shopping_list',
      'remove_meal_plan_item',
    ]);
  });

  it('documents the preview/confirm flow on every destructive tool', async () => {
    const { client: apiClient } = stubClient();
    const client = await connectClient(apiClient);

    const { tools } = await client.listTools();
    const destructive = tools.filter((tool) => tool.annotations?.destructiveHint === true);

    expect(destructive).toHaveLength(4);
    for (const tool of destructive) {
      const schema = tool.inputSchema as { properties?: Record<string, unknown> };
      expect(Object.keys(schema.properties ?? {}), tool.name).toContain('previewId');
      expect(tool.description, tool.name).toMatch(/preview/);
      expect(tool.description, tool.name).toMatch(/подтверждаю/);
    }
  });
});

describe('write tools', () => {
  it('create_recipe POSTs the body and returns the created entity', async () => {
    const created = { id: RECIPE_ID, title: 'Oatmeal', version: 1 };
    const { client: apiClient, calls } = stubClient([
      { status: 201, body: { success: true, data: created } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'create_recipe',
      arguments: { title: 'Oatmeal', servings: 2, ingredients: ['oats', 'milk'] },
    });

    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toEqual(created);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'http://api.test/api/planner/recipes',
      body: { title: 'Oatmeal', servings: 2, ingredients: ['oats', 'milk'] },
    });
    expect(calls[0]?.headers['Content-Type']).toBe('application/json');
    expect(calls[0]?.headers['If-Match']).toBeUndefined();
  });

  it('update_recipe sends If-Match with version and keeps it out of the body', async () => {
    const updated = { id: RECIPE_ID, title: 'Oatmeal v2', version: 4 };
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: updated } }]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'update_recipe',
      arguments: { recipeId: RECIPE_ID, version: 3, title: 'Oatmeal v2' },
    });

    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toEqual(updated);
    expect(calls[0]).toMatchObject({
      method: 'PATCH',
      url: `http://api.test/api/planner/recipes/${RECIPE_ID}`,
      body: { title: 'Oatmeal v2' },
    });
    expect(calls[0]?.headers['If-Match']).toBe('3');
  });

  it('create_meal_plan POSTs a date range', async () => {
    const plan = { id: PLAN_ID, startDate: '2026-12-01', endDate: '2026-12-07', version: 1 };
    const { client: apiClient, calls } = stubClient([
      { status: 201, body: { success: true, data: plan } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'create_meal_plan',
      arguments: { startDate: '2026-12-01', endDate: '2026-12-07' },
    });

    expect(resultText(result)).toEqual(plan);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'http://api.test/api/planner/plans',
      body: { startDate: '2026-12-01', endDate: '2026-12-07' },
    });
  });

  it('add_meal_plan_item places a recipe in a cell', async () => {
    const item = { id: ITEM_ID, date: '2026-12-02', mealSlot: 'dinner' };
    const { client: apiClient, calls } = stubClient([
      { status: 201, body: { success: true, data: item } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'add_meal_plan_item',
      arguments: {
        planId: PLAN_ID,
        recipeId: RECIPE_ID,
        date: '2026-12-02',
        mealSlot: 'dinner',
        servingsPlanned: 2,
      },
    });

    expect(resultText(result)).toEqual(item);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: `http://api.test/api/planner/plans/${PLAN_ID}/items`,
      body: {
        recipeId: RECIPE_ID,
        date: '2026-12-02',
        mealSlot: 'dinner',
        servingsPlanned: 2,
      },
    });
  });

  it('update_meal_plan_item moves the item to a new cell', async () => {
    const moved = { id: ITEM_ID, date: '2026-12-03', mealSlot: 'lunch' };
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: moved } }]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'update_meal_plan_item',
      arguments: { planId: PLAN_ID, itemId: ITEM_ID, date: '2026-12-03', mealSlot: 'lunch' },
    });

    expect(resultText(result)).toEqual(moved);
    expect(calls[0]).toMatchObject({
      method: 'PATCH',
      url: `http://api.test/api/planner/plans/${PLAN_ID}/items/${ITEM_ID}`,
      body: { date: '2026-12-03', mealSlot: 'lunch' },
    });
  });

  it('remove_meal_plan_item needs a preview before it DELETEs and tolerates an empty body', async () => {
    const plan = {
      id: PLAN_ID,
      title: 'Week 49',
      items: [{ id: ITEM_ID, date: '2026-12-02', mealSlot: 'dinner' }],
    };
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: plan } },
      { status: 200 },
    ]);
    const client = await connectClient(apiClient);

    // Without a previewId nothing is removed — the tool returns a preview.
    const previewResult = await client.callTool({
      name: 'remove_meal_plan_item',
      arguments: { planId: PLAN_ID, itemId: ITEM_ID },
    });
    expect(previewResult.isError).toBe(true);
    const previewError = resultText(previewResult);
    expect(previewError).toMatchObject({
      ok: false,
      error: {
        code: 'confirmation_required',
        details: { preview: { operation: 'remove_meal_plan_item' } },
      },
    });
    expect(calls.every((call) => call.method === 'GET')).toBe(true);

    // After the human confirmed, the previewId executes exactly one DELETE.
    const result = await client.callTool({
      name: 'remove_meal_plan_item',
      arguments: {
        planId: PLAN_ID,
        itemId: ITEM_ID,
        previewId: previewError.error.details.previewId,
      },
    });

    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toBeNull();
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      url: `http://api.test/api/planner/plans/${PLAN_ID}/items/${ITEM_ID}`,
    });
  });

  it('rejects an invalid meal slot before calling the API', async () => {
    const { client: apiClient, calls } = stubClient([
      { status: 201, body: { success: true, data: {} } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'add_meal_plan_item',
      arguments: { planId: PLAN_ID, recipeId: RECIPE_ID, date: '2026-12-02', mealSlot: 'brunch' },
    });

    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('rejects an update with no version', async () => {
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: {} } }]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'update_recipe',
      arguments: { recipeId: RECIPE_ID, title: 'x' },
    });

    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe('idempotency and version pass-through', () => {
  it('forwards Idempotency-Key as a header on create', async () => {
    const key = '8a1c6f2e-0f3b-4c1e-9a55-9d1c7d1e2b3a';
    const created = { id: RECIPE_ID, title: 'Oatmeal', version: 1 };
    const { client: apiClient, calls } = stubClient([
      { status: 201, body: { success: true, data: created } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'create_recipe',
      arguments: { title: 'Oatmeal', idempotencyKey: key },
    });

    expect(result.isError).toBeFalsy();
    expect(calls[0]?.headers['Idempotency-Key']).toBe(key);
    // The key is transport metadata, not part of the entity.
    expect(calls[0]?.body).toEqual({ title: 'Oatmeal' });
  });

  it('forwards both version and Idempotency-Key on update', async () => {
    const key = '3c9f0b44-5d21-4a77-8f6e-0b2a1c7d9e10';
    const updated = { id: RECIPE_ID, title: 'Oatmeal v3', version: 5 };
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: updated } }]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'update_recipe',
      arguments: { recipeId: RECIPE_ID, version: 4, title: 'Oatmeal v3', idempotencyKey: key },
    });

    expect(result.isError).toBeFalsy();
    expect(calls[0]?.headers['If-Match']).toBe('4');
    expect(calls[0]?.headers['Idempotency-Key']).toBe(key);
    expect(calls[0]?.body).toEqual({ title: 'Oatmeal v3' });
  });

  it('forwards Idempotency-Key on an item removal', async () => {
    const key = 'd1b2c3e4-1111-4222-8333-444455556666';
    const plan = {
      id: PLAN_ID,
      items: [{ id: ITEM_ID, date: '2026-12-02', mealSlot: 'dinner' }],
    };
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: plan } },
      { status: 200 },
    ]);
    const client = await connectClient(apiClient);

    const previewResult = await client.callTool({
      name: 'remove_meal_plan_item',
      arguments: { planId: PLAN_ID, itemId: ITEM_ID },
    });
    const previewError = resultText(previewResult);

    const result = await client.callTool({
      name: 'remove_meal_plan_item',
      arguments: {
        planId: PLAN_ID,
        itemId: ITEM_ID,
        previewId: previewError.error.details.previewId,
        idempotencyKey: key,
      },
    });

    expect(result.isError).toBeFalsy();
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE' });
    expect(calls.at(-1)?.headers['Idempotency-Key']).toBe(key);
    expect(calls.at(-1)?.body).toBeUndefined();
  });

  it('omits the header entirely when no key is supplied', async () => {
    const { client: apiClient, calls } = stubClient([
      { status: 201, body: { success: true, data: { id: PLAN_ID } } },
    ]);
    const client = await connectClient(apiClient);

    await client.callTool({
      name: 'create_meal_plan',
      arguments: { startDate: '2026-12-01', endDate: '2026-12-02' },
    });

    expect(calls[0]?.headers['Idempotency-Key']).toBeUndefined();
  });

  it('rejects a malformed retry key before calling the API', async () => {
    const { client: apiClient, calls } = stubClient([
      { status: 201, body: { success: true, data: {} } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'create_meal_plan',
      arguments: { startDate: '2026-12-01', endDate: '2026-12-02', idempotencyKey: 'not-a-uuid' },
    });

    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe('write error mapping', () => {
  it('surfaces a taken cell as a typed conflict', async () => {
    const { client: apiClient } = stubClient([
      {
        status: 409,
        body: {
          success: false,
          error: 'That slot already has a meal. Remove it first, or move it.',
          details: { reason: 'cell_occupied' },
        },
      },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'add_meal_plan_item',
      arguments: {
        planId: PLAN_ID,
        recipeId: RECIPE_ID,
        date: '2026-12-02',
        mealSlot: 'dinner',
      },
    });

    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatchObject({
      ok: false,
      error: { code: 'conflict', status: 409, details: { reason: 'cell_occupied' } },
    });
  });

  it('surfaces a lost version race as a conflict', async () => {
    const { client: apiClient } = stubClient([
      {
        status: 409,
        body: {
          success: false,
          error: 'version_conflict',
          message: 'Entity was modified since you read it.',
          current: { id: RECIPE_ID, version: 7 },
          your_version: 5,
          details: { reason: 'version_conflict' },
        },
      },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'update_recipe',
      arguments: { recipeId: RECIPE_ID, version: 5, title: 'x' },
    });

    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatchObject({
      error: {
        code: 'conflict',
        status: 409,
        details: { reason: 'version_conflict', current: { version: 7 }, your_version: 5 },
      },
    });
  });

  it('surfaces Zod field issues from the API as invalid_params', async () => {
    // The planner routes answer a failed parse with `error: {issues: [...]}`.
    const { client: apiClient } = stubClient([
      {
        status: 400,
        body: {
          success: false,
          error: {
            name: 'ZodError',
            issues: [
              {
                code: 'invalid_type',
                path: ['servings'],
                message: 'Expected number, received string',
              },
            ],
          },
        },
      },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'create_recipe',
      arguments: { title: 'Oatmeal' },
    });

    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatchObject({
      ok: false,
      error: {
        code: 'invalid_params',
        status: 400,
        details: { fields: [{ path: 'servings', message: 'Expected number, received string' }] },
      },
    });
  });

  it('maps an in-flight Idempotency-Key rejection to a conflict', async () => {
    const { client: apiClient } = stubClient([
      {
        status: 409,
        body: {
          success: false,
          error: 'A request with this Idempotency-Key is already in progress.',
        },
      },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'create_meal_plan',
      arguments: {
        startDate: '2026-12-01',
        endDate: '2026-12-02',
        idempotencyKey: 'c0ffee00-1111-4222-8333-444455556666',
      },
    });

    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatchObject({
      ok: false,
      error: { code: 'conflict', status: 409 },
    });
  });

  it('does not echo the bearer token on a failure', async () => {
    const calls: Record<string, string>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      calls.push((init.headers ?? {}) as Record<string, string>);
      return new Response(JSON.stringify({ success: false, error: 'Forbidden' }), { status: 403 });
    }) as unknown as typeof fetch;
    const apiClient = new RationoApiClient({
      apiUrl: 'http://api.test',
      agentToken: 'secret-token-value',
      timeoutMs: 1000,
      fetchImpl,
    });
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'remove_meal_plan_item',
      arguments: { planId: PLAN_ID, itemId: ITEM_ID },
    });

    expect(calls[0]?.Authorization).toBe('Bearer secret-token-value');
    expect(JSON.stringify(result.content)).not.toContain('secret-token-value');
  });
});
