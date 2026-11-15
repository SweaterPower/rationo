import { z } from 'zod';
import { tool } from 'ai';
import { cacheGet, cacheSet, recipeSearchCacheKey, RECIPE_TTL } from '../utils/cache.js';

const FETCH_TIMEOUT_MS = 15_000;

/** Fetch with a hard timeout so a hung upstream never hangs the request. */
function fetchJson(url: string, init?: RequestInit): Promise<any> {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }).then(async (res) => {
    if (!res.ok) throw new Error(`Request failed with status ${res.status}`);
    return res.json();
  });
}

/**
 * LLM Tool Definitions
 * These tools are passed to the Vercel AI SDK's streamText and executed
 * when the LLM decides to call them.
 */

export const searchRecipesTool = tool({
  description:
    'Search for real recipes from our database. ALWAYS use this first ' +
    'before suggesting any recipe. Do NOT invent recipe data.',
  parameters: z.object({
    query: z.string().describe('Natural language recipe search query'),
    cuisine: z.string().optional().describe('Cuisine filter (e.g., Italian, Mexican, Asian)'),
    diet: z.string().optional().describe('Diet filter (vegetarian, vegan, gluten-free, etc.)'),
    intolerances: z
      .string()
      .optional()
      .describe('Comma-separated intolerances (e.g., dairy, gluten, peanuts)'),
    maxCalories: z.number().optional().describe('Maximum calories per serving'),
    maxResults: z.number().default(5).describe('Number of results to return (max 20)'),
  }),
  execute: async ({ query, cuisine, diet, intolerances, maxCalories, maxResults }) => {
    // Check cache first
    const cacheKey = recipeSearchCacheKey(query, { cuisine, diet, intolerances });
    const cached = await cacheGet<any[]>(cacheKey);
    if (cached) return cached;

    const spoonacularKey = process.env.SPOONACULAR_API_KEY;

    if (!spoonacularKey) {
      // Fallback to TheMealDB
      try {
        const data = await fetchJson(
          `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`,
        );
        const results = ((data.meals ?? []) as any[])
          .slice(0, maxResults ?? 5)
          .map((meal: any) => ({
            id: `themealdb-${meal.idMeal}`,
            source: 'themealdb',
            title: meal.strMeal,
            image_url: meal.strMealThumb,
            cuisine: meal.strArea ? [meal.strArea] : [],
            source_id: meal.idMeal,
            source_url: meal.strSource,
          }));
        await cacheSet(cacheKey, results, RECIPE_TTL);
        return results;
      } catch {
        return {
          error: 'No recipe sources configured. Please configure Spoonacular or use TheMealDB.',
        };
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
        { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
      );
      if (!res.ok) throw new Error(`Spoonacular responded with ${res.status}`);
      const data = (await res.json()) as { results?: any[] };
      const results = data.results ?? [];
      await cacheSet(cacheKey, results, RECIPE_TTL);
      return results;
    } catch (err) {
      return { error: `Recipe search failed: ${(err as Error).message}` };
    }
  },
});

export const getRecipeDetailTool = tool({
  description: 'Get full recipe details including ingredients and instructions.',
  parameters: z.object({
    recipeId: z.string(),
    source: z.enum(['spoonacular', 'themealdb']),
  }),
  execute: async ({ recipeId, source }) => {
    if (source === 'spoonacular') {
      const key = process.env.SPOONACULAR_API_KEY;
      if (!key) return { error: 'Spoonacular API key not configured' };

      const res = await fetch(
        `https://api.spoonacular.com/recipes/${recipeId}/information?apiKey=${key}`,
      );
      if (!res.ok) return { error: `Failed to get recipe details: ${res.status}` };
      return res.json();
    }

    if (source === 'themealdb') {
      const mealId = recipeId.replace('themealdb-', '');
      const data = await fetchJson(
        `https://www.themealdb.com/api/json/v1/1/lookup.php?i=${mealId}`,
      );
      return data.meals?.[0] ?? { error: 'Recipe not found in TheMealDB' };
    }

    return { error: 'Unknown recipe source' };
  },
});

export const extractRecipeUrlTool = tool({
  description: 'Extract a recipe from a known URL (blog, recipe site, etc.).',
  parameters: z.object({
    url: z.string().url().describe('The URL of the recipe page to extract'),
  }),
  execute: async ({ url }) => {
    const key = process.env.SPOONACULAR_API_KEY;
    if (!key) return { error: 'Spoonacular API key not configured for URL extraction' };

    const res = await fetch(
      `https://api.spoonacular.com/recipes/extract?apiKey=${key}&url=${encodeURIComponent(url)}`,
    );
    if (!res.ok) return { error: `Extraction failed: ${res.status}` };
    return res.json();
  },
});

export const webSearchRecipesTool = tool({
  description:
    'LAST RESORT. Search the web for a real recipe when database lookups ' +
    'return no results. Use only after search_recipes fails.',
  parameters: z.object({
    query: z.string().describe('Search query for a recipe'),
  }),
  execute: async ({ query: _query }) => {
    // This would use a web search API like SerpAPI or Tavily
    // For now, return a fallback message
    void _query;
    return {
      note: 'Web search is not yet configured. Please try a different search query or describe the recipe you want.',
      fallback: true,
    };
  },
});

/**
 * All tools available to the LLM during chat sessions.
 */
export const llmTools = {
  search_recipes: searchRecipesTool,
  get_recipe_detail: getRecipeDetailTool,
  extract_recipe_url: extractRecipeUrlTool,
  web_search_recipes: webSearchRecipesTool,
};
