import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { RationoApiError } from './api-client.js';
import { ConfirmationGate, type PreviewItem, type PreviewPayload } from './confirmation.js';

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
 * enter the JSON body (contract §4, §6).
 *
 * Destructive tools (R-3.6) sit behind a confirmation gate (contract §5): a
 * call without `previewId` performs read-only preview of what would be
 * affected and refuses to execute; the human must confirm, then the agent
 * re-calls with the single-use `previewId` (`confirmation.ts`).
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
export const idempotencyKey = z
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
export async function runTool<T>(fn: () => Promise<T>) {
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
 * silently overwritten. The destructive tools (`remove_meal_plan_item`,
 * `delete_recipe`, `delete_meal_plan`, `regenerate_shopping_list`) live in
 * `registerDestructiveTools` behind the confirmation gate.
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
}

// ── Destructive tools (R-3.6): preview + explicit confirmation ─────────────

/** Entities shown verbatim in a preview before it gets unreadable (contract §5). */
const PREVIEW_ITEM_CAP = 20;

/** Soft-delete recovery window promised by contract §7 (restore endpoint). */
const RECOVERY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const previewIdArg = z
  .string()
  .uuid()
  .optional()
  .describe(
    'Single-use id from the preview this tool returned. Pass it ONLY after the human ' +
      'explicitly confirmed ("yes" / "подтверждаю"), and only with the exact same arguments ' +
      'the preview was built for — the id is bound to them and is rejected for any other ' +
      'entity. Omit it to get a preview instead of executing. Previews expire after 10 minutes.',
  );

interface RecipeRecord {
  id: string;
  title?: string | null;
}

interface PlanItemRecord {
  id: string;
  date: string;
  mealSlot: string;
  recipeId?: string | null;
}

interface PlanRecord {
  id: string;
  title?: string | null;
  startDate?: string;
  endDate?: string;
  itemCount?: number;
  items?: PlanItemRecord[];
}

interface ShoppingLineRecord {
  id: string;
  name: string;
  quantity?: string | null;
  unit?: string | null;
}

function recoveryDate(): string {
  return new Date(Date.now() + RECOVERY_WINDOW_MS).toISOString();
}

function planLabel(plan: PlanRecord): string {
  return plan.title ?? `${plan.startDate ?? '?'}–${plan.endDate ?? '?'}`;
}

function itemLabel(item: PlanItemRecord): string {
  return `${item.date} ${item.mealSlot}`;
}

function lineLabel(line: ShoppingLineRecord): string {
  const amount = [line.quantity, line.unit].filter((part) => part).join(' ');
  return amount ? `${amount} ${line.name}` : line.name;
}

/** Caps a preview listing and reports whether anything was left out. */
function capItems(items: PreviewItem[]): { items: PreviewItem[]; truncated: boolean } {
  return items.length > PREVIEW_ITEM_CAP
    ? { items: items.slice(0, PREVIEW_ITEM_CAP), truncated: true }
    : { items, truncated: false };
}

function truncateNote(truncated: boolean, total: number): string {
  return truncated
    ? ` Preview lists the first ${PREVIEW_ITEM_CAP} of ${total} affected entities.`
    : '';
}

/**
 * Enforces the contract §5 confirmation flow around one destructive call.
 *
 * Without a `previewId` nothing is mutated: the preview is built from read-only
 * calls and returned inside a typed `confirmation_required` error together with
 * the id the agent must pass back after the human confirmed. `gate.consume`
 * rejects missing, stale, reused or mismatched ids before any mutation runs;
 * the id is bound to the fingerprint of the arguments the preview showed
 * (`target`), so confirming one entity can never execute against another.
 */
async function ensureConfirmed(
  gate: ConfirmationGate,
  operation: string,
  previewId: string | undefined,
  target: string,
  buildPreview: () => Promise<PreviewPayload>,
): Promise<void> {
  if (previewId === undefined) {
    const preview = await buildPreview();
    const issuedId = gate.issue(preview, target);
    throw new RationoApiError(
      'confirmation_required',
      `${operation} was not executed — destructive tools require explicit human confirmation. ` +
        'Show the preview to the human, wait for a clear "yes" / "подтверждаю", then call ' +
        'this tool again with the previewId. Previews are single-use and expire in 10 minutes.',
      0,
      {
        previewId: issuedId,
        preview,
        instruction:
          'Show details.preview to the human and wait for an explicit "yes" / "подтверждаю" ' +
          'before calling this tool again with details.previewId. Never guess confirmation.',
      },
    );
  }
  gate.consume(previewId, operation, target);
}

/**
 * Argument fingerprint a preview id is bound to: the tool name plus the ids of
 * the entities the preview showed. Redeeeming a confirmation for anything else
 * is refused (`target_mismatch`).
 */
function targetOf(operation: string, ...entityIds: string[]): string {
  return [operation, ...entityIds].join(' ');
}

