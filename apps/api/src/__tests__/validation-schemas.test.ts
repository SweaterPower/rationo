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

  it('llmConfigSchema validates complete LLM config', async () => {
    const { llmConfigSchema } = await import('../types/validation');
    const result = llmConfigSchema.safeParse({
      provider: 'openai-compatible',
      base_url: 'https://api.openai.com/v1',
      api_key: 'sk-test-key',
      model_name: 'gpt-4o',
      max_tokens: 4096,
      temperature: 0.7,
    });
    expect(result.success).toBe(true);
  });

  it('llmConfigSchema rejects invalid URLs', async () => {
    const { llmConfigSchema } = await import('../types/validation');
    const result = llmConfigSchema.safeParse({
      base_url: 'not-a-url',
      api_key: 'sk-test',
      model_name: 'gpt-4o',
    });
    expect(result.success).toBe(false);
  });

  it('llmConfigSchema defaults to openai-compatible provider', async () => {
    const { llmConfigSchema } = await import('../types/validation');
    const result = llmConfigSchema.safeParse({
      base_url: 'https://api.openai.com/v1',
      api_key: 'sk-test',
      model_name: 'gpt-4o',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.provider).toBe('openai-compatible');
    }
  });

  it('llmTestSchema validates test connection payload', async () => {
    const { llmTestSchema } = await import('../types/validation');
    const result = llmTestSchema.safeParse({
      base_url: 'https://api.openai.com/v1',
      api_key: 'sk-test',
      model_name: 'gpt-4o',
    });
    expect(result.success).toBe(true);
  });

  it('createSessionSchema validates ISO date format', async () => {
    const { createSessionSchema } = await import('../types/validation');
    const valid = createSessionSchema.safeParse({
      plan_start_date: '2026-07-06',
      plan_end_date: '2026-07-12',
    });
    expect(valid.success).toBe(true);

    const invalid = createSessionSchema.safeParse({
      plan_start_date: '07-06-2026',
    });
    expect(invalid.success).toBe(false);
  });

  it('sendMessageSchema requires content', async () => {
    const { sendMessageSchema } = await import('../types/validation');
    const valid = sendMessageSchema.safeParse({ content: 'Hello' });
    expect(valid.success).toBe(true);

    const invalid = sendMessageSchema.safeParse({ content: '' });
    expect(invalid.success).toBe(false);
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

  it('createMealPlanSchema validates meal plan creation', async () => {
    const { createMealPlanSchema } = await import('../types/validation');
    const result = createMealPlanSchema.safeParse({
      title: 'Test Plan',
      start_date: '2026-07-06',
      end_date: '2026-07-12',
      items: [
        {
          recipe_id: '00000000-0000-4000-a000-000000000001',
          date: '2026-07-06',
          meal_slot: 'breakfast',
          servings_planned: 1,
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('createMealPlanSchema rejects invalid meal slots', async () => {
    const { createMealPlanSchema } = await import('../types/validation');
    const result = createMealPlanSchema.safeParse({
      start_date: '2026-07-06',
      end_date: '2026-07-12',
      items: [
        {
          recipe_id: '00000000-0000-4000-a000-000000000001',
          date: '2026-07-06',
          meal_slot: 'midnight_snack',
          servings_planned: 1,
        },
      ],
    });
    expect(result.success).toBe(false);
  });
});
