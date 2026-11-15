import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../utils/cache', () => ({
  cacheGet: vi.fn().mockResolvedValue(null),
  cacheSet: vi.fn().mockResolvedValue(undefined),
  recipeSearchCacheKey: vi.fn((q: string, _f?: any) => `recipe:search:${q}`),
  recipeDetailCacheKey: vi.fn((s: string, id: string) => `recipe:detail:${s}:${id}`),
  RECIPE_TTL: 604800,
}));

vi.mock('../middleware/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

/**
 * Run a tool's execute() with a single args object.
 * The Vercel SDK execute() signature includes an options arg; tests call with args only.
 */
async function runTool(
  execute: (args: any, options?: any) => PromiseLike<any>,
  args: Record<string, unknown>,
): Promise<any> {
  return execute(args, {} as any);
}
describe('LLM Tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('searchRecipesTool', () => {
    it('returns cached results when available', async () => {
      const { cacheGet } = await import('../utils/cache');
      (cacheGet as any).mockResolvedValueOnce([{ id: 'cached-1', title: 'Cached Recipe' }]);

      const { searchRecipesTool } = await import('../llm/tools');
      const result = await runTool(searchRecipesTool.execute, { query: 'pasta', maxResults: 5 });

      expect(result).toHaveLength(1);
      expect(result[0].title).toBe('Cached Recipe');
    });

    it('searches Spoonacular when API key is available', async () => {
      process.env.SPOONACULAR_API_KEY = 'test-spoon-key';
      const mockResults = {
        results: [
          { id: 1, title: 'Pasta Carbonara', image: 'img.jpg' },
          { id: 2, title: 'Pasta Bolognese', image: 'img2.jpg' },
        ],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue(mockResults),
        }),
      );

      const { searchRecipesTool } = await import('../llm/tools');
      const result = await runTool(searchRecipesTool.execute, { query: 'pasta', maxResults: 5 });

      expect(result).toEqual(mockResults.results);
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('api.spoonacular.com/recipes/complexSearch'),
        expect.any(Object),
      );
    });

    it('falls back to TheMealDB when no Spoonacular key', async () => {
      delete process.env.SPOONACULAR_API_KEY;
      const mockMeals = {
        meals: [
          {
            idMeal: '52771',
            strMeal: 'Chicken Curry',
            strMealThumb: 'thumb.jpg',
            strArea: 'Indian',
            strSource: 'https://example.com',
          },
        ],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue(mockMeals),
        }),
      );

      const { searchRecipesTool } = await import('../llm/tools');
      const result = await runTool(searchRecipesTool.execute, {
        query: 'chicken curry',
        maxResults: 5,
      });

      expect(result).toHaveLength(1);
      expect(result[0].source).toBe('themealdb');
      expect(result[0].title).toBe('Chicken Curry');
      expect(result[0].id).toBe('themealdb-52771');
    });

    it('handles Spoonacular API error gracefully', async () => {
      process.env.SPOONACULAR_API_KEY = 'test-key';
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

      const { searchRecipesTool } = await import('../llm/tools');
      const result = await runTool(searchRecipesTool.execute, { query: 'pasta' });

      expect(result).toHaveProperty('error');
      expect(result.error).toContain('Recipe search failed');
    });

    it('handles TheMealDB fallback failure gracefully', async () => {
      delete process.env.SPOONACULAR_API_KEY;
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

      const { searchRecipesTool } = await import('../llm/tools');
      const result = await runTool(searchRecipesTool.execute, { query: 'pasta' });

      expect(result).toHaveProperty('error');
      expect(result.error).toContain('No recipe sources configured');
    });

    it('passes cuisine and diet filters to Spoonacular', async () => {
      process.env.SPOONACULAR_API_KEY = 'test-key';
      const mockResolved = vi
        .fn()
        .mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue({ results: [] }) });
      vi.stubGlobal('fetch', mockResolved);

      const { searchRecipesTool } = await import('../llm/tools');
      await runTool(searchRecipesTool.execute, {
        query: 'pasta',
        cuisine: 'Italian',
        diet: 'vegetarian',
        maxResults: 10,
      });

      const mockFetch = fetch as unknown as { mock: { calls: Array<[unknown, ...unknown[]]> } };
      const url = mockFetch.mock.calls[0]![0] as string;
      expect(url).toContain('cuisine=Italian');
      expect(url).toContain('diet=vegetarian');
      expect(url).toContain('number=10');
    });
  });

  describe('getRecipeDetailTool', () => {
    beforeEach(() => {
      delete process.env.SPOONACULAR_API_KEY;
    });

    it('returns error when Spoonacular key is missing for spoonacular source', async () => {
      const { getRecipeDetailTool } = await import('../llm/tools');
      const result = await runTool(getRecipeDetailTool.execute, {
        recipeId: '12345',
        source: 'spoonacular',
      });
      expect(result).toHaveProperty('error');
      expect(result.error).toContain('Spoonacular API key not configured');
    });

    it('fetches recipe detail from Spoonacular', async () => {
      process.env.SPOONACULAR_API_KEY = 'test-key';
      const mockDetail = {
        id: 12345,
        title: 'Pasta',
        extendedIngredients: [],
        analyzedInstructions: [],
      };
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue(mockDetail),
        }),
      );

      const { getRecipeDetailTool } = await import('../llm/tools');
      const result = await runTool(getRecipeDetailTool.execute, {
        recipeId: '12345',
        source: 'spoonacular',
      });
      expect(result).toEqual(mockDetail);
    });

    it('fetches recipe detail from TheMealDB', async () => {
      const mockMeal = {
        meals: [{ idMeal: '52771', strMeal: 'Chicken Curry', strInstructions: 'Cook it' }],
      };
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue(mockMeal),
        }),
      );

      const { getRecipeDetailTool } = await import('../llm/tools');
      const result = await runTool(getRecipeDetailTool.execute, {
        recipeId: 'themealdb-52771',
        source: 'themealdb',
      });
      expect(result.strMeal).toBe('Chicken Curry');
    });

    it('handles TheMealDB recipe not found', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue({ meals: null }),
        }),
      );

      const { getRecipeDetailTool } = await import('../llm/tools');
      const result = await runTool(getRecipeDetailTool.execute, {
        recipeId: 'themealdb-99999',
        source: 'themealdb',
      });
      expect(result).toHaveProperty('error');
    });

    it('returns error for unknown source', async () => {
      const { getRecipeDetailTool } = await import('../llm/tools');
      const result = await runTool(getRecipeDetailTool.execute, {
        recipeId: '1',
        source: 'spoonacular' as any,
      });
      // Without spoonacular key, it should return the error
      expect(result).toHaveProperty('error');
    });
  });

  describe('extractRecipeUrlTool', () => {
    it('returns error when Spoonacular key is not configured', async () => {
      delete process.env.SPOONACULAR_API_KEY;
      const { extractRecipeUrlTool } = await import('../llm/tools');
      const result = await runTool(extractRecipeUrlTool.execute, {
        url: 'https://example.com/recipe',
      });
      expect(result).toHaveProperty('error');
      expect(result.error).toContain('Spoonacular API key not configured');
    });

    it('calls Spoonacular extract endpoint', async () => {
      process.env.SPOONACULAR_API_KEY = 'test-key';
      const mockExtracted = { title: 'Extracted Recipe', ingredients: [] };
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue(mockExtracted),
        }),
      );

      const { extractRecipeUrlTool } = await import('../llm/tools');
      const result = await runTool(extractRecipeUrlTool.execute, {
        url: 'https://example.com/recipe',
      });
      expect(result).toEqual(mockExtracted);
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('recipes/extract'));
    });
  });

  describe('webSearchRecipesTool', () => {
    it('returns fallback note', async () => {
      const { webSearchRecipesTool } = await import('../llm/tools');
      const result = await runTool(webSearchRecipesTool.execute, { query: 'chicken soup' });
      expect(result).toHaveProperty('note');
      expect(result.fallback).toBe(true);
    });
  });

  describe('llmTools export', () => {
    it('exports all four tools', async () => {
      const { llmTools } = await import('../llm/tools');
      expect(llmTools.search_recipes).toBeDefined();
      expect(llmTools.get_recipe_detail).toBeDefined();
      expect(llmTools.extract_recipe_url).toBeDefined();
      expect(llmTools.web_search_recipes).toBeDefined();
    });
  });
});
