import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { searchRecipesSchema, extractUrlSchema } from '../types/validation.js';
import { HTTPException } from 'hono/http-exception';
import { requestLogger } from '../middleware/request-context.js';
import { cacheGet, cacheSet, recipeSearchCacheKey, RECIPE_TTL } from '../utils/cache.js';

const router = new Hono<{ Variables: { userId: string } }>();

/**
 * Search TheMealDB (free, no API key required). Used as the primary source when
 * Spoonacular is not configured and as the fallback when Spoonacular fails.
 */
async function searchTheMealDB(query: string, maxResults?: number): Promise<any[]> {
  const res = await fetch(
    `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  const data = (await res.json()) as { meals?: any[] };
  return (data.meals ?? []).slice(0, maxResults ?? 5).map((meal: any) => ({
    id: `themealdb-${meal.idMeal}`,
    source: 'themealdb' as const,
    title: meal.strMeal,
    image_url: meal.strMealThumb,
    cuisine: meal.strArea ? [meal.strArea] : [],
    source_id: meal.idMeal,
    source_url: meal.strSource,
  }));
}

// POST /api/recipes/search
router.post('/search', zValidator('json', searchRecipesSchema), async (c) => {
  const { query, cuisine, diet, intolerances, maxCalories, maxResults } = c.req.valid('json');

  // Check cache first
  const cacheKey = recipeSearchCacheKey(query, { cuisine, diet, intolerances });
  const cached = await cacheGet<any[]>(cacheKey);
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
    const results = data.results ?? [];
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
router.get('/:id', async (c) => {
  const { id } = c.req.param();
  const spoonacularKey = process.env.SPOONACULAR_API_KEY;

  if (spoonacularKey) {
    try {
      const res = await fetch(
        `https://api.spoonacular.com/recipes/${id}/information?apiKey=${spoonacularKey}`,
      );
      if (res.ok) {
        const data = await res.json();
        return c.json({ success: true, data });
      }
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