/** Live meal plans that still use the recipe and therefore block its delete. */
async function findBlockingPlans(client: ReadClient, recipeId: string): Promise<string[]> {
  const plans = await client.get<PlanRecord[]>(PLANS_PATH);
  const blockers: string[] = [];
  for (const plan of Array.isArray(plans) ? plans : []) {
    // Only plans with meals can reference a recipe; skip the detail call otherwise.
    const items =
      plan.items ??
      ((plan.itemCount ?? 0) > 0
        ? ((await client.get<PlanRecord>(`${PLANS_PATH}/${encodeURIComponent(plan.id)}`)).items ??
          [])
        : []);
    if (items.some((item) => item.recipeId === recipeId)) {
      blockers.push(planLabel(plan));
      if (blockers.length >= PREVIEW_ITEM_CAP) break;
    }
  }
  return blockers;
}

async function deleteRecipePreview(client: ReadClient, recipeId: string): Promise<PreviewPayload> {
  const recipe = await client.get<RecipeRecord>(`${RECIPES_PATH}/${encodeURIComponent(recipeId)}`);
  const blockers = await findBlockingPlans(client, recipeId);
  if (blockers.length > 0) {
    // Contract §5: a faithful summary must not promise a delete the API will
    // refuse — PlannerService.deleteRecipe answers 409 while the recipe is
    // still placed in a live plan.
    return {
      operation: 'delete_recipe',
      affected_count: 1,
      items: [{ id: recipe.id ?? recipeId, title: recipe.title ?? 'Untitled recipe' }],
      warning:
        `NOT deletable yet: this recipe is still used in live meal plan(s) ${blockers
          .map((label) => `"${label}"`)
          .join(', ')}. The API refuses to delete it while it is placed (409) — remove it ` +
        'from those plans first, then run the delete again. Nothing will be deleted if you ' +
        'confirm now.',
    };
  }
  return {
    operation: 'delete_recipe',
    affected_count: 1,
    items: [{ id: recipe.id ?? recipeId, title: recipe.title ?? 'Untitled recipe' }],
    warning:
      'Soft delete: the recipe disappears from listings and no live meal plan uses it, so ' +
      'nothing else changes. The API has no restore endpoint for recipes yet (contract §7) ' +
      '— only an operator can bring it back.',
  };
}

async function deleteMealPlanPreview(client: ReadClient, planId: string): Promise<PreviewPayload> {
  const plan = await client.get<PlanRecord>(`${PLANS_PATH}/${encodeURIComponent(planId)}`);
  const items = plan.items ?? [];
  const listing = capItems([
    { id: plan.id ?? planId, title: planLabel(plan) },
    ...items.map((item) => ({ id: item.id, title: itemLabel(item) })),
  ]);
  return {
    operation: 'delete_meal_plan',
    affected_count: items.length + 1,
    items: listing.items,
    recoverable_until: recoveryDate(),
    warning:
      `Soft delete: the plan and its ${items.length} meal(s) disappear from listings but can ` +
      'be restored within 30 days (POST /plans/{id}/restore). The shopping list goes with ' +
      `the plan.${truncateNote(listing.truncated, items.length + 1)}`,
  };
}

async function removeItemPreview(
  client: ReadClient,
  planId: string,
  itemId: string,
): Promise<PreviewPayload> {
  const plan = await client.get<PlanRecord>(`${PLANS_PATH}/${encodeURIComponent(planId)}`);
  const item = (plan.items ?? []).find((candidate) => candidate.id === itemId);
  if (!item) {
    throw new RationoApiError(
      'not_found',
      'Plan item not found in this plan: it is already gone or belongs to another plan.',
      404,
    );
  }
  return {
    operation: 'remove_meal_plan_item',
    affected_count: 1,
    items: [{ id: item.id, title: itemLabel(item) }],
    warning:
      'Soft delete: the meal leaves the plan cell and the shopping list stops counting it. ' +
      'Plan items have no restore endpoint (contract §7) — only a whole-plan restore brings ' +
      'it back.',
  };
}

async function regeneratePreview(client: ReadClient, planId: string): Promise<PreviewPayload> {
  const list = await client.get<{ planId: string; items: ShoppingLineRecord[] }>(
    `${PLANS_PATH}/${encodeURIComponent(planId)}/shopping-list`,
  );
  const lines = list.items ?? [];
  const listing = capItems(lines.map((line) => ({ id: line.id, title: lineLabel(line) })));
  return {
    operation: 'regenerate_shopping_list',
    affected_count: lines.length,
    items: listing.items,
    warning:
      `The shopping list is recomputed from the plan's current meals: these ${lines.length} ` +
      'line(s) are replaced by a fresh set. Checked ticks survive only for lines whose ' +
      'ingredient name and unit stay the same. There is no undo — the old lines are ' +
      `soft-deleted with no restore endpoint.${truncateNote(listing.truncated, lines.length)}`,
  };
}

