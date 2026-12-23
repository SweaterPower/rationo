import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { idempotencyKey, runTool, type MutationOptions, type ReadClient } from './tools.js';

/**
 * Discovery tools (R-8.3): external recipe search and details, import of an
 * external recipe into the user's own library, local search over saved
 * recipes, nutrition validation and URL extraction.
 *
 * The REST routes they wrap live under `/api/recipes/*` and
 * `/api/validation/*` — outside the planner surface handled by tools.ts.
 * `search_my_recipes` is the one tool without a matching REST search route:
 * it filters the user's own `list_recipes` result locally by substring.
 */

const SEARCH_PATH = '/api/recipes/search';
const EXTERNAL_RECIPE_PATH = '/api/recipes';
const VALIDATE_PATH = '/api/validation/validate-recipe';
const EXTRACT_PATH = '/api/recipes/extract';

/** Minimal surface discovery tools need; the API client implements it. */
export interface DiscoveryClient extends ReadClient {
  post<T>(path: string, body?: unknown, options?: MutationOptions): Promise<T>;
}

type ExternalSource = 'themealdb' | 'spoonacular';

interface ExternalRecipeSummary {
  id: string;
  source: ExternalSource;
  sourceId: string;
  sourceUrl: string | null;
  title: string;
  imageUrl: string | null;
  cuisine: string[];
}

interface ExternalIngredient {
  name: string;
  measure: string;
}

interface ExternalRecipeDetail extends ExternalRecipeSummary {
  category: string | null;
  tags: string[];
  ingredients: ExternalIngredient[];
  instructions: string[];
  servings: number | null;
  nutrition: unknown;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const text = clean(value);
    if (text) return text;
  }
  return '';
}

/**
 * Normalizes a search/detail payload into one stable shape. The API already
 * answers camelCase, but older cached rows and pre-R-8.3 deployments still use
 * `source_id` / `source_url` — accepting both keeps the tool honest during a
 * rolling deploy instead of surfacing missing fields to the agent.
 */
function normalizeSummary(raw: any): ExternalRecipeSummary {
  const rawId = clean(raw?.id);
  const source: ExternalSource =
    raw?.source === 'spoonacular' || raw?.source === 'themealdb'
      ? raw.source
      : rawId.startsWith('spoonacular-')
        ? 'spoonacular'
        : 'themealdb';
  const sourceId = firstString(
    raw?.sourceId,
    raw?.source_id,
    rawId.startsWith(`${source}-`) ? rawId.slice(source.length + 1) : '',
  );
  const id = rawId || (sourceId ? `${source}-${sourceId}` : '');
  const fallbackUrl =
    source === 'themealdb' && sourceId ? `https://www.themealdb.com/meal/${sourceId}` : null;
  const cuisineRaw = raw?.cuisine ?? raw?.cuisines;
  const cuisine = Array.isArray(cuisineRaw)
    ? cuisineRaw.map((item: unknown) => clean(item)).filter(Boolean)
    : clean(cuisineRaw)
      ? [clean(cuisineRaw)]
      : [];
  return {
    id,
    source,
    sourceId,
    sourceUrl: firstString(raw?.sourceUrl, raw?.source_url) || fallbackUrl,
    title: clean(raw?.title),
    imageUrl: firstString(raw?.imageUrl, raw?.image_url, raw?.image) || null,
    cuisine,
  };
}

function normalizeIngredients(raw: any): ExternalIngredient[] {
  if (Array.isArray(raw?.extendedIngredients)) {
    return raw.extendedIngredients
      .map((item: any) => ({
        name: firstString(item?.name, item?.original),
        measure: [item?.amount, clean(item?.unit)]
          .filter((part) => part !== undefined && part !== null && part !== '')
          .join(' ')
          .trim(),
      }))
      .filter((item: ExternalIngredient) => item.name.length > 0);
  }
  if (!Array.isArray(raw?.ingredients)) return [];
  const ingredients: ExternalIngredient[] = [];
  for (const item of raw.ingredients) {
    if (typeof item === 'string') {
      const line = item.trim();
      if (line) ingredients.push({ name: line, measure: '' });
      continue;
    }
    const name = firstString(item?.name);
    if (!name) continue;
    ingredients.push({ name, measure: clean(item?.measure) });
  }
  return ingredients;
}

