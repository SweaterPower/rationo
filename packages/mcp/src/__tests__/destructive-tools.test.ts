import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { RationoApiClient } from '../api-client.js';
import { createServer } from '../server.js';

const openConnections: Array<{ close: () => Promise<void> }> = [];

const RECIPE_ID = '600f31cd-87c6-4db6-8bcf-69b9657d09e4';
const OTHER_RECIPE_ID = '11111111-2222-4333-8444-555555555555';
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

const recipe = { id: RECIPE_ID, title: 'Oatmeal', version: 1 };
const otherRecipe = { id: OTHER_RECIPE_ID, title: 'Pancakes', version: 1 };
const plan = {
  id: PLAN_ID,
  title: 'Week 49',
  startDate: '2026-12-01',
  endDate: '2026-12-07',
  items: [{ id: ITEM_ID, date: '2026-12-02', mealSlot: 'dinner' }],
};
const shoppingList = {
  planId: PLAN_ID,
  items: [
    { id: 's1', name: 'oats', quantity: '200', unit: 'g', checked: true },
    { id: 's2', name: 'milk', quantity: '1', unit: 'l', checked: false },
  ],
};

/** Runs one tool and returns the parsed error payload; fails on success. */
async function expectConfirmationRequired(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError).toBe(true);
  const payload = resultText(result);
  expect(payload).toMatchObject({ ok: false, error: { code: 'confirmation_required' } });
  return payload;
}

