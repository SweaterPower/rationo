import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { RationoApiError } from './api-client.js';

/**
 * Read tools (R-3.3) and write tools (R-3.4).
 *
 * Every tool is a thin wrapper over one REST call: validate arguments with Zod,
 * call the API, hand the raw entity back as JSON. No caching and no derived
 * logic — the backend stays the single source of truth
 * (`docs/llm-agent-contract.md` §1).
 *
 * Names follow the tool catalog in `docs/mcp-strategy.md` §4. Paths follow the
 * routes that actually exist today (`/api/planner/*`); the doc's `/v1/...`
 * spelling is not implemented yet (tracked as R-B6).
 *
 * Write tools carry no domain rules of their own: ownership, plan-range checks
 * and cell uniqueness are enforced by the API and surface here as typed errors.
 * Concurrency (`version` → `If-Match`) and retry safety (`idempotencyKey` →
 * `Idempotency-Key`) are pure pass-through: both travel as headers and never
 * enter the JSON body (contract §4, §6). Confirmation gating for destructive
 * tools is R-3.6.
 */
const RECIPES_PATH = '/api/planner/recipes';
const PLANS_PATH = '/api/planner/plans';

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');
const mealSlot = z.enum(['breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2']);

/**
 * Retry key accepted by every mutating tool (contract §6). It goes into the
 * `Idempotency-Key` header, never into the body, and the tool schema documents
 * that the agent should reuse one key per logical retry.
 */
const idempotencyKey = z
  .string()
  .uuid()
  .optional()
  .describe(
    'UUID for safe retries. Reuse the same value when retrying the same ' +
      'logical operation: the API replays the first response instead of writing twice.',
  );

/** Just the read capability a tool needs; keeps tests free of a real client. */
export interface ReadClient {
  get<T>(path: string): Promise<T>;
}

/** Full surface the write tools need; the API client implements both. */
export interface WriteClient extends ReadClient {
  post<T>(path: string, body?: unknown, options?: MutationOptions): Promise<T>;
  patch<T>(path: string, body?: unknown, version?: number, options?: MutationOptions): Promise<T>;
  delete<T>(path: string, options?: MutationOptions): Promise<T>;
}

/** Headers that never become part of the JSON body (contract §4, §6). */
export interface MutationOptions {
  idempotencyKey?: string;
}

function textResult(payload: unknown) {
  // `undefined` means the API answered a mutation with an empty body; `null` is
  // the tool-level "nothing to return" so the content block stays valid JSON.
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload ?? null, null, 2) }],
  };
}

/**
 * Runs one API call, converting a typed REST failure into a tool result with
 * `isError: true`. The SDK leaves `isError` results alone, so the agent gets a
 * machine-readable code instead of an MCP protocol error.
 */
async function runTool<T>(fn: () => Promise<T>) {
  try {
    return textResult(await fn());
  } catch (error) {
    if (error instanceof RationoApiError) {
      return { ...textResult(error.toToolError()), isError: true };
    }
    return {
      ...textResult({
        ok: false,
        error: {
          code: 'internal_error' as const,
          message: 'Rationo MCP tool failed unexpectedly. Try again in a moment.',
          details: { cause: error instanceof Error ? error.name : 'unknown' },
        },
      }),
      isError: true,
    };
  }
}

