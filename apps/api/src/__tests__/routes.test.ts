import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
// Mock logger and auth middleware for route testing
vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => {
    await next();
  }),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
// Mock auth middleware to always pass and set userId
vi.mock('../middleware/auth', () => ({
  authMiddleware: vi.fn().mockImplementation(async (c: any, next: any) => {
    c.set('userId', '00000000-0000-4000-a000-000000000001');
    await next();
  }),
}));
// Mock service layer
const mockGetProfile = vi.fn();
const mockUpdateProfile = vi.fn();
const mockGetConfig = vi.fn();
const mockUpsertConfig = vi.fn();
const mockDeleteConfig = vi.fn();
const mockTestConnection = vi.fn();
vi.mock('../services/index', () => ({
  UserProfileService: vi.fn().mockImplementation(() => ({
    getProfile: mockGetProfile,
    updateProfile: mockUpdateProfile,
  })),
  LlmConfigService: vi.fn().mockImplementation(() => ({
    getConfig: mockGetConfig,
    upsertConfig: mockUpsertConfig,
    deleteConfig: mockDeleteConfig,
  })),
}));
vi.mock('../llm/provider', () => ({
  LlmProviderService: vi.fn().mockImplementation(() => ({
    testConnection: mockTestConnection,
  })),
}));
vi.mock('../utils/encryption', () => ({
  encrypt: vi.fn((key) => ({
    encrypted: `enc-${key}`,
    nonce: 'nonce123',
    tag: 'tag123',
  })),
}));

describe('Profile Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /api/profile returns profile data', async () => {
    mockGetProfile.mockResolvedValueOnce({
      id: 'profile-1',
      dietaryRestrictions: ['Vegetarian'],
      mealsPerDay: 3,
    });
    const { default: profileRoutes } = await import('../routes/profile');
    const app = new Hono();
    app.route('/api/profile', profileRoutes);
    const res = await app.request('/api/profile', {
      headers: { 'X-User-Id': 'user-1' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.dietaryRestrictions).toContain('Vegetarian');
  });

  it('GET /api/profile returns null when no profile', async () => {
    mockGetProfile.mockResolvedValueOnce(null);
    const { default: profileRoutes } = await import('../routes/profile');
    const app = new Hono();
    app.route('/api/profile', profileRoutes);
    const res = await app.request('/api/profile', {
      headers: { 'X-User-Id': 'user-1' },
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data).toBeNull();
  });

  it('PATCH /api/profile updates profile', async () => {
    mockUpdateProfile.mockResolvedValueOnce({
      id: 'profile-1',
      dietaryRestrictions: ['Gluten-Free'],
    });
    const { default: profileRoutes } = await import('../routes/profile');
    const app = new Hono();
    app.route('/api/profile', profileRoutes);
    const res = await app.request('/api/profile', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({ dietaryRestrictions: ['Gluten-Free'], mealsPerDay: 3 }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.dietaryRestrictions).toContain('Gluten-Free');
  });

  it('PATCH /api/profile rejects invalid mealsPerDay', async () => {
    const { default: profileRoutes } = await import('../routes/profile');
    const app = new Hono();
    app.route('/api/profile', profileRoutes);
    const res = await app.request('/api/profile', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({ mealsPerDay: 10 }),
    });
    expect(res.status).toBe(400);
  });
});

describe('LLM Config Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /api/llm/config returns config with masked key', async () => {
    mockGetConfig.mockResolvedValueOnce({
      id: 'config-1',
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKeyEncrypted: 'sk-test-key-12345678',
      modelName: 'gpt-4o',
      maxTokens: 4096,
      temperature: '0.70',
    });
    const { default: llmConfigRoutes } = await import('../routes/llm-config');
    const app = new Hono();
    app.route('/api/llm', llmConfigRoutes);
    const res = await app.request('/api/llm/config', {
      headers: { 'X-User-Id': 'user-1' },
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.provider).toBe('openai-compatible');
    expect(body.data.api_key_masked).toContain('****');
    expect(body.data.base_url).toBe('https://api.openai.com/v1');
  });

  it('GET /api/llm/config returns null when no config', async () => {
    mockGetConfig.mockResolvedValueOnce(null);
    const { default: llmConfigRoutes } = await import('../routes/llm-config');
    const app = new Hono();
    app.route('/api/llm', llmConfigRoutes);
    const res = await app.request('/api/llm/config', {
      headers: { 'X-User-Id': 'user-1' },
    });
    const body = (await res.json()) as any;
    expect(body.data).toBeNull();
  });

  it('PUT /api/llm/config saves config', async () => {
    mockUpsertConfig.mockResolvedValueOnce({
      id: 'config-1',
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelName: 'gpt-4o',
      maxTokens: 4096,
      temperature: '0.70',
    });
    const { default: llmConfigRoutes } = await import('../routes/llm-config');
    const app = new Hono();
    app.route('/api/llm', llmConfigRoutes);
    const res = await app.request('/api/llm/config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({
        base_url: 'https://api.openai.com/v1',
        api_key: 'sk-test-key',
        model_name: 'gpt-4o',
      }),
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.model_name).toBe('gpt-4o');
  });

  it('PUT /api/llm/config rejects invalid URLs', async () => {
    const { default: llmConfigRoutes } = await import('../routes/llm-config');
    const app = new Hono();
    app.route('/api/llm', llmConfigRoutes);
    const res = await app.request('/api/llm/config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({
        base_url: 'not-a-url',
        api_key: 'sk-test',
        model_name: 'gpt-4o',
      }),
    });
    expect(res.status).toBe(400);
  });

  it('DELETE /api/llm/config deletes config', async () => {
    mockDeleteConfig.mockResolvedValueOnce(undefined);
    const { default: llmConfigRoutes } = await import('../routes/llm-config');
    const app = new Hono();
    app.route('/api/llm', llmConfigRoutes);
    const res = await app.request('/api/llm/config', {
      method: 'DELETE',
      headers: { 'X-User-Id': 'user-1' },
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
  });

  it('POST /api/llm/test tests connection', async () => {
    mockTestConnection.mockResolvedValueOnce({
      success: true,
      model: 'gpt-4o',
      latency_ms: 500,
      supports_tool_calling: true,
    });
    const { default: llmConfigRoutes } = await import('../routes/llm-config');
    const app = new Hono();
    app.route('/api/llm', llmConfigRoutes);
    const res = await app.request('/api/llm/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({
        base_url: 'https://api.openai.com/v1',
        api_key: 'sk-test',
        model_name: 'gpt-4o',
      }),
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.latency_ms).toBe(500);
  });
});

