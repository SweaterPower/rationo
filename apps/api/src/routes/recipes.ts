import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { searchRecipesSchema, extractUrlSchema } from '../types/validation.js';
import { HTTPException } from 'hono/http-exception';
import { requestLogger } from '../middleware/request-context.js';
import { cacheGet, cacheSet, recipeSearchCacheKey, RECIPE_TTL } from '../utils/cache.js';

const router = new Hono<{ Variables: { userId: string } }>();

/** One external search hit, normalized for agents and the MCP layer (R-8.3). */
interface ExternalRecipeSummary {
  id: string;
  source: 'themealdb' | 'spoonacular';
  sourceId: string;
  sourceUrl: string | null;
  title: string;
  imageUrl: string | null;
  cuisine: string[];
}

/** One external recipe detail with ingredients and measures kept apart. */
interface ExternalRecipeDetail extends ExternalRecipeSummary {
  category: string | null;
  tags: string[];
  ingredients: Array<{ name: string; measure: string }>;
  instructions: string[];
  servings: number | null;
  nutrition: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
  } | null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function themealdbPageUrl(id: string): string {
  return `https://www.themealdb.com/meal/${id}`;
}

/** Split free-text instructions into clean paragraphs/steps. */
function splitInstructions(raw: unknown): string[] {
  const source = typeof raw === 'string' ? raw.replace(/<[^>]+>/g, ' ') : '';
  return source
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0);
}

function normalizeMealDbSummary(meal: any): ExternalRecipeSummary {
  const sourceId = String(meal.idMeal);
  return {
    id: `themealdb-${sourceId}`,
    source: 'themealdb',
    sourceId,
    sourceUrl: text(meal.strSource) || themealdbPageUrl(sourceId),
    title: text(meal.strMeal),
    imageUrl: text(meal.strMealThumb) || null,
    cuisine: text(meal.strArea) ? [text(meal.strArea)] : [],
  };
}

function normalizeMealDbDetail(meal: any): ExternalRecipeDetail {
  const summary = normalizeMealDbSummary(meal);
  const ingredients: Array<{ name: string; measure: string }> = [];
  // TheMealDB spreads ingredients across numbered strIngredientN/strMeasureN keys.
  for (let index = 1; index <= 20; index += 1) {
    const name = text(meal[`strIngredient${index}`]);
    if (!name) continue;
    ingredients.push({ name, measure: text(meal[`strMeasure${index}`]) });
  }
  const tags = text(meal.strTags)
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
  return {
    ...summary,
    category: text(meal.strCategory) || null,
    tags,
    ingredients,
    instructions: splitInstructions(meal.strInstructions),
    servings: null,
    nutrition: null,
  };
}

function normalizeSpoonacularSummary(result: any): ExternalRecipeSummary {
  const sourceId = String(result.id);
  const cuisine = Array.isArray(result.cuisines)
    ? result.cuisines.map((item: unknown) => text(item)).filter(Boolean)
    : text(result.cuisine)
      ? [text(result.cuisine)]
      : [];
  return {
    id: `spoonacular-${sourceId}`,
    source: 'spoonacular',
    sourceId,
    sourceUrl: text(result.sourceUrl) || text(result.spoonacularSourceUrl) || null,
    title: text(result.title),
    imageUrl: text(result.image) || text(result.imageUrl) || null,
    cuisine,
  };
}