function normalizeDetail(raw: any): ExternalRecipeDetail {
  const summary = normalizeSummary(raw);
  const instructions = Array.isArray(raw?.instructions)
    ? raw.instructions.map((item: unknown) => clean(item)).filter(Boolean)
    : textInstructions(raw?.instructions);
  const servingsValue = raw?.servings;
  return {
    ...summary,
    category: clean(raw?.category) || null,
    tags: Array.isArray(raw?.tags)
      ? raw.tags.map((item: unknown) => clean(item)).filter(Boolean)
      : [],
    ingredients: normalizeIngredients(raw),
    instructions,
    servings: typeof servingsValue === 'number' ? servingsValue : null,
    nutrition: raw?.nutrition ?? null,
  };
}

function textInstructions(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(/\r?\n+/)
    .map((line) =>
      line
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

/** Free-text ingredient line for a local recipe: "200 g rice". */
function ingredientLine(ingredient: ExternalIngredient): string {
  return [ingredient.measure, ingredient.name].filter(Boolean).join(' ').trim();
}

export function registerDiscoveryTools(server: McpServer, client: DiscoveryClient): void {
  server.registerTool(
    'search_recipes',
    {
      title: 'Search external recipes',
      description:
        'Search public recipe sources through the Rationo API (Spoonacular when the server ' +
        'has a key, TheMealDB fallback otherwise). Returns normalized summaries with ' +
        '`id` (pass it to get_external_recipe), `source`, `sourceId`, `sourceUrl`, title, ' +
        'image and cuisine. Results carry no ingredients yet — fetch details before judging ' +
        'proportions. An empty list means the source had no matches or was unavailable; do ' +
        'not invent recipes.',
      inputSchema: {
        query: z.string().min(1).max(200).describe('Dish or ingredient to search for'),
        cuisine: z.string().max(100).optional().describe('Cuisine filter, when supported'),
        diet: z.string().max(100).optional().describe('Diet label, e.g. vegetarian'),
        intolerances: z.string().max(200).optional().describe('Comma-separated intolerances'),
        maxCalories: z.number().int().min(0).optional().describe('Upper calorie bound'),
        maxResults: z.number().int().min(1).max(20).optional().describe('Defaults to 5'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, cuisine, diet, intolerances, maxCalories, maxResults }) =>
      runTool(async () => {
        const body: Record<string, unknown> = { query };
        if (cuisine !== undefined) body.cuisine = cuisine;
        if (diet !== undefined) body.diet = diet;
        if (intolerances !== undefined) body.intolerances = intolerances;
        if (maxCalories !== undefined) body.maxCalories = maxCalories;
        if (maxResults !== undefined) body.maxResults = maxResults;
        const results = await client.post<any[]>(SEARCH_PATH, body);
        return (Array.isArray(results) ? results : []).map(normalizeSummary);
      }),
  );

  server.registerTool(
    'get_external_recipe',
    {
      title: 'Get external recipe details',
      description:
        'Fetch one external recipe by its prefixed id (`themealdb-52772` or ' +
        '`spoonacular-123`). Returns title, sourceUrl, ingredients with measures, and ' +
        'instructions. Use it on 2–3 candidates from search_recipes before choosing one; ' +
        'never fill missing ingredients or amounts from memory.',
      inputSchema: {
        externalId: z
          .string()
          .regex(
            /^(themealdb|spoonacular)-[A-Za-z0-9][A-Za-z0-9_-]*$/,
            'Expected prefixed id: themealdb-<numeric id> or spoonacular-<numeric id>',
          )
          .describe('External recipe id from search_recipes'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ externalId }) =>
      runTool(async () =>
        normalizeDetail(
          await client.get<any>(`${EXTERNAL_RECIPE_PATH}/${encodeURIComponent(externalId)}`),
        ),
      ),
  );

  server.registerTool(
    'import_recipe',
    {
      title: 'Import an external recipe',
      description:
        'Create a local recipe owned by the authenticated user from an external detail ' +
        'record: reads `get_external_recipe` data and writes it with provenance ' +
        '(`sourceType`, `sourceId`, `sourceUrl`) preserved, so the source stays visible. ' +
        'The imported recipe is a new record — check `search_my_recipes` first to avoid ' +
        'duplicates. Only the external id is required; `title` and `servings` may be ' +
        'overridden, every other field comes from the source verbatim.',
      inputSchema: {
        externalId: z
          .string()
          .regex(
            /^(themealdb|spoonacular)-[A-Za-z0-9][A-Za-z0-9_-]*$/,
            'Expected prefixed id: themealdb-<numeric id> or spoonacular-<numeric id>',
          )
          .describe('External recipe id from search_recipes'),
        title: z.string().min(1).max(500).optional().describe('Optional title override'),
        servings: z.number().int().min(1).max(100).optional().describe('Optional servings'),
        idempotencyKey,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    ({ externalId, title, servings, idempotencyKey: key }) =>
      runTool(async () => {
        const detail = normalizeDetail(
          await client.get<any>(`${EXTERNAL_RECIPE_PATH}/${encodeURIComponent(externalId)}`),
        );
        const body: Record<string, unknown> = {
          title: title ?? detail.title,
          ingredients: detail.ingredients.map(ingredientLine).filter(Boolean),
          instructions: detail.instructions,
          cuisine: detail.cuisine,
          imageUrl: detail.imageUrl ?? undefined,
          sourceType: detail.source,
          sourceId: detail.sourceId,
          sourceUrl: detail.sourceUrl ?? undefined,
        };
        if (servings !== undefined) body.servings = servings;
        else if (detail.servings !== null) body.servings = detail.servings;
        return client.post('/api/planner/recipes', body, { idempotencyKey: key });
      }),
  );

  server.registerTool(
    'validate_recipe',
    {
      title: 'Validate recipe nutrition',
      description:
        'Check a recipe’s claimed nutrition against USDA FDC / Edamam via ' +
        '`POST /api/validation/validate-recipe`. Send the ingredient lines, servings and ' +
        'the claimed per-serving calories/protein/fat/carbs. Success returns computed ' +
        'numbers with diff and confidence. If the server has no nutrition API key, the ' +
        'result is `status: "failed"` with a warning `type: "no_api_key"` — report that ' +
        'plainly and never substitute estimated numbers.',
      inputSchema: {
        recipeId: z
          .string()
          .min(1)
          .max(255)
          .describe('Recipe id used for caching (local UUID or external id)'),
        ingredients: z.array(z.string().max(500)).max(200).describe('Ingredient lines'),
        servings: z.number().int().min(1).describe('Servings the nutrition is per'),
        claimedNutrition: z.object({
          calories: z.number(),
          protein: z.number(),
          fat: z.number(),
          carbs: z.number(),
        }),
      },
      annotations: { readOnlyHint: true },
    },
    (args) => runTool(() => client.post(VALIDATE_PATH, args)),
  );

  server.registerTool(
    'search_my_recipes',
    {
      title: 'Search my recipes',
      description:
        'Search the user’s own saved recipes (title, ingredients, cuisine and instructions) ' +
        'by case-insensitive substrings. Returns matching recipe records with ids and ' +
        'versions. Use it to avoid duplicates before importing or creating a recipe.',
      inputSchema: {
        query: z.string().min(1).max(200).describe('Text to look for'),
        maxResults: z.number().int().min(1).max(50).optional().describe('Defaults to 10'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, maxResults }) =>
      runTool(async () => {
        const rows = await client.get<any[]>('/api/planner/recipes');
        const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
        const matches = (Array.isArray(rows) ? rows : []).filter((row) => {
          const haystack = [
            row?.title,
            ...(Array.isArray(row?.ingredients) ? row.ingredients : []),
            ...(Array.isArray(row?.instructions) ? row.instructions : []),
            ...(Array.isArray(row?.cuisine) ? row.cuisine : []),
            ...(Array.isArray(row?.dietLabels) ? row.dietLabels : []),
          ]
            .filter((part) => typeof part === 'string')
            .join(' ')
            .toLowerCase();
          return terms.every((term) => haystack.includes(term));
        });
        return matches.slice(0, maxResults ?? 10);
      }),
  );

  server.registerTool(
    'extract_recipe_url',
    {
      title: 'Extract recipe from a URL',
      description:
        'Extract a recipe from an HTTPS page via the API (requires Spoonacular on the ' +
        'server). Returns the extracted recipe or a structured error saying extraction is ' +
        'unavailable; when unavailable, say so instead of guessing the recipe.',
      inputSchema: {
        url: z
          .string()
          .url()
          .refine((value) => value.startsWith('https://'), {
            message: 'Only HTTPS URLs are supported for recipe extraction',
          })
          .describe('HTTPS recipe page URL'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ url }) => runTool(() => client.post(EXTRACT_PATH, { url })),
  );
}