describe('Recipe Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('POST /api/recipes/search falls back to TheMealDB when Spoonacular is not configured', async () => {
    delete process.env.SPOONACULAR_API_KEY;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          meals: [
            {
              idMeal: '52772',
              strMeal: 'Teriyaki Chicken',
              strMealThumb: 'img.jpg',
              strArea: 'Japanese',
              strSource: 'https://example.com',
            },
          ],
        }),
      }),
    );
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      // Distinct query so a real Redis cache entry can't satisfy this branch
      body: JSON.stringify({ query: 'zzz-themealdb-fallback', maxResults: 5 }),
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ source: 'themealdb', title: 'Teriyaki Chicken' });
  });

  it('POST /api/recipes/search calls Spoonacular and returns results', async () => {
    process.env.SPOONACULAR_API_KEY = 'test-key';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          results: [{ id: 1, title: 'Pasta', image: 'img.jpg' }],
        }),
      }),
    );
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({ query: 'mousaka' }),
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].title).toBe('Pasta');
  });

  it('POST /api/recipes/search falls back to TheMealDB when Spoonacular fails', async () => {
    process.env.SPOONACULAR_API_KEY = 'test-key';
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new Error('Spoonacular down'))
        .mockResolvedValueOnce({
          ok: true,
          json: vi.fn().mockResolvedValue({
            meals: [{ idMeal: '52771', strMeal: 'Chicken Curry', strArea: 'Indian' }],
          }),
        }),
    );
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({ query: 'chicken' }),
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].source).toBe('themealdb');
  });

  it('GET /api/recipes/:id returns recipe detail', async () => {
    process.env.SPOONACULAR_API_KEY = 'test-key';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({ id: 12345, title: 'Pasta Detail' }),
      }),
    );
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/12345', {
      headers: { 'X-User-Id': 'user-1' },
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.title).toBe('Pasta Detail');
  });

  it('GET /api/recipes/:id returns 404 when not found', async () => {
    delete process.env.SPOONACULAR_API_KEY;
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/99999', {
      headers: { 'X-User-Id': 'user-1' },
    });
    expect(res.status).toBe(404);
  });

  it('POST /api/recipes/extract returns error when no Spoonacular key', async () => {
    delete process.env.SPOONACULAR_API_KEY;
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    app.onError((err: any, c: any) => {
      const status = err.status ?? 500;
      return c.json({ success: false, error: err.message ?? 'Internal server error' }, status);
    });
    const res = await app.request('/api/recipes/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({ url: 'https://example.com/recipe' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toContain('Spoonacular');
  });

  it('POST /api/recipes/extract requires URL', async () => {
    process.env.SPOONACULAR_API_KEY = 'test-key';
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/recipes/extract extracts recipe from URL', async () => {
    process.env.SPOONACULAR_API_KEY = 'test-key';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({ title: 'Extracted Recipe', ingredients: [] }),
      }),
    );
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({ url: 'https://example.com/recipe' }),
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.title).toBe('Extracted Recipe');
  });
});

