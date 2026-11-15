import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock external dependencies BEFORE imports
vi.mock('../utils/cache', () => ({
  cacheGet: vi.fn().mockResolvedValue(null),
  cacheSet: vi.fn().mockResolvedValue(undefined),
  nutritionCacheKey: vi.fn((s: string) => `nutrition:${s}`),
  recipeNutritionCacheKey: vi.fn((s: string) => `nutrition:recipe:${s}`),
  NUTRITION_TTL: 86400,
}));

vi.mock('../utils/ingredient-parser', () => ({
  parseIngredients: vi.fn(() => [
    { quantity: 1, unit: 'cup', ingredient: 'chicken breast', original: '1 cup chicken breast' },
    { quantity: 2, unit: 'tbsp', ingredient: 'olive oil', original: '2 tbsp olive oil' },
  ]),
  normalizeForSearch: vi.fn((p: any) => p.ingredient),
  quantityToGrams: vi.fn((p: any) => {
    // Simulate the real converter for the fixture data
    return p.quantity * (p.unit === 'cup' ? 150 : 14);
  }),
}));

vi.mock('../utils/edamam', () => ({
  getEdamamNutrition: vi.fn().mockResolvedValue({
    nutrition: { calories: 350, protein: 25, fat: 12, carbs: 30, fiber: 2, sugar: 1, sodium: 200 },
    source: 'edamam',
    confidence: 'high',
  }),
}));

vi.mock('../middleware/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

describe('validation-service', () => {
  let fetchResponseData: any;

  beforeEach(() => {
    process.env.USDA_FDC_API_KEY = 'test-usda-key';
    fetchResponseData = {
      foods: [
        {
          fdcId: 123,
          foodNutrients: [
            { nutrientId: 1008, value: 165 },
            { nutrientId: 1003, value: 31 },
            { nutrientId: 1004, value: 3.6 },
            { nutrientId: 1005, value: 0 },
            { nutrientId: 1079, value: 0 },
            { nutrientId: 2000, value: 0 },
            { nutrientId: 1093, value: 74 },
          ],
        },
      ],
    };
    // Mock fetch for USDA calls — uses mutable fetchResponseData so tests can change it
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockImplementation(() => Promise.resolve(fetchResponseData)),
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('validates a recipe successfully with USDA', async () => {
    const { ValidationService } = await import('../services/validation-service');
    const service = new ValidationService();

    const result = await service.validateRecipe({
      recipeId: 'recipe_1',
      ingredients: ['1 cup chicken breast', '2 tbsp olive oil'],
      servings: 2,
      claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 0 },
    });

    expect(result.recipeId).toBe('recipe_1');
    expect(result.status).toBe('success');
    expect(result.nutrition).not.toBeNull();
    expect(result.nutrition!.calories.actual).toBeGreaterThan(0);
    expect(result.nutrition!.protein.actual).toBeGreaterThan(0);
    expect(result.source).toBe('usda');
  });

  it('returns failed status when no ingredients match', async () => {
    fetchResponseData = { foods: [] };
    // Make Edamam also fail so the fallback doesn't succeed
    const edamam = await import('../utils/edamam');
    vi.mocked(edamam.getEdamamNutrition).mockRejectedValueOnce(new Error('No API configured'));

    const { ValidationService } = await import('../services/validation-service');
    const service = new ValidationService();

    const result = await service.validateRecipe({
      recipeId: 'recipe_1',
      ingredients: ['1 cup imaginary ingredient'],
      servings: 2,
      claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 0 },
    });

    expect(result.recipeId).toBe('recipe_1');
    expect(result.status).toBe('failed');
  });

  it('falls back to Edamam when no USDA key', async () => {
    delete process.env.USDA_FDC_API_KEY;

    const { ValidationService } = await import('../services/validation-service');
    const service = new ValidationService();

    const result = await service.validateRecipe({
      recipeId: 'recipe_1',
      ingredients: ['1 cup chicken', '2 tbsp oil'],
      servings: 2,
      claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 30 },
    });

    expect(result.source).toBe('edamam');
    expect(result.nutrition).not.toBeNull();
  });

  it('handles Edamam API errors gracefully', async () => {
    delete process.env.USDA_FDC_API_KEY;
    const edamam = await import('../utils/edamam');
    vi.mocked(edamam.getEdamamNutrition).mockRejectedValueOnce(new Error('API error'));

    const { ValidationService } = await import('../services/validation-service');
    const service = new ValidationService();

    const result = await service.validateRecipe({
      recipeId: 'recipe_1',
      ingredients: ['1 cup chicken'],
      servings: 2,
      claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 30 },
    });

    expect(result.status).toBe('failed');
    expect(result.source).toBeNull();
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]!.type).toBe('no_api_key');
  });

  it('caches validated results', async () => {
    const { ValidationService } = await import('../services/validation-service');
    const { cacheSet } = await import('../utils/cache');
    const service = new ValidationService();

    await service.validateRecipe({
      recipeId: 'recipe_1',
      ingredients: ['1 cup chicken'],
      servings: 2,
      claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 30 },
    });

    expect(cacheSet).toHaveBeenCalled();
  });

  it('returns cached results when available', async () => {
    const { cacheGet } = await import('../utils/cache');
    (cacheGet as any).mockResolvedValueOnce({
      recipeId: 'recipe_1',
      status: 'success',
      nutrition: {
        calories: { claimed: 500, actual: 450, diff: -50, unit: 'kcal' },
        protein: { claimed: 30, actual: 28, diff: -2, unit: 'g' },
        fat: { claimed: 15, actual: 12, diff: -3, unit: 'g' },
        carbs: { claimed: 30, actual: 25, diff: -5, unit: 'g' },
        fiber: { claimed: null, actual: 2, unit: 'g' },
        sugar: { actual: 1, unit: 'g' },
        sodium: { actual: 200, unit: 'mg' },
      },
      warnings: [],
      source: 'usda',
      confidence: 'high',
      validatedAt: new Date().toISOString(),
    });

    const { ValidationService } = await import('../services/validation-service');
    const service = new ValidationService();

    const result = await service.validateRecipe({
      recipeId: 'recipe_1',
      ingredients: ['1 cup chicken'],
      servings: 2,
      claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 30 },
    });

    expect(result.status).toBe('success');
    expect(result.nutrition!.calories.actual).toBe(450);
    expect(fetch).not.toHaveBeenCalled();
  });
});
