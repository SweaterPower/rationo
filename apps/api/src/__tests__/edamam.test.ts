import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../middleware/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const mockCacheGet = vi.fn();
const mockCacheSet = vi.fn();

vi.mock('../utils/cache', () => ({
  cacheGet: mockCacheGet,
  cacheSet: mockCacheSet,
  nutritionCacheKey: vi.fn((s: string) => `nutrition:${s.replace(/\s+/g, '_').toLowerCase()}`),
  NUTRITION_TTL: 86400,
}));

describe('Edamam nutrition client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCacheGet.mockReset();
    mockCacheSet.mockReset();
    process.env.EDAMAM_APP_ID = 'test-app-id';
    process.env.EDAMAM_APP_KEY = 'test-app-key';
  });

  afterEach(() => {
    delete process.env.EDAMAM_APP_ID;
    delete process.env.EDAMAM_APP_KEY;
    vi.unstubAllGlobals();
  });

  it('returns nutrition data for valid ingredients', async () => {
    const mockResponse = {
      totalNutrients: {
        ENERC_KCAL: { quantity: 800 },
        PROCNT: { quantity: 40 },
        FAT: { quantity: 25 },
        CHOCDF: { quantity: 90 },
        FIBTG: { quantity: 10 },
        SUGAR: { quantity: 8 },
        NA: { quantity: 600 },
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue(mockResponse),
      }),
    );

    const { getEdamamNutrition } = await import('../utils/edamam');
    const result = await getEdamamNutrition(
      ['1 cup chicken breast', '2 cups rice', '1 tbsp olive oil'],
      2,
    );

    expect(result.source).toBe('edamam');
    expect(result.nutrition.calories).toBe(400); // 800 / 2 servings
    expect(result.nutrition.protein).toBe(20); // 40 / 2
    expect(result.nutrition.fat).toBe(12.5); // 25 / 2
    expect(result.nutrition.carbs).toBe(45); // 90 / 2
    expect(result.nutrition.fiber).toBe(5); // 10 / 2
    expect(result.nutrition.sugar).toBe(4); // 8 / 2
    expect(result.nutrition.sodium).toBe(300); // 600 / 2
  });

  it('throws when Edamam credentials are missing', async () => {
    delete process.env.EDAMAM_APP_ID;
    delete process.env.EDAMAM_APP_KEY;

    const { getEdamamNutrition } = await import('../utils/edamam');
    await expect(getEdamamNutrition(['1 cup flour'], 1)).rejects.toThrow(
      'Edamam API credentials not configured',
    );
  });

  it('returns low confidence when Edamam returns 422', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
      }),
    );

    const { getEdamamNutrition } = await import('../utils/edamam');
    const result = await getEdamamNutrition(['weird ingredient ???'], 2);

    expect(result.source).toBe('edamam');
    expect(result.confidence).toBe('low');
    expect(result.nutrition.calories).toBe(0);
  });

  it('returns cached result if available', async () => {
    mockCacheGet.mockResolvedValueOnce({
      calories: 350,
      protein: 25,
      fat: 12,
      carbs: 30,
      fiber: 2,
      sugar: 1,
      sodium: 200,
    });

    const { getEdamamNutrition } = await import('../utils/edamam');
    const result = await getEdamamNutrition(['1 cup chicken'], 1);

    expect(result.source).toBe('edamam');
    expect(result.confidence).toBe('high');
    expect(result.nutrition.calories).toBe(350);
  });

  it('aggregates per-ingredient parsed nutrients when totalNutrients is missing', async () => {
    const mockResponse = {
      uri: 'http://www.edamam.com/ontologies/edamam.owl#recipe_x',
      yield: 1,
      ingredients: [
        {
          text: '100 g chicken breast',
          parsed: [
            {
              nutrients: {
                ENERC_KCAL: { quantity: 120 },
                PROCNT: { quantity: 22.5 },
                FAT: { quantity: 2.62 },
                CHOCDF: { quantity: 0 },
                FIBTG: { quantity: 0 },
                SUGAR: { quantity: 0 },
                NA: { quantity: 45 },
              },
            },
          ],
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue(mockResponse),
      }),
    );

    const { getEdamamNutrition } = await import('../utils/edamam');
    const result = await getEdamamNutrition(['100 g chicken breast'], 1);

    expect(result.confidence).toBe('high');
    expect(result.warning).toBeUndefined();
    expect(result.nutrition.calories).toBe(120);
    expect(result.nutrition.protein).toBe(22.5);
    expect(result.nutrition.sodium).toBe(45);
  });

  it('returns an explicit warning and low confidence when response has no nutrition data', async () => {
    const mockResponse = {
      uri: 'http://www.edamam.com/ontologies/edamam.owl#recipe_x',
      yield: 2,
      dietLabels: [],
      healthLabels: [],
      cautions: [],
      ingredients: [],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue(mockResponse),
      }),
    );

    const { getEdamamNutrition } = await import('../utils/edamam');
    const result = await getEdamamNutrition(['100 g chicken breast'], 2);

    expect(result.confidence).toBe('low');
    expect(result.nutrition.calories).toBe(0);
    expect(result.warning?.type).toBe('edamam_incomplete_response');
    expect(mockCacheSet).not.toHaveBeenCalled();
  });

  it('caches results after successful fetch', async () => {
    const mockResponse = {
      totalNutrients: {
        ENERC_KCAL: { quantity: 400 },
        PROCNT: { quantity: 20 },
        FAT: { quantity: 10 },
        CHOCDF: { quantity: 40 },
        FIBTG: { quantity: 5 },
        SUGAR: { quantity: 3 },
        NA: { quantity: 200 },
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue(mockResponse),
      }),
    );

    const { getEdamamNutrition } = await import('../utils/edamam');
    await getEdamamNutrition(['1 cup chicken'], 1);

    expect(mockCacheSet).toHaveBeenCalled();
    expect(mockCacheSet.mock.calls[0]![0]).toContain('nutrition:');
  });
});
