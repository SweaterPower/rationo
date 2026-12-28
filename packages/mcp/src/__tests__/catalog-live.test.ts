import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RationoApiClient } from '../api-client.js';
import { liveEnv } from '../live-env.js';
import { createServer } from '../server.js';

/**
 * Whole tool catalogue against a REAL Rationo API (task R-3.7).
 *
 * The other suites prove each tool's wiring against a stubbed `fetch`; this one
 * proves that the catalogue as a whole still speaks to the live backend: the
 * advertised names and annotations, the argument schemas, every success path,
 * the pass-through of `version` → `If-Match` and `idempotencyKey` →
 * `Idempotency-Key`, and the confirmation gate on destructive tools.
 *
 * Runs only when `RATIONO_LIVE_API_URL` points at a running API, so a bare
 * checkout keeps `npm test` hermetic: without the variable every case here is
 * skipped, not red. The skip is only for `npm test`; a live run started through
 * `npm run test:live` fails loudly instead, because `vitest.live.config.ts`
 * refuses to start when the variable is missing (see `live-env.ts`, task R-C1).
 *
 *   RATIONO_LIVE_API_URL=http://localhost:3001 npm run test:live -w @rationo/mcp
 *
 * Inside the docker `app` container the api service is reachable as
 * `http://api:3001` (the published `localhost:3001` port is the host's). Writes
 * go to a fresh dev-mode user per run (auto-provisioned by the API), so runs
 * neither share the per-user rate-limit bucket nor trip each other's plan
 * cells; everything created is soft-deleted again in `afterAll`.
 */
const LIVE = liveEnv();
const LIVE_URL = LIVE?.apiUrl;
const LIVE_USER_ID = LIVE?.userId;

const describeLive = LIVE ? describe : describe.skip;

/** Names frozen by the catalog in `docs/mcp-strategy.md` §4 minus the unbuilt ones. */
const READ_TOOLS = [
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
];

const WRITE_TOOLS = [
  'add_meal_plan_item',
  'create_meal_plan',
  'create_recipe',
  'import_recipe',
  'update_meal_plan_item',
  'update_recipe',
];

const DESTRUCTIVE_TOOLS = [
  'delete_meal_plan',
  'delete_recipe',
  'regenerate_shopping_list',
  'remove_meal_plan_item',
];

const ALL_TOOLS = [...READ_TOOLS, ...WRITE_TOOLS, ...DESTRUCTIVE_TOOLS].sort();

/** Tools that take no arguments at all — they answer 200 for any live user. */
const NO_ARG_TOOLS = new Set(['list_recipes', 'list_meal_plans']);

type ToolResult = Awaited<ReturnType<Client['callTool']>>;

function payload(result: ToolResult): any {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]?.text ?? 'null');
}

/** Raw text of a tool result — for protocol-level refusals that carry no JSON. */
function rawText(result: ToolResult): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content[0]?.text ?? '';
}

/**
 * Calls a tool that is expected to be refused, tolerating both shapes the SDK
 * uses for an argument-schema miss: a rejected promise (protocol error) or an
 * `isError` result whose text is a plain `MCP error -32602: …` string.
 */
async function refusal(
  subject: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ result?: ToolResult; thrown?: Error }> {
  try {
    return { result: await subject.callTool({ name, arguments: args }) };
  } catch (error) {
    return { thrown: error as Error };
  }
}

interface Harness {
  client: Client;
  close: () => Promise<void>;
}

