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
vi.mock('../services/index', () => ({
  UserProfileService: vi.fn().mockImplementation(() => ({
    getProfile: mockGetProfile,
    updateProfile: mockUpdateProfile,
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
    expect(body.data[0]).toMatchObject({
      id: 'themealdb-52772',
      source: 'themealdb',
      sourceId: '52772',
      sourceUrl: 'https://example.com',
      title: 'Teriyaki Chicken',
    });
  });

  it('POST /api/recipes/search calls Spoonacular and returns results', async () => {
    process.env.SPOONACULAR_API_KEY = 'test-key';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          results: [
            {
              id: 1,
              title: 'Pasta',
              image: 'img.jpg',
              sourceUrl: 'https://spoonacular.com/recipes/pasta-1',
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
      body: JSON.stringify({ query: 'mousaka' }),
    });
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      id: 'spoonacular-1',
      source: 'spoonacular',
      sourceId: '1',
      sourceUrl: 'https://spoonacular.com/recipes/pasta-1',
      title: 'Pasta',
    });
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

  it('GET /api/recipes/themealdb-:id returns normalized ingredients and instructions', async () => {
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
              strCategory: 'Chicken',
              strSource: '',
              strTags: 'Meat,Spicy',
              strIngredient1: 'Chicken',
              strMeasure1: '1 whole',
              strIngredient2: 'Soy Sauce',
              strMeasure2: '1/2 cup',
              strIngredient3: '',
              strMeasure3: '',
              strInstructions: 'Step one.\r\nStep two.',
            },
          ],
        }),
      }),
    );
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/themealdb-52772', {
      headers: { 'X-User-Id': 'user-1' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data).toMatchObject({
      id: 'themealdb-52772',
      source: 'themealdb',
      sourceId: '52772',
      sourceUrl: 'https://www.themealdb.com/meal/52772',
      title: 'Teriyaki Chicken',
      category: 'Chicken',
      tags: ['Meat', 'Spicy'],
      ingredients: [
        { name: 'Chicken', measure: '1 whole' },
        { name: 'Soy Sauce', measure: '1/2 cup' },
      ],
      instructions: ['Step one.', 'Step two.'],
    });
  });

  it('GET /api/recipes/themealdb-:id returns 404 for an unknown meal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({ meals: null }),
      }),
    );
    const { default: recipeRoutes } = await import('../routes/recipes');
    const app = new Hono();
    app.route('/api/recipes', recipeRoutes);
    const res = await app.request('/api/recipes/themealdb-999999', {
      headers: { 'X-User-Id': 'user-1' },
    });
    expect(res.status).toBe(404);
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
