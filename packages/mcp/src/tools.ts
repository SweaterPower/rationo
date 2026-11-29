import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { RationoApiError } from './api-client.js';

/**
 * Read tools (task R-3.3).
 *
 * Every tool is a thin wrapper over one REST read: validate arguments with Zod,
 * call the API, hand the raw entity back as JSON. No caching and no derived
 * logic — the backend stays the single source of truth (`docs/llm-agent-contract.md` §1).
 *
 * Names follow the tool catalog in `docs/mcp-strategy.md` §4. Paths follow the
 * routes that actually exist today (`/api/planner/*`); the doc's `/v1/...`
 * spelling is not implemented yet (tracked as R-B6).
 */
const RECIPES_PATH = '/api/planner/recipes';
const PLANS_PATH = '/api/planner/plans';

const uuid = z.string().uuid();

/** Just the read capability a tool needs; keeps tests free of a real client. */
export interface ReadClient {
  get<T>(path: string): Promise<T>;
}

function textResult(payload: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  };
}

/**
 * Runs one API read, converting a typed REST failure into a tool result with
 * `isError: true`. The SDK leaves `isError` results alone, so the agent gets a
 * machine-readable code instead of an MCP protocol error.
 */
async function readTool<T>(fn: () => Promise<T>) {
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
    () => readTool(() => client.get(RECIPES_PATH)),
  );

  server.registerTool(
    'get_recipe',
    {
      title: 'Get recipe',
      description: 'Fetch one recipe by id. Fails with code `not_found` when it does not exist.',
      inputSchema: { recipeId: uuid.describe('Recipe UUID') },
      annotations: { readOnlyHint: true },
    },
    ({ recipeId }) => readTool(() => client.get(`${RECIPES_PATH}/${encodeURIComponent(recipeId)}`)),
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
    () => readTool(() => client.get(PLANS_PATH)),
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
    ({ planId }) => readTool(() => client.get(`${PLANS_PATH}/${encodeURIComponent(planId)}`)),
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
      readTool(() => client.get(`${PLANS_PATH}/${encodeURIComponent(planId)}/shopping-list`)),
  );
}