describe('destructive tools: preview first', () => {
  it('delete_recipe previews the recipe and never mutates without confirmation', async () => {
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: recipe } },
      { body: { success: true, data: [] } },
    ]);
    const client = await connectClient(apiClient);

    const payload = await expectConfirmationRequired(client, 'delete_recipe', {
      recipeId: RECIPE_ID,
    });

    expect(payload.error.details.preview).toMatchObject({
      operation: 'delete_recipe',
      affected_count: 1,
      items: [{ id: RECIPE_ID, title: 'Oatmeal' }],
    });
    expect(payload.error.details.preview.warning).toMatch(/restore/i);
    // No live plan uses it, so the preview must not promise blocked consequences.
    expect(payload.error.details.preview.warning).not.toMatch(/409/);
    expect(payload.error.details.previewId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    // Only read-only traffic: nothing was deleted.
    expect(calls.map((call) => call.method)).toEqual(['GET', 'GET']);
    expect(calls.map((call) => call.url)).toEqual([
      `http://api.test/api/planner/recipes/${RECIPE_ID}`,
      'http://api.test/api/planner/plans',
    ]);
  });

  it('delete_recipe warns honestly when a live meal plan still uses the recipe', async () => {
    const usedInPlan = {
      id: PLAN_ID,
      title: 'Week 49',
      startDate: '2026-12-01',
      endDate: '2026-12-07',
      items: [{ id: ITEM_ID, date: '2026-12-02', mealSlot: 'dinner', recipeId: RECIPE_ID }],
    };
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: recipe } },
      { body: { success: true, data: [{ ...usedInPlan, items: undefined, itemCount: 1 }] } },
      { body: { success: true, data: usedInPlan } },
    ]);
    const client = await connectClient(apiClient);

    const payload = await expectConfirmationRequired(client, 'delete_recipe', {
      recipeId: RECIPE_ID,
    });

    // Contract §5: the preview is a faithful summary — it must not promise a
    // delete the API will refuse with 409 while the recipe sits in a live plan.
    expect(payload.error.details.preview.warning).toMatch(/NOT deletable/i);
    expect(payload.error.details.preview.warning).toMatch(/Week 49/);
    expect(payload.error.details.preview.warning).not.toMatch(/keep their placements/);
    // Reads only — and no DELETE despite the confirmation flow.
    expect(calls.map((call) => call.method)).toEqual(['GET', 'GET', 'GET']);
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
  });

  it('delete_meal_plan previews the plan and its meals with a recovery window', async () => {
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: plan } }]);
    const client = await connectClient(apiClient);

    const payload = await expectConfirmationRequired(client, 'delete_meal_plan', {
      planId: PLAN_ID,
    });

    expect(payload.error.details.preview).toMatchObject({
      operation: 'delete_meal_plan',
      affected_count: 2,
      items: [
        { id: PLAN_ID, title: 'Week 49' },
        { id: ITEM_ID, title: '2026-12-02 dinner' },
      ],
    });
    expect(payload.error.details.preview.recoverable_until).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(calls.map((call) => call.method)).toEqual(['GET']);
  });

  it('remove_meal_plan_item previews the exact meal', async () => {
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: plan } }]);
    const client = await connectClient(apiClient);

    const payload = await expectConfirmationRequired(client, 'remove_meal_plan_item', {
      planId: PLAN_ID,
      itemId: ITEM_ID,
    });

    expect(payload.error.details.preview).toMatchObject({
      operation: 'remove_meal_plan_item',
      affected_count: 1,
      items: [{ id: ITEM_ID, title: '2026-12-02 dinner' }],
    });
    expect(calls.map((call) => call.method)).toEqual(['GET']);
  });

  it('regenerate_shopping_list previews the lines that would be replaced', async () => {
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: shoppingList } },
    ]);
    const client = await connectClient(apiClient);

    const payload = await expectConfirmationRequired(client, 'regenerate_shopping_list', {
      planId: PLAN_ID,
    });

    expect(payload.error.details.preview).toMatchObject({
      operation: 'regenerate_shopping_list',
      affected_count: 2,
      items: [
        { id: 's1', title: '200 g oats' },
        { id: 's2', title: '1 l milk' },
      ],
    });
    expect(payload.error.details.preview.warning).toMatch(/checked/i);
    expect(payload.error.details.preview.recoverable_until).toBeUndefined();
    expect(calls.map((call) => call.method)).toEqual(['GET']);
  });

  it('rejects a previewId issued for a different operation', async () => {
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: recipe } },
      { body: { success: true, data: [] } },
    ]);
    const client = await connectClient(apiClient);

    const first = await expectConfirmationRequired(client, 'delete_recipe', {
      recipeId: RECIPE_ID,
    });
    const payload = await expectConfirmationRequired(client, 'delete_meal_plan', {
      planId: PLAN_ID,
      previewId: first.error.details.previewId,
    });

    expect(payload.error.details.reason).toBe('preview_mismatch');
    // The mismatch is caught before any plan read or write.
    expect(calls).toHaveLength(2);
  });

  it('rejects an unknown previewId', async () => {
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: recipe } }]);
    const client = await connectClient(apiClient);

    const payload = await expectConfirmationRequired(client, 'delete_recipe', {
      recipeId: RECIPE_ID,
      previewId: '8a1c6f2e-0f3b-4c1e-9a55-9d1c7d1e2b3a',
    });

    expect(payload.error.details.reason).toBe('stale_preview');
    expect(calls).toHaveLength(0);
  });

  it('rejects a previewId issued for a different entity of the same tool', async () => {
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: recipe } },
      { body: { success: true, data: [] } },
      { body: { success: true, data: otherRecipe } },
      { body: { success: true, data: [] } },
    ]);
    const client = await connectClient(apiClient);

    // Preview for recipe A.
    await expectConfirmationRequired(client, 'delete_recipe', { recipeId: RECIPE_ID });
    // Preview for recipe B — the human has seen only B here.
    const second = await expectConfirmationRequired(client, 'delete_recipe', {
      recipeId: OTHER_RECIPE_ID,
    });

    // Redeeming B's previewId against recipe A must be refused: the human
    // confirmed recipe B, not recipe A, and nothing may be deleted.
    const payload = await expectConfirmationRequired(client, 'delete_recipe', {
      recipeId: RECIPE_ID,
      previewId: second.error.details.previewId,
    });
    expect(payload.error.details.reason).toBe('target_mismatch');
    // Two read-only previews (each = recipe + plans read), no mutation at all.
    expect(calls.map((call) => call.method)).toEqual(['GET', 'GET', 'GET', 'GET']);
  });

  it('rejects a previewId redeemed against another plan of the same tool', async () => {
    const otherPlan = { ...plan, id: PLAN_ID.replace(/^./, 'd') };
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: plan } },
      { body: { success: true, data: otherPlan } },
    ]);
    const client = await connectClient(apiClient);

    const first = await expectConfirmationRequired(client, 'delete_meal_plan', {
      planId: PLAN_ID,
    });
    const payload = await expectConfirmationRequired(client, 'delete_meal_plan', {
      planId: otherPlan.id,
      previewId: first.error.details.previewId,
    });

    expect(payload.error.details.reason).toBe('target_mismatch');
    // One read-only preview; the refused call reads nothing and mutates nothing.
    expect(calls.map((call) => call.method)).toEqual(['GET']);
  });

  it('previews not_found when the item is already gone', async () => {
    const emptyPlan = { ...plan, items: [] };
    const { client: apiClient, calls } = stubClient([{ body: { success: true, data: emptyPlan } }]);
    const client = await connectClient(apiClient);

    const result = await client.callTool({
      name: 'remove_meal_plan_item',
      arguments: { planId: PLAN_ID, itemId: ITEM_ID },
    });

    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(calls.map((call) => call.method)).toEqual(['GET']);
  });
});