describe('Validation Routes', () => {
  const mockValidateRecipe = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('POST /api/validation/validate-recipe validates a recipe', async () => {
    vi.doMock('../services/validation-service', () => ({
      ValidationService: vi.fn().mockImplementation(() => ({
        validateRecipe: mockValidateRecipe,
      })),
    }));
    mockValidateRecipe.mockResolvedValueOnce({
      recipeId: 'recipe_1',
      status: 'success',
      nutrition: null,
      source: 'usda',
      confidence: 'high',
      warnings: [],
      validatedAt: new Date().toISOString(),
    });
    const { default: validationRoutes } = await import('../routes/validation');
    const app = new Hono();
    app.route('/api/validation', validationRoutes);
    const res = await app.request('/api/validation/validate-recipe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({
        recipeId: 'recipe_1',
        ingredients: ['1 cup chicken'],
        servings: 2,
        claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 30 },
      }),
    });
    expect(res.status).toBe(200);
  });

  it('POST /api/validation/validate-batch requires recipes array', async () => {
    const { default: validationRoutes } = await import('../routes/validation');
    const app = new Hono();
    app.route('/api/validation', validationRoutes);
    const res = await app.request('/api/validation/validate-batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'user-1',
      },
      body: JSON.stringify({ recipes: [] }),
    });
    expect(res.status).toBe(400);
  });
});

describe('Meal Plan Routes', () => {
  const mockListMealPlans = vi.fn();
  const mockGetMealPlanWithItems = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /api/meal-plans returns list', async () => {
    vi.doMock('../services/index', () => ({
      MealPlanService: vi.fn().mockImplementation(() => ({
        listMealPlans: mockListMealPlans,
        getMealPlanWithItems: mockGetMealPlanWithItems,
      })),
    }));
    mockListMealPlans.mockResolvedValueOnce([
      { id: 'plan-1', title: 'Weekly Plan', status: 'active' },
    ]);
    const { default: mealPlanRoutes } = await import('../routes/meal-plans');
    const app = new Hono();
    app.route('/api/meal-plans', mealPlanRoutes);
    const res = await app.request('/api/meal-plans', {
      headers: { 'X-User-Id': 'user-1' },
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
  });

  it('GET /api/meal-plans/:id returns 404 for missing plan', async () => {
    mockGetMealPlanWithItems.mockResolvedValueOnce(null);
    const { default: mealPlanRoutes } = await import('../routes/meal-plans');
    const app = new Hono();
    app.route('/api/meal-plans', mealPlanRoutes);
    const res = await app.request('/api/meal-plans/non-existent', {
      headers: { 'X-User-Id': 'user-1' },
    });
    expect(res.status).toBe(404);
  });
});