function normalizeSpoonacularDetail(data: any): ExternalRecipeDetail {
  const summary = normalizeSpoonacularSummary(data);
  const ingredients = (Array.isArray(data.extendedIngredients) ? data.extendedIngredients : [])
    .map((item: any) => ({
      name: text(item.name) || text(item.original),
      measure: [item.amount, text(item.unit)]
        .filter((part) => part !== undefined && part !== '' && part !== null)
        .join(' ')
        .trim(),
    }))
    .filter((item: { name: string }) => item.name.length > 0);

  const steps: string[] = [];
  for (const group of Array.isArray(data.analyzedInstructions) ? data.analyzedInstructions : []) {
    for (const step of Array.isArray(group?.steps) ? group.steps : []) {
      const line = text(step?.step);
      if (line) steps.push(line);
    }
  }
  const instructions = steps.length > 0 ? steps : splitInstructions(data.instructions);

  const nutrients = Array.isArray(data.nutrition?.nutrients) ? data.nutrition.nutrients : [];
  const nutrient = (name: string): number | undefined => {
    const match = nutrients.find((item: any) => text(item?.name).toLowerCase() === name);
    return typeof match?.amount === 'number' ? match.amount : undefined;
  };
  const calories = nutrient('calories');
  const protein = nutrient('protein');
  const fat = nutrient('fat');
  const carbs = nutrient('carbohydrates');
  const nutrition =
    calories !== undefined && protein !== undefined && fat !== undefined && carbs !== undefined
      ? { calories, protein, fat, carbs }
      : null;

  return {
    ...summary,
    category:
      Array.isArray(data.dishTypes) && data.dishTypes.length > 0 ? text(data.dishTypes[0]) : null,
    tags: Array.isArray(data.dishTypes)
      ? data.dishTypes.map((item: unknown) => text(item)).filter(Boolean)
      : [],
    ingredients,
    instructions,
    servings: typeof data.servings === 'number' ? data.servings : null,
    nutrition,
  };
}

/**
 * Search TheMealDB (free, no API key required). Used as the primary source when
 * Spoonacular is not configured and as the fallback when Spoonacular fails.
 */
async function searchTheMealDB(
  query: string,
  maxResults?: number,
): Promise<ExternalRecipeSummary[]> {
  const res = await fetch(
    `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  const data = (await res.json()) as { meals?: any[] };
  return (data.meals ?? []).slice(0, maxResults ?? 5).map(normalizeMealDbSummary);
}

/** Look up one TheMealDB meal by its numeric id. Returns null when unknown. */
async function fetchTheMealDB(id: string): Promise<ExternalRecipeDetail | null> {
  const res = await fetch(
    `https://www.themealdb.com/api/json/v1/1/lookup.php?i=${encodeURIComponent(id)}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { meals?: any[] };
  const meal = data.meals?.[0];
  return meal ? normalizeMealDbDetail(meal) : null;
}

async function fetchSpoonacular(id: string, key: string): Promise<ExternalRecipeDetail | null> {
  const res = await fetch(
    `https://api.spoonacular.com/recipes/${encodeURIComponent(id)}/information?apiKey=${key}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  if (!res.ok) return null;
  const data = await res.json();
  return normalizeSpoonacularDetail(data);
}

// POST /api/recipes/search
router.post('/search', zValidator('json', searchRecipesSchema), async (c) => {
  const { query, cuisine, diet, intolerances, maxCalories, maxResults } = c.req.valid('json');

  // Check cache first
  const cacheKey = recipeSearchCacheKey(query, { cuisine, diet, intolerances });
  const cached = await cacheGet<ExternalRecipeSummary[]>(cacheKey);
  if (cached) return c.json({ success: true, data: cached });

  // Without Spoonacular, fall back to TheMealDB rather than returning nothing.
  const spoonacularKey = process.env.SPOONACULAR_API_KEY;
  if (!spoonacularKey) {
    try {
      const meals = await searchTheMealDB(query, maxResults);
      await cacheSet(cacheKey, meals, RECIPE_TTL);
      return c.json({ success: true, data: meals });
    } catch (err: any) {
      requestLogger(c).error({ err, message: err.message }, 'TheMealDB search failed');
      return c.json({ success: true, data: [] });
    }
  }

  try {
    const params = new URLSearchParams({
      apiKey: spoonacularKey,
      query,
      number: String(maxResults ?? 5),
      addRecipeInformation: 'true',
    });
    if (cuisine) params.set('cuisine', cuisine);
    if (diet) params.set('diet', diet);
    if (intolerances) params.set('intolerances', intolerances);
    if (maxCalories) params.set('maxCalories', String(maxCalories));

    const res = await fetch(
      `https://api.spoonacular.com/recipes/complexSearch?${params.toString()}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (!res.ok) {
      throw new Error(`Spoonacular responded with ${res.status}`);
    }

    const data = (await res.json()) as { results?: any[] };
    const results = (data.results ?? []).map(normalizeSpoonacularSummary);
    await cacheSet(cacheKey, results, RECIPE_TTL);
    return c.json({ success: true, data: results });
  } catch (err: any) {
    requestLogger(c).error({ err, message: err.message }, 'Spoonacular search failed');

    // Fallback: try TheMealDB
    try {
      const meals = await searchTheMealDB(query, maxResults);
      await cacheSet(cacheKey, meals, RECIPE_TTL);
      return c.json({ success: true, data: meals });
    } catch (fallbackErr: any) {
      requestLogger(c).error({ err: fallbackErr }, 'TheMealDB fallback also failed');
      return c.json({ success: true, data: [] });
    }
  }
});

