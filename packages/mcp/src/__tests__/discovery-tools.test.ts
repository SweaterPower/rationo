import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { RationoApiClient } from '../api-client.js';
import { createServer } from '../server.js';

const openConnections: Array<{ close: () => Promise<void> }> = [];

interface StubResponse {
  status?: number;
  body?: unknown;
}

function stubClient(responses: Array<StubResponse | (() => StubResponse)>) {
  const calls: Array<{
    url: string;
    method: string;
    body?: unknown;
    headers: Record<string, string>;
  }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({
      url: String(url),
      method: init.method ?? 'GET',
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      headers: (init.headers ?? {}) as Record<string, string>,
    });
    const next = responses.length > 1 ? responses.shift()! : responses[0];
    const stub = typeof next === 'function' ? next() : (next ?? {});
    const status = stub.status ?? 200;
    const text = stub.body === undefined ? '' : JSON.stringify(stub.body);
    return new Response(text, { status });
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
    await openConnections.pop()?.close();
  }
});

function resultText(result: Awaited<ReturnType<Client['callTool']>>): any {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]?.text ?? 'null');
}

const DETAIL = {
  id: 'themealdb-52772',
  source: 'themealdb',
  sourceId: '52772',
  sourceUrl: 'https://www.themealdb.com/meal/52772',
  title: 'Teriyaki Chicken',
  imageUrl: 'https://img.example/teriyaki.jpg',
  cuisine: ['Japanese'],
  category: 'Chicken',
  tags: [],
  ingredients: [
    { name: 'Chicken', measure: '1 whole' },
    { name: 'Soy Sauce', measure: '1/2 cup' },
  ],
  instructions: ['Roast the chicken.', 'Brush with sauce.'],
  servings: null,
  nutrition: null,
};

describe('discovery tools', () => {
  it('search_recipes posts filters and normalizes legacy snake_case rows', async () => {
    const { client: apiClient, calls } = stubClient([
      {
        body: {
          success: true,
          data: [
            {
              id: 'themealdb-52772',
              source: 'themealdb',
              source_id: '52772',
              source_url: null,
              title: 'Teriyaki Chicken',
              image_url: 'img.jpg',
              cuisine: ['Japanese'],
            },
          ],
        },
      },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'search_recipes',
      arguments: { query: 'chicken', maxResults: 3, cuisine: 'Japanese' },
    });

    expect(result.isError).toBeFalsy();
    expect(calls[0]).toMatchObject({
      url: 'http://api.test/api/recipes/search',
      method: 'POST',
      body: { query: 'chicken', cuisine: 'Japanese', maxResults: 3 },
    });
    expect(resultText(result)).toEqual([
      {
        id: 'themealdb-52772',
        source: 'themealdb',
        sourceId: '52772',
        sourceUrl: 'https://www.themealdb.com/meal/52772',
        title: 'Teriyaki Chicken',
        imageUrl: 'img.jpg',
        cuisine: ['Japanese'],
      },
    ]);
  });

  it('get_external_recipe fetches the prefixed route', async () => {
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: DETAIL } }]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'get_external_recipe',
      arguments: { externalId: 'themealdb-52772' },
    });

    expect(result.isError).toBeFalsy();
    expect(calls[0]?.url).toBe('http://api.test/api/recipes/themealdb-52772');
    expect(resultText(result).ingredients).toEqual(DETAIL.ingredients);
    expect(resultText(result).instructions).toEqual(DETAIL.instructions);
  });

  it('rejects malformed external ids before calling the API', async () => {
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: DETAIL } }]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'get_external_recipe',
      arguments: { externalId: '52772' },
    });

    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('import_recipe preserves provenance and builds ingredient lines', async () => {
    const created = {
      id: '11111111-2222-4333-8444-555555555555',
      title: 'Teriyaki Chicken',
      sourceType: 'themealdb',
      sourceId: '52772',
      sourceUrl: DETAIL.sourceUrl,
    };
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: DETAIL } },
      { status: 201, body: { success: true, data: created } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'import_recipe',
      arguments: {
        externalId: 'themealdb-52772',
        servings: 4,
        idempotencyKey: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      },
    });

    expect(result.isError).toBeFalsy();
    expect(resultText(result).id).toBe(created.id);
    expect(calls[1]).toMatchObject({
      url: 'http://api.test/api/planner/recipes',
      method: 'POST',
    });
    expect(calls[1]?.body).toMatchObject({
      title: 'Teriyaki Chicken',
      servings: 4,
      ingredients: ['1 whole Chicken', '1/2 cup Soy Sauce'],
      instructions: DETAIL.instructions,
      sourceType: 'themealdb',
      sourceId: '52772',
      sourceUrl: DETAIL.sourceUrl,
    });
    expect(calls[1]?.headers['Idempotency-Key']).toBe('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  });

  it('validate_recipe passes the API answer through, including no_api_key', async () => {
    const validation = {
      recipeId: 'recipe_1',
      status: 'failed',
      nutrition: null,
      warnings: [
        {
          type: 'no_api_key',
          message: 'No nutrition API configured (USDA FDC or Edamam). Validation unavailable.',
          severity: 'error',
        },
      ],
      source: null,
      confidence: 'low',
      validatedAt: '2026-12-23T00:00:00.000Z',
    };
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: validation } },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'validate_recipe',
      arguments: {
        recipeId: 'recipe_1',
        ingredients: ['200 g rice', '150 g chicken'],
        servings: 2,
        claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 55 },
      },
    });

    expect(result.isError).toBeFalsy();
    expect(calls[0]).toMatchObject({
      url: 'http://api.test/api/validation/validate-recipe',
      method: 'POST',
    });
    expect(resultText(result)).toMatchObject({
      status: 'failed',
      warnings: [{ type: 'no_api_key' }],
    });
  });

  it('search_my_recipes filters the saved recipes locally', async () => {
    const { client: apiClient, calls } = stubClient([
      {
        body: {
          success: true,
          data: [
            { id: 'r1', title: 'Chicken with rice', ingredients: ['200 g rice', '150 g chicken'] },
            { id: 'r2', title: 'Tomato soup', ingredients: ['1 kg tomato'] },
          ],
        },
      },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'search_my_recipes',
      arguments: { query: 'chicken rice' },
    });

    expect(calls[0]?.url).toBe('http://api.test/api/planner/recipes');
    expect(resultText(result).map((row: { id: string }) => row.id)).toEqual(['r1']);
  });

  it('extract_recipe_url surfaces the missing-key API error as invalid_params', async () => {
    const { client: apiClient, calls } = stubClient([
      {
        status: 400,
        body: { success: false, error: 'Spoonacular API key not configured for URL extraction' },
      },
    ]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'extract_recipe_url',
      arguments: { url: 'https://example.com/recipe' },
    });

    expect(result.isError).toBe(true);
    expect(calls[0]).toMatchObject({ url: 'http://api.test/api/recipes/extract', method: 'POST' });
    expect(resultText(result)).toMatchObject({
      ok: false,
      error: { code: 'invalid_params', status: 400 },
    });
  });
});