describe('destructive tools: after explicit confirmation', () => {
  it('delete_recipe executes once and the previewId cannot be replayed', async () => {
    const deleted = { ...recipe, deletedAt: '2026-11-30T09:00:00.000Z' };
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: recipe } },
      { body: { success: true, data: [] } },
      { body: { success: true, data: deleted } },
    ]);
    const client = await connectClient(apiClient);

    const first = await expectConfirmationRequired(client, 'delete_recipe', {
      recipeId: RECIPE_ID,
    });

    const result = await client.callTool({
      name: 'delete_recipe',
      arguments: { recipeId: RECIPE_ID, previewId: first.error.details.previewId },
    });
    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toMatchObject({
      id: RECIPE_ID,
      deletedAt: '2026-11-30T09:00:00.000Z',
    });
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      url: `http://api.test/api/planner/recipes/${RECIPE_ID}`,
    });

    // Replaying the consumed previewId must not fire another DELETE.
    const replay = await expectConfirmationRequired(client, 'delete_recipe', {
      recipeId: RECIPE_ID,
      previewId: first.error.details.previewId,
    });
    expect(replay.error.details.reason).toBe('stale_preview');
    // Two preview reads + one DELETE; the replay touched nothing.
    expect(calls).toHaveLength(3);
  });

  it('delete_meal_plan forwards the retry key and keeps the body empty', async () => {
    const key = '8a1c6f2e-0f3b-4c1e-9a55-9d1c7d1e2b3a';
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: plan } },
      { status: 200 },
    ]);
    const client = await connectClient(apiClient);

    const first = await expectConfirmationRequired(client, 'delete_meal_plan', {
      planId: PLAN_ID,
    });

    const result = await client.callTool({
      name: 'delete_meal_plan',
      arguments: {
        planId: PLAN_ID,
        previewId: first.error.details.previewId,
        idempotencyKey: key,
      },
    });

    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toBeNull();
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      url: `http://api.test/api/planner/plans/${PLAN_ID}`,
    });
    expect(calls.at(-1)?.headers['Idempotency-Key']).toBe(key);
    expect(calls.at(-1)?.body).toBeUndefined();
  });

  it('regenerate_shopping_list POSTs the regenerate route after confirmation', async () => {
    const rebuilt = {
      planId: PLAN_ID,
      items: [{ id: 's3', name: 'oats', quantity: '200', unit: 'g' }],
    };
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: shoppingList } },
      { body: { success: true, data: rebuilt } },
    ]);
    const client = await connectClient(apiClient);

    const first = await expectConfirmationRequired(client, 'regenerate_shopping_list', {
      planId: PLAN_ID,
    });

    const result = await client.callTool({
      name: 'regenerate_shopping_list',
      arguments: { planId: PLAN_ID, previewId: first.error.details.previewId },
    });

    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toEqual(rebuilt);
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      url: `http://api.test/api/planner/plans/${PLAN_ID}/shopping-list/regenerate`,
    });
    // Regeneration replaces data but never sends a body.
    expect(calls.at(-1)?.body).toBeUndefined();
    expect(calls.map((call) => call.method)).toEqual(['GET', 'POST']);
  });

  it('remove_meal_plan_item DELETEs after confirmation', async () => {
    const { client: apiClient, calls } = stubClient([
      { body: { success: true, data: plan } },
      { status: 200 },
    ]);
    const client = await connectClient(apiClient);

    const first = await expectConfirmationRequired(client, 'remove_meal_plan_item', {
      planId: PLAN_ID,
      itemId: ITEM_ID,
    });

    const result = await client.callTool({
      name: 'remove_meal_plan_item',
      arguments: {
        planId: PLAN_ID,
        itemId: ITEM_ID,
        previewId: first.error.details.previewId,
      },
    });

    expect(result.isError).toBeFalsy();
    expect(resultText(result)).toBeNull();
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      url: `http://api.test/api/planner/plans/${PLAN_ID}/items/${ITEM_ID}`,
    });
    expect(calls.map((call) => call.method)).toEqual(['GET', 'DELETE']);
  });
});
