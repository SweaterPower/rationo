import { describe, it, expect } from 'vitest';

describe('validation schemas', () => {
  it('updateProfileSchema validates correct data', async () => {
    const { updateProfileSchema } = await import('../types/validation');
    const data = {
      dietaryRestrictions: ['Vegetarian', 'Gluten-Free'],
      allergies: ['peanuts'],
      mealsPerDay: 3,
    };
    const result = updateProfileSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('updateProfileSchema rejects calorie target out of range', async () => {
    const { updateProfileSchema } = await import('../types/validation');
    const result = updateProfileSchema.safeParse({ dailyCalorieTarget: 0 });
    expect(result.success).toBe(false);
  });

  it('updateProfileSchema allows null for optional numeric fields', async () => {
    const { updateProfileSchema } = await import('../types/validation');
    const result = updateProfileSchema.safeParse({
      dailyCalorieTarget: null,
      proteinPct: null,
    });
    expect(result.success).toBe(true);
  });

  it('updateProfileSchema rejects mealsPerDay > 6', async () => {
    const { updateProfileSchema } = await import('../types/validation');
    const result = updateProfileSchema.safeParse({ mealsPerDay: 10 });
    expect(result.success).toBe(false);
  });

  it('searchRecipesSchema validates search params', async () => {
    const { searchRecipesSchema } = await import('../types/validation');
    const result = searchRecipesSchema.safeParse({
      query: 'chicken',
      cuisine: 'Italian',
      maxCalories: 500,
      maxResults: 10,
    });
    expect(result.success).toBe(true);
  });

  it('searchRecipesSchema defaults maxResults to 5', async () => {
    const { searchRecipesSchema } = await import('../types/validation');
    const result = searchRecipesSchema.safeParse({ query: 'pasta' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.maxResults).toBe(5);
    }
  });

  it('createRecipeSchema accepts import source fields and rejects unknown source types', async () => {
    const { createRecipeSchema } = await import('../planner/validation');
    const accepted = createRecipeSchema.safeParse({
      title: 'Teriyaki Chicken',
      sourceType: 'spoonacular',
      sourceId: '52772',
      sourceUrl: 'https://www.spoonacular.com/meal/52772',
    });
    expect(accepted.success).toBe(true);

    const rejected = createRecipeSchema.safeParse({ title: 'X', sourceType: 'scraped' });
    expect(rejected.success).toBe(false);
  });

  it('validateRecipeSchema validates full recipe validation request', async () => {
    const { validateRecipeSchema } = await import('../types/validation');
    const result = validateRecipeSchema.safeParse({
      recipeId: 'recipe_1',
      ingredients: ['1 cup flour', '2 eggs'],
      servings: 4,
      claimedNutrition: { calories: 400, protein: 15, fat: 10, carbs: 50 },
    });
    expect(result.success).toBe(true);
  });
});
