import { describe, it, expect } from 'vitest';

describe('cache utilities', () => {
  it('generates recipe search cache keys', async () => {
    const { recipeSearchCacheKey } = await import('../utils/cache');
    const key = recipeSearchCacheKey('chicken pasta');
    expect(key).toContain('recipe:search:');
    expect(key).toContain('chicken_pasta');
  });

  it('includes filters in search cache keys', async () => {
    const { recipeSearchCacheKey } = await import('../utils/cache');
    const key = recipeSearchCacheKey('pasta', { cuisine: 'Italian', diet: 'vegetarian' });
    expect(key).toContain('pasta');
    expect(key).toContain('cuisine=Italian');
    expect(key).toContain('diet=vegetarian');
  });

  it('generates recipe detail cache keys', async () => {
    const { recipeDetailCacheKey } = await import('../utils/cache');
    const key = recipeDetailCacheKey('spoonacular', '12345');
    expect(key).toBe('recipe:detail:spoonacular:12345');
  });

  it('generates nutrition cache keys', async () => {
    const { nutritionCacheKey } = await import('../utils/cache');
    const key = nutritionCacheKey('chicken breast');
    expect(key).toContain('nutrition:');
    expect(key).toContain('chicken_breast');
  });

  it('generates recipe nutrition cache keys', async () => {
    const { recipeNutritionCacheKey } = await import('../utils/cache');
    const key = recipeNutritionCacheKey('recipe_1');
    expect(key).toBe('nutrition:recipe:v2:recipe_1');
  });

  it('exports TTL constants', async () => {
    const { DEFAULT_TTL, RECIPE_TTL, NUTRITION_TTL } = await import('../utils/cache');
    expect(DEFAULT_TTL).toBe(3600);
    expect(RECIPE_TTL).toBe(7 * 24 * 3600);
    expect(NUTRITION_TTL).toBe(24 * 3600);
  });

  it('normalizes query for cache keys', async () => {
    const { recipeSearchCacheKey } = await import('../utils/cache');
    const key = recipeSearchCacheKey('Grilled Chicken With Rice');
    expect(key).not.toContain(' ');
    expect(key).toContain('grilled_chicken_with_rice');
  });

  it('skips undefined filter values', async () => {
    const { recipeSearchCacheKey } = await import('../utils/cache');
    const key = recipeSearchCacheKey('soup', { cuisine: undefined, diet: 'vegan' });
    expect(key).toContain('diet=vegan');
    expect(key).not.toContain('cuisine');
  });
});