export function registerReadTools(server: McpServer, client: ReadClient): void {
  server.registerTool(
    'list_recipes',
    {
      title: 'List recipes',
      description:
        "List the authenticated user's live recipes (soft-deleted ones are hidden). " +
        'Returns full recipe records ordered by title.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => runTool(() => client.get(RECIPES_PATH)),
  );

  server.registerTool(
    'get_recipe',
    {
      title: 'Get recipe',
      description: 'Fetch one recipe by id. Fails with code `not_found` when it does not exist.',
      inputSchema: { recipeId: uuid.describe('Recipe UUID') },
      annotations: { readOnlyHint: true },
    },
    ({ recipeId }) => runTool(() => client.get(`${RECIPES_PATH}/${encodeURIComponent(recipeId)}`)),
  );

  server.registerTool(
    'list_meal_plans',
    {
      title: 'List meal plans',
      description:
        "List the authenticated user's meal plans, newest start date first, with `itemCount` " +
        'for each plan.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => runTool(() => client.get(PLANS_PATH)),
  );

  server.registerTool(
    'get_meal_plan',
    {
      title: 'Get meal plan',
      description:
        'Fetch one meal plan with its live items, ordered by date and meal slot. Fails with ' +
        'code `not_found` when the plan does not exist or is not owned by the user.',
      inputSchema: { planId: uuid.describe('Meal plan UUID') },
      annotations: { readOnlyHint: true },
    },
    ({ planId }) => runTool(() => client.get(`${PLANS_PATH}/${encodeURIComponent(planId)}`)),
  );

  server.registerTool(
    'list_shopping_list',
    {
      title: 'List shopping list',
      description:
        'Read the shopping list derived from a meal plan: one line per aggregated ingredient, ' +
        "with `checked` preserving the user's progress.",
      inputSchema: { planId: uuid.describe('Meal plan UUID') },
      annotations: { readOnlyHint: true },
    },
    ({ planId }) =>
      runTool(() => client.get(`${PLANS_PATH}/${encodeURIComponent(planId)}/shopping-list`)),
  );
}

/** Recipe fields a create/update may set; mirrors `createRecipeSchema` in the API. */
const recipeFields = {
  title: z.string().min(1).max(500).describe('Recipe title'),
  servings: z.number().int().min(1).max(100).nullable().optional(),
  prepTimeMinutes: z.number().int().min(0).max(10_000).nullable().optional(),
  cookTimeMinutes: z.number().int().min(0).max(10_000).nullable().optional(),
  ingredients: z
    .array(z.string().max(500))
    .max(200)
    .optional()
    .describe('One free-text line per ingredient'),
  instructions: z.array(z.string().max(2000)).max(100).optional(),
  cuisine: z.array(z.string().max(100)).max(20).optional(),
  dietLabels: z.array(z.string().max(100)).max(20).optional(),
  nutritionClaimed: z.record(z.string(), z.unknown()).nullable().optional(),
  sourceUrl: z.string().url().max(2000).nullable().optional(),
  imageUrl: z.string().url().max(2000).nullable().optional(),
};

/**
 * Write tools (tasks R-3.4, R-3.5).
 *
 * Each one is a single REST mutation. They intentionally do not read-then-write
 * on the agent's behalf: the contract (§1) makes the agent do the fresh read and
 * pass the version back, so a lost race surfaces as `conflict` instead of being
 * silently overwritten. `remove_meal_plan_item` is a soft delete server-side.
 *
 * `idempotencyKey` makes retries safe (contract §6), but it does not make a tool
 * idempotent by itself: a second call without a key still writes a duplicate
 * (create) or fails (update → 409, delete → 404). `idempotentHint` therefore
 * stays false wherever a blind retry would create or lose data; it is true only
 * where the tool's effect is a set-to-value (item move) or an already-gone row.
 */
export function registerWriteTools(server: McpServer, client: WriteClient): void {
  server.registerTool(
    'create_recipe',
    {
      title: 'Create recipe',
      description:
        'Create a recipe owned by the authenticated user. Only `title` is required; ' +
        'omitted list fields default to empty arrays. Returns the created recipe with ' +
        'its `id` and `version`.',
      inputSchema: { ...recipeFields, idempotencyKey },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    ({ idempotencyKey: key, ...body }) =>
      runTool(() => client.post(RECIPES_PATH, body, { idempotencyKey: key })),
  );

  server.registerTool(
    'update_recipe',
    {
      title: 'Update recipe',
      description:
        'Patch fields of an existing recipe. Read the recipe first, then pass its `version`: ' +
        'the update is applied only if the stored version still matches, otherwise the tool ' +
        'fails with code `conflict` and returns both versions. Omitted fields are left alone.',
      inputSchema: {
        recipeId: uuid.describe('Recipe UUID'),
        version: z.number().int().min(1).describe('Version you read; guards against lost updates'),
        ...recipeFields,
        title: recipeFields.title.optional(),
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    ({ recipeId, version, idempotencyKey: key, ...patch }) =>
      runTool(() =>
        client.patch(`${RECIPES_PATH}/${encodeURIComponent(recipeId)}`, patch, version, {
          idempotencyKey: key,
        }),
      ),
  );

  server.registerTool(
    'create_meal_plan',
    {
      title: 'Create meal plan',
      description:
        'Create an active meal plan for a date range (inclusive). `endDate` must not be ' +
        'before `startDate`. Returns the plan with its `id` and `version`.',
      inputSchema: {
        title: z.string().max(255).nullable().optional(),
        startDate: isoDate.describe('First day, YYYY-MM-DD'),
        endDate: isoDate.describe('Last day, YYYY-MM-DD'),
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    ({ idempotencyKey: key, ...body }) =>
      runTool(() => client.post(PLANS_PATH, body, { idempotencyKey: key })),
  );

  server.registerTool(
    'add_meal_plan_item',
    {
      title: 'Place a meal in a plan cell',
      description:
        'Place a recipe into one (date, meal slot) cell of a plan. A cell holds one meal: ' +
        'if it is already taken the tool fails with code `conflict` — move or remove that ' +
        'item first instead of overwriting it. The date must fall inside the plan range.',
      inputSchema: {
        planId: uuid.describe('Meal plan UUID'),
        recipeId: uuid.describe('Recipe UUID to place'),
        date: isoDate.describe('Day inside the plan range, YYYY-MM-DD'),
        mealSlot: mealSlot.describe('Meal slot of the cell'),
        servingsPlanned: z.number().int().min(1).max(50).optional().describe('Defaults to 1'),
        notes: z.string().max(1000).nullable().optional(),
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    ({ planId, idempotencyKey: key, ...body }) =>
      runTool(() =>
        client.post(`${PLANS_PATH}/${encodeURIComponent(planId)}/items`, body, {
          idempotencyKey: key,
        }),
      ),
  );

  server.registerTool(
    'update_meal_plan_item',
    {
      title: 'Move or edit a plan item',
      description:
        'Move an item to another (date, meal slot) cell, or change its planned servings and ' +
        'notes. Moving onto an occupied cell fails with code `conflict`. At least one field ' +
        'besides the ids is required.',
      inputSchema: {
        planId: uuid.describe('Meal plan UUID'),
        itemId: uuid.describe('Plan item UUID'),
        date: isoDate.optional().describe('New day, YYYY-MM-DD'),
        mealSlot: mealSlot.optional().describe('New meal slot'),
        servingsPlanned: z.number().int().min(1).max(50).optional(),
        notes: z.string().max(1000).nullable().optional(),
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    ({ planId, itemId, idempotencyKey: key, ...patch }) =>
      runTool(() =>
        client.patch(
          `${PLANS_PATH}/${encodeURIComponent(planId)}/items/${encodeURIComponent(itemId)}`,
          patch,
          undefined,
          { idempotencyKey: key },
        ),
      ),
  );

  server.registerTool(
    'remove_meal_plan_item',
    {
      title: 'Remove a plan item',
      description:
        'Remove one meal from a plan (soft delete; the row is kept for history). The ' +
        'shopping list stops counting it. Fails with code `not_found` when the item is ' +
        'already gone or belongs to another plan.',
      inputSchema: {
        planId: uuid.describe('Meal plan UUID'),
        itemId: uuid.describe('Plan item UUID'),
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    ({ planId, itemId, idempotencyKey: key }) =>
      runTool(() =>
        client.delete(
          `${PLANS_PATH}/${encodeURIComponent(planId)}/items/${encodeURIComponent(itemId)}`,
          { idempotencyKey: key },
        ),
      ),
  );
}