// GET /api/recipes/:id
// Accepts prefixed external ids: `themealdb-<id>` and `spoonacular-<id>`.
// A bare id keeps the historical meaning (Spoonacular) for existing clients.
router.get('/:id', async (c) => {
  const { id } = c.req.param();

  if (id.startsWith('themealdb-')) {
    const sourceId = id.slice('themealdb-'.length);
    if (!/^\d+$/.test(sourceId)) throw new HTTPException(404, { message: 'Recipe not found' });
    try {
      const detail = await fetchTheMealDB(sourceId);
      if (detail) return c.json({ success: true, data: detail });
    } catch (err: any) {
      requestLogger(c).error({ err }, 'TheMealDB lookup failed');
    }
    throw new HTTPException(404, { message: 'Recipe not found' });
  }

  const spoonacularKey = process.env.SPOONACULAR_API_KEY;
  if (id.startsWith('spoonacular-')) {
    const sourceId = id.slice('spoonacular-'.length);
    if (spoonacularKey && /^\d+$/.test(sourceId)) {
      try {
        const detail = await fetchSpoonacular(sourceId, spoonacularKey);
        if (detail) return c.json({ success: true, data: detail });
      } catch (err: any) {
        requestLogger(c).error({ err }, 'Spoonacular detail failed');
      }
    }
    throw new HTTPException(404, { message: 'Recipe not found' });
  }

  if (spoonacularKey) {
    try {
      const detail = await fetchSpoonacular(id, spoonacularKey);
      if (detail) return c.json({ success: true, data: detail });
    } catch {
      // fall through
    }
  }

  throw new HTTPException(404, { message: 'Recipe not found' });
});

// POST /api/recipes/extract
router.post('/extract', zValidator('json', extractUrlSchema), async (c) => {
  const { url } = c.req.valid('json');

  const spoonacularKey = process.env.SPOONACULAR_API_KEY;
  if (!spoonacularKey) {
    throw new HTTPException(400, {
      message: 'Spoonacular API key not configured for URL extraction',
    });
  }

  try {
    const res = await fetch(
      `https://api.spoonacular.com/recipes/extract?apiKey=${spoonacularKey}&url=${encodeURIComponent(url)}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (!res.ok) throw new Error(`Extract failed: ${res.status}`);
    const data = (await res.json()) as any;
    return c.json({ success: true, data });
  } catch (err: any) {
    requestLogger(c).error({ err }, 'Recipe URL extraction failed');
    // The upstream message can quote an internal URL or a raw fetch error —
    // only development sees it (R-7.5).
    const detail = process.env.NODE_ENV === 'production' ? 'Upstream error' : err.message;
    throw new HTTPException(502, { message: `Recipe extraction failed: ${detail}` });
  }
});

export default router;