async function connectLive(): Promise<Harness> {
  const server = createServer({
    client: new RationoApiClient({
      apiUrl: LIVE_URL!,
      userId: LIVE_USER_ID,
      timeoutMs: 10_000,
    }),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: 'rationo-mcp-live-test', version: '0.0.0' });
  await client.connect(clientTransport);

  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describeLive('tool catalog against the live API (R-3.7)', () => {
  let harness: Harness;
  let client: Client;

  // Entities created by this run; soft-deleted again in `afterAll`.
  let recipeId: string;
  let secondRecipeId: string;
  let importedRecipeId: string | undefined;
  let externalId: string | undefined;
  let externalDetail: any;
  let planId: string;
  let itemId: string;

  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args });

  beforeAll(async () => {
    harness = await connectLive();
    client = harness.client;
  }, 30_000);

  afterAll(async () => {
    if (!client) return;
    // Best-effort cleanup so repeated runs start from an empty slate. Deleting
    // the plan first frees the recipe from its plan item guard.
    try {
      const plan = await call('delete_meal_plan', { planId });
      if (plan.isError) {
        await call('delete_meal_plan', {
          planId,
          previewId: payload(plan).error.details.previewId,
        });
      }
    } catch {
      // plan was never created
    }
    for (const id of [importedRecipeId, secondRecipeId, recipeId]) {
      if (!id) continue;
      try {
        const preview = await call('delete_recipe', { recipeId: id });
        if (preview.isError) {
          await call('delete_recipe', {
            recipeId: id,
            previewId: payload(preview).error.details.previewId,
          });
        }
      } catch {
        // already gone
      }
    }
    await harness.close();
  }, 30_000);

  it('reports the live API as reachable and authenticating', async () => {
    // A no-arg read is the cheapest end-to-end proof: config, bearer/dev header,
    // URL and envelope unwrapping in one call.
    const result = await call('list_recipes');

    expect(result.isError).toBeFalsy();
    expect(Array.isArray(payload(result))).toBe(true);
  });

  it('advertises exactly the catalog with honest annotations', async () => {
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual(ALL_TOOLS);

    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    for (const name of READ_TOOLS) {
      expect(byName.get(name)?.annotations?.readOnlyHint, `${name} must be read-only`).toBe(true);
    }
    for (const name of WRITE_TOOLS) {
      const annotations = byName.get(name)?.annotations;
      expect(annotations?.readOnlyHint, `${name} must be a write`).toBe(false);
      expect(annotations?.destructiveHint, `${name} must not claim destructive`).toBe(false);
    }
    for (const name of DESTRUCTIVE_TOOLS) {
      const annotations = byName.get(name)?.annotations;
      expect(annotations?.readOnlyHint, `${name} must be a write`).toBe(false);
      expect(annotations?.destructiveHint, `${name} must warn the client`).toBe(true);
    }

    // Every tool carries a description an LLM can branch on.
    for (const tool of tools) {
      expect(tool.description?.length ?? 0, `${tool.name} needs a description`).toBeGreaterThan(20);
    }
  });

  it('rejects empty arguments for every tool that needs them, before any call', async () => {
    // The SDK validates the advertised input schema, so a missing id is refused
    // as a protocol-level -32602 — not sent to the backend as a 404/500.
    for (const name of ALL_TOOLS) {
      if (NO_ARG_TOOLS.has(name)) continue;
      const { result, thrown } = await refusal(client, name);
      const text = thrown ? thrown.message : rawText(result!);
      expect(thrown !== undefined || result!.isError, `${name} accepted empty arguments`).toBe(
        true,
      );
      expect(text, `${name} must fail schema validation`).toMatch(/-32602|validation error/i);
    }
  });

  it('surfaces backend-side rule violations as typed invalid_params', async () => {
    // These pass the client-side schema and are refused by the API's own rules,
    // which is the path that must arrive as `invalid_params`, not as a 500.
    const backwards = await call('create_meal_plan', {
      startDate: '2027-05-10',
      endDate: '2027-05-01',
    });
    expect(backwards.isError).toBe(true);
    expect(payload(backwards)).toMatchObject({ error: { code: 'invalid_params', status: 400 } });

    const plans = payload(await call('list_meal_plans'));
    expect(plans.map((row: { startDate: string }) => row.startDate)).not.toContain('2027-05-10');
  });

  it('create_recipe writes through and lands in the live listings', async () => {
    const created = await call('create_recipe', {
      title: `R-3.7 live catalog ${Date.now()}`,
      servings: 2,
      ingredients: ['1 cup oats', '200 ml milk'],
      instructions: ['Cook the oats in the milk.'],
    });

    expect(created.isError).toBeFalsy();
    const recipe = payload(created);
    expect(recipe.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(recipe.version).toBe(1);
    expect(recipe.userId).toBe(LIVE_USER_ID);
    recipeId = recipe.id;

    const list = payload(await call('list_recipes'));
    expect(list.map((row: { id: string }) => row.id)).toContain(recipeId);

    const fetched = payload(await call('get_recipe', { recipeId }));
    expect(fetched).toMatchObject({ id: recipeId, title: recipe.title });
  });

  it('get_recipe maps an unknown id to not_found', async () => {
    const result = await call('get_recipe', {
      recipeId: '11111111-2222-4333-8444-555555555555',
    });

    expect(result.isError).toBe(true);
    expect(payload(result)).toMatchObject({ error: { code: 'not_found', status: 404 } });
  });

  it('search_recipes returns external hits with a sourceUrl (R-8.3)', async () => {
    const result = await call('search_recipes', { query: 'chicken', maxResults: 3 });

    expect(result.isError).toBeFalsy();
    const results = payload(result);
    expect(Array.isArray(results)).toBe(true);
    expect(results.length).toBeGreaterThan(0);
    const hit =
      results.find((row: { source: string }) => row.source === 'spoonacular') ?? results[0];
    expect(hit.id).toMatch(/^(spoonacular|spoonacular)-.+$/);
    expect(hit.sourceUrl).toEqual(expect.any(String));
    expect(hit.sourceUrl).toMatch(/^https?:\/\//);
    externalId = hit.id;
  });

  it('get_external_recipe returns ingredients with measures and instructions', async () => {
    expect(externalId).toBeDefined();
    const result = await call('get_external_recipe', { externalId: externalId! });

    expect(result.isError).toBeFalsy();
    externalDetail = payload(result);
    expect(externalDetail.id).toBe(externalId);
    expect(externalDetail.sourceUrl).toMatch(/^https?:\/\//);
    expect(Array.isArray(externalDetail.ingredients)).toBe(true);
    expect(externalDetail.ingredients.length).toBeGreaterThan(0);
    expect(externalDetail.ingredients[0]).toMatchObject({
      name: expect.any(String),
      measure: expect.any(String),
    });
    expect(Array.isArray(externalDetail.instructions)).toBe(true);
    expect(externalDetail.instructions.length).toBeGreaterThan(0);
  });

  it('import_recipe stores provenance fields on the local recipe', async () => {
    expect(externalDetail).toBeDefined();
    const result = await call('import_recipe', { externalId: externalId! });

    expect(result.isError).toBeFalsy();
    const created = payload(result);
    importedRecipeId = created.id;
    expect(created).toMatchObject({
      title: externalDetail.title,
      sourceType: externalDetail.source,
      sourceId: externalDetail.sourceId,
      sourceUrl: externalDetail.sourceUrl,
    });
    expect(created.ingredients.length).toBeGreaterThan(0);
  });

  it('search_my_recipes finds the imported recipe locally', async () => {
    expect(importedRecipeId).toBeDefined();
    const result = await call('search_my_recipes', {
      query: String(externalDetail.title).split(/\s+/)[0],
    });

    expect(result.isError).toBeFalsy();
    const ids = payload(result).map((row: { id: string }) => row.id);
    expect(ids).toContain(importedRecipeId);
  });

  it('validate_recipe returns numbers or an honest no_api_key warning', async () => {
    const result = await call('validate_recipe', {
      recipeId: importedRecipeId ?? 'live-test',
      ingredients: ['200 g rice', '150 g chicken breast'],
      servings: 2,
      claimedNutrition: { calories: 600, protein: 45, fat: 12, carbs: 70 },
    });

    expect(result.isError).toBeFalsy();
    const data = payload(result);
    if (data.status === 'failed') {
      expect(data.warnings.map((warning: { type: string }) => warning.type)).toContain(
        'no_api_key',
      );
    } else {
      expect(data.nutrition.calories.actual).toEqual(expect.any(Number));
    }
  });

  it('create_recipe replays the same Idempotency-Key instead of writing twice', async () => {
    const idempotencyKey = randomUUID();
    const title = `R-3.7 idempotent ${Date.now()}`;

    const first = payload(await call('create_recipe', { title, idempotencyKey }));
    const second = payload(await call('create_recipe', { title, idempotencyKey }));

    expect(second.id).toBe(first.id);
    secondRecipeId = first.id;
  });

  it('update_recipe passes version as If-Match and reports a lost race as conflict', async () => {
    const updated = await call('update_recipe', {
      recipeId,
      version: 1,
      title: `R-3.7 live catalog (edited) ${Date.now()}`,
    });

    expect(updated.isError).toBeFalsy();
    expect(payload(updated).version).toBe(2);

    // Reusing version 1 now has to lose: the API compares it against version 2.
    const stale = await call('update_recipe', { recipeId, version: 1, title: 'stale write' });

    expect(stale.isError).toBe(true);
    expect(payload(stale)).toMatchObject({
      error: { code: 'conflict', status: 409, details: { your_version: 1 } },
    });
    expect(payload(stale).error.details.current.version).toBe(2);

    // The refused write really did not land.
    const fetched = payload(await call('get_recipe', { recipeId }));
    expect(fetched.title).not.toBe('stale write');
  });

  it('create_meal_plan + add_meal_plan_item place a meal in a live cell', async () => {
    const plan = payload(
      await call('create_meal_plan', {
        title: `R-3.7 live plan ${Date.now()}`,
        startDate: '2027-03-01',
        endDate: '2027-03-03',
      }),
    );
    expect(plan.id).toMatch(/^[0-9a-f-]{36}$/);
    planId = plan.id;

    const item = payload(
      await call('add_meal_plan_item', {
        planId,
        recipeId,
        date: '2027-03-01',
        mealSlot: 'breakfast',
        servingsPlanned: 2,
      }),
    );
    expect(item).toMatchObject({ mealPlanId: planId, recipeId, date: '2027-03-01' });
    itemId = item.id;

    const detail = payload(await call('get_meal_plan', { planId }));
    expect(detail.items.map((row: { id: string }) => row.id)).toEqual([itemId]);
  });

  it('add_meal_plan_item refuses an occupied cell with conflict', async () => {
    const result = await call('add_meal_plan_item', {
      planId,
      recipeId,
      date: '2027-03-01',
      mealSlot: 'breakfast',
    });

    expect(result.isError).toBe(true);
    expect(payload(result)).toMatchObject({ error: { code: 'conflict', status: 409 } });
  });

  it('update_meal_plan_item moves the meal and leaves the old cell free', async () => {
    const moved = payload(
      await call('update_meal_plan_item', { planId, itemId, mealSlot: 'dinner' }),
    );
    expect(moved).toMatchObject({ id: itemId, mealSlot: 'dinner' });

    // The old cell is free again, so a second item may take it.
    const replacement = payload(
      await call('add_meal_plan_item', {
        planId,
        recipeId: secondRecipeId,
        date: '2027-03-01',
        mealSlot: 'breakfast',
      }),
    );
    expect(replacement.mealSlot).toBe('breakfast');
  });

  it('list_shopping_list reads the derived list; regenerate needs confirmation', async () => {
    // A list is only derived when it is regenerated, so a fresh plan starts empty.
    const before = payload(await call('list_shopping_list', { planId }));
    expect(before).toMatchObject({ planId, items: [] });

    // Without a previewId the destructive tool is read-only (contract §5).
    const guarded = await call('regenerate_shopping_list', { planId });
    expect(guarded.isError).toBe(true);
    expect(payload(guarded)).toMatchObject({
      error: {
        code: 'confirmation_required',
        details: { preview: { operation: 'regenerate_shopping_list', affected_count: 0 } },
      },
    });

    const previewId = payload(guarded).error.details.previewId;
    const regenerated = await call('regenerate_shopping_list', { planId, previewId });
    expect(regenerated.isError).toBeFalsy();
    expect(payload(regenerated).planId).toBe(planId);

    // Now the recipe's ingredients are really there.
    const after = payload(await call('list_shopping_list', { planId }));
    expect(after.items.length).toBeGreaterThan(0);
    expect(after.items.map((line: { name: string }) => line.name.toLowerCase())).toEqual(
      expect.arrayContaining(['oats']),
    );
  });

  it('remove_meal_plan_item previews, then removes after confirmation', async () => {
    const guarded = await call('remove_meal_plan_item', { planId, itemId });
    expect(guarded.isError).toBe(true);
    const { previewId, preview } = payload(guarded).error.details;
    expect(preview).toMatchObject({ operation: 'remove_meal_plan_item', affected_count: 1 });

    // A preview issued for this item cannot be redeemed for another one.
    const mismatched = await call('remove_meal_plan_item', {
      planId,
      itemId: randomUUID(),
      previewId,
    });
    expect(payload(mismatched)).toMatchObject({
      error: { code: 'confirmation_required', details: { reason: 'target_mismatch' } },
    });

    // The refused redemption consumed nothing; the real one still needs a fresh preview.
    const fresh = await call('remove_meal_plan_item', { planId, itemId });
    const removed = await call('remove_meal_plan_item', {
      planId,
      itemId,
      previewId: payload(fresh).error.details.previewId,
    });
    expect(removed.isError).toBeFalsy();

    const detail = payload(await call('get_meal_plan', { planId }));
    expect(detail.items.map((row: { id: string }) => row.id)).not.toContain(itemId);
  });

  it('delete_meal_plan previews its meals, then soft-deletes the plan', async () => {
    const guarded = await call('delete_meal_plan', { planId });
    expect(guarded.isError).toBe(true);
    const { previewId, preview } = payload(guarded).error.details;
    // One plan + its one remaining meal, with the restore window promised.
    expect(preview.affected_count).toBe(2);
    expect(preview.recoverable_until).toEqual(expect.any(String));

    const deleted = await call('delete_meal_plan', { planId, previewId });
    expect(deleted.isError).toBeFalsy();

    const gone = await call('get_meal_plan', { planId });
    expect(payload(gone)).toMatchObject({ error: { code: 'not_found', status: 404 } });
    const listed = payload(await call('list_meal_plans'));
    expect(listed.map((row: { id: string }) => row.id)).not.toContain(planId);
  });

  it('delete_recipe warns instead of promising a delete the API would refuse', async () => {
    // A fresh recipe is placed in a fresh plan, so the delete preview has to say
    // "NOT deletable" rather than claim the meals will survive.
    const doomed = payload(await call('create_recipe', { title: `R-3.7 blocking ${Date.now()}` }));
    const plan = payload(
      await call('create_meal_plan', {
        title: `R-3.7 blocking plan ${Date.now()}`,
        startDate: '2027-04-01',
        endDate: '2027-04-02',
      }),
    );
    await call('add_meal_plan_item', {
      planId: plan.id,
      recipeId: doomed.id,
      date: '2027-04-01',
      mealSlot: 'lunch',
    });

    const guarded = await call('delete_recipe', { recipeId: doomed.id });
    expect(guarded.isError).toBe(true);
    const { previewId, preview } = payload(guarded).error.details;
    expect(preview.warning).toMatch(/NOT deletable/);

    // Confirming anyway surfaces the API's own 409 as a typed conflict.
    const refused = await call('delete_recipe', { recipeId: doomed.id, previewId });
    expect(payload(refused)).toMatchObject({ error: { code: 'conflict', status: 409 } });

    // Clean up: drop the plan (which frees the recipe), then the recipe.
    const planPreview = await call('delete_meal_plan', { planId: plan.id });
    await call('delete_meal_plan', {
      planId: plan.id,
      previewId: payload(planPreview).error.details.previewId,
    });
    const recipePreview = await call('delete_recipe', { recipeId: doomed.id });
    const deleted = await call('delete_recipe', {
      recipeId: doomed.id,
      previewId: payload(recipePreview).error.details.previewId,
    });
    expect(deleted.isError).toBeFalsy();
  });
});