/**
 * Destructive tools (task R-3.6).
 *
 * Every tool here is gated: without `previewId` the call is read-only and
 * returns a preview (contract §5) instead of executing; with a fresh,
 * single-use `previewId` it performs exactly one soft-deleting or replacing
 * REST mutation. The preview id is bound to the tool name and to the argument
 * fingerprint of the previewed call and expires, so a stale confirmation cannot
 * be replayed against a later state — or against another entity.
 *
 * Preview building reads through the same API as the read tools — no caching,
 * no shadow state beyond the one-shot preview ids in `ConfirmationGate`.
 */
export function registerDestructiveTools(
  server: McpServer,
  client: WriteClient,
  gate: ConfirmationGate = new ConfirmationGate(),
): void {
  server.registerTool(
    'delete_recipe',
    {
      title: 'Delete a recipe',
      description:
        'Soft-delete a recipe owned by the authenticated user (it disappears from listings). ' +
        'DESTRUCTIVE — calling without `previewId` deletes nothing and returns a preview of ' +
        'what would be affected. Show the preview to the human, wait for an explicit ' +
        '"yes" / "подтверждаю", then call again with that `previewId` (single-use, expires ' +
        'in 10 minutes).',
      inputSchema: {
        recipeId: uuid.describe('Recipe UUID'),
        previewId: previewIdArg,
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    ({ recipeId, previewId, idempotencyKey: key }) =>
      runTool(async () => {
        await ensureConfirmed(
          gate,
          'delete_recipe',
          previewId,
          targetOf('delete_recipe', recipeId),
          () => deleteRecipePreview(client, recipeId),
        );
        return client.delete(`${RECIPES_PATH}/${encodeURIComponent(recipeId)}`, {
          idempotencyKey: key,
        });
      }),
  );

  server.registerTool(
    'delete_meal_plan',
    {
      title: 'Delete a meal plan',
      description:
        'Soft-delete a meal plan with its meals (both disappear from listings; the plan can ' +
        'be restored within 30 days). DESTRUCTIVE — calling without `previewId` deletes ' +
        'nothing and returns a preview of what would be affected. Show the preview to the ' +
        'human, wait for an explicit "yes" / "подтверждаю", then call again with that ' +
        '`previewId` (single-use, expires in 10 minutes).',
      inputSchema: {
        planId: uuid.describe('Meal plan UUID'),
        previewId: previewIdArg,
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    ({ planId, previewId, idempotencyKey: key }) =>
      runTool(async () => {
        await ensureConfirmed(
          gate,
          'delete_meal_plan',
          previewId,
          targetOf('delete_meal_plan', planId),
          () => deleteMealPlanPreview(client, planId),
        );
        return client.delete(`${PLANS_PATH}/${encodeURIComponent(planId)}`, {
          idempotencyKey: key,
        });
      }),
  );

  server.registerTool(
    'remove_meal_plan_item',
    {
      title: 'Remove a plan item',
      description:
        'Remove one meal from a plan (soft delete; the row is kept for history). The ' +
        'shopping list stops counting it. DESTRUCTIVE — calling without `previewId` removes ' +
        'nothing and returns a preview of the meal that would be removed. Show the preview ' +
        'to the human, wait for an explicit "yes" / "подтверждаю", then call again with ' +
        'that `previewId` (single-use, expires in 10 minutes).',
      inputSchema: {
        planId: uuid.describe('Meal plan UUID'),
        itemId: uuid.describe('Plan item UUID'),
        previewId: previewIdArg,
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    ({ planId, itemId, previewId, idempotencyKey: key }) =>
      runTool(async () => {
        await ensureConfirmed(
          gate,
          'remove_meal_plan_item',
          previewId,
          targetOf('remove_meal_plan_item', planId, itemId),
          () => removeItemPreview(client, planId, itemId),
        );
        return client.delete(
          `${PLANS_PATH}/${encodeURIComponent(planId)}/items/${encodeURIComponent(itemId)}`,
          { idempotencyKey: key },
        );
      }),
  );

  server.registerTool(
    'regenerate_shopping_list',
    {
      title: 'Regenerate a shopping list',
      description:
        'Recompute the shopping list of a meal plan from its current meals, replacing the ' +
        'existing lines (checked ticks survive for unchanged ingredient+unit lines). ' +
        'DESTRUCTIVE — calling without `previewId` changes nothing and returns a preview of ' +
        'the lines that would be replaced. Show the preview to the human, wait for an ' +
        'explicit "yes" / "подтверждаю", then call again with that `previewId` (single-use, ' +
        'expires in 10 minutes).',
      inputSchema: {
        planId: uuid.describe('Meal plan UUID'),
        previewId: previewIdArg,
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    ({ planId, previewId, idempotencyKey: key }) =>
      runTool(async () => {
        await ensureConfirmed(
          gate,
          'regenerate_shopping_list',
          previewId,
          targetOf('regenerate_shopping_list', planId),
          () => regeneratePreview(client, planId),
        );
        return client.post(
          `${PLANS_PATH}/${encodeURIComponent(planId)}/shopping-list/regenerate`,
          undefined,
          { idempotencyKey: key },
        );
      }),
  );
}
