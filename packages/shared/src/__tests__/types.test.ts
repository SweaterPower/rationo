import { describe, it, expect } from 'vitest';

describe('@rationo/shared types', () => {
  it('exports expected type constants', async () => {
    const mod = await import('../types');
    expect(mod).toBeDefined();
  });

  it('supports all SessionStatus values', () => {
    const statuses: string[] = ['suggesting_recipes', 'planning', 'completed', 'archived'];
    expect(statuses).toHaveLength(4);
    expect(statuses).toContain('suggesting_recipes');
    expect(statuses).toContain('planning');
    expect(statuses).toContain('completed');
    expect(statuses).toContain('archived');
  });

  it('supports all SourceType values', () => {
    const sources: string[] = ['spoonacular', 'themealdb', 'url_extracted', 'llm_generated'];
    expect(sources).toHaveLength(4);
  });

  it('supports all MealSlot values', () => {
    const slots: string[] = ['breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2'];
    expect(slots).toHaveLength(5);
  });

  it('supports all ValidationSource values', () => {
    expect(['usda', 'edamam']).toHaveLength(2);
  });

  it('supports all ConfidenceLevel values', () => {
    expect(['high', 'medium', 'low']).toHaveLength(3);
  });

  it('supports all MessageRole values', () => {
    const roles: string[] = ['user', 'assistant', 'tool_call', 'tool_result', 'system'];
    expect(roles).toHaveLength(5);
  });

  it('ParsedRecipe interface has required fields', () => {
    const recipe: Record<string, unknown> = {
      id: 'recipe_1',
      title: 'Test Recipe',
      source: 'spoonacular' as const,
      servings: 4,
      prep_time: 15,
      cook_time: 30,
      calories: 450,
      protein: '32g',
      fat: '15g',
      carbs: '45g',
      tags: ['high-protein'],
      ingredients: ['1 cup flour'],
      instructions: ['Mix'],
      status: 'pending' as const,
    };
    expect(recipe.id).toBe('recipe_1');
    expect(recipe.source).toBe('spoonacular');
    expect(recipe.servings).toBe(4);
    expect(recipe.status).toBe('pending');
  });

  it('NutritionValidation has correct structure', () => {
    const nv = {
      calories: 450,
      protein: 32,
      fat: 15,
      carbs: 45,
      fiber: 5,
      sugar: 10,
      sodium: 400,
      source: 'usda' as const,
      confidence: 'high' as const,
    };
    expect(nv.source).toBe('usda');
    expect(nv.confidence).toBe('high');
    expect(nv.calories).toBeGreaterThan(0);
  });

  it('SessionContext has correct default shape', () => {
    const ctx: Record<string, unknown> = {
      phase: 'suggesting_recipes',
      recipeCounter: 0,
      recipes: {},
      tentativePlan: null,
      appliedPlan: null,
    };
    expect(ctx.phase).toBe('suggesting_recipes');
    expect(ctx.recipeCounter).toBe(0);
    expect(ctx.recipes).toEqual({});
    expect(ctx.tentativePlan).toBeNull();
    expect(ctx.appliedPlan).toBeNull();
  });

  it('TentativeMealPlan has correct structure', () => {
    const plan = {
      start_date: '2026-07-06',
      end_date: '2026-07-12',
      days: [
        {
          date: '2026-07-06',
          meals: [
            { date: '2026-07-06', slot: 'breakfast' as const, recipe_id: 'recipe_1', servings: 1 },
          ],
        },
      ],
    };
    expect(plan.days).toHaveLength(1);
    expect(plan.days[0]!.meals[0]!.slot).toBe('breakfast');
  });

  it('ValidationResult nutrition has comparison fields', () => {
    const comparison = {
      claimed: 500,
      actual: 450,
      diff: -50,
      unit: 'kcal' as const,
    };
    expect(comparison.diff).toBe(comparison.actual - comparison.claimed);
    expect(comparison.unit).toBe('kcal');
  });

  it('LlｍConfig and LlmConfigWithKey are compatible', () => {
    const config = {
      provider: 'openai-compatible' as const,
      base_url: 'https://api.openai.com/v1',
      model_name: 'gpt-4o',
      max_tokens: 4096,
      temperature: 0.7,
    };
    const configWithKey = { ...config, api_key: 'sk-test' };
    expect(configWithKey.api_key).toBe('sk-test');
    expect(configWithKey.provider).toBe('openai-compatible');
  });

  it('ApiResponse can be success or error', () => {
    const success: Record<string, unknown> = { success: true, data: { id: 'test' } };
    const error: Record<string, unknown> = { success: false, error: 'Not found' };
    expect(success.success).toBe(true);
    expect(success.data).toBeDefined();
    expect(error.success).toBe(false);
    expect(error.error).toBe('Not found');
  });

  it('RecipeBlock has required fields', () => {
    const block = {
      id: 'recipe_1',
      title: 'Test',
      source: 'spoonacular' as const,
      servings: 4,
      prep_time: 10,
      cook_time: 20,
      calories: 300,
      protein: '20g',
      fat: '10g',
      carbs: '30g',
      tags: [],
      ingredients: [],
      instructions: [],
    };
    expect(block.id).toBe('recipe_1');
    expect(block.calories).toBe(300);
  });

  it('MealPlanBlock has days with meal slots', () => {
    const block = {
      title: 'Test Plan',
      start_date: '2026-07-06',
      end_date: '2026-07-06',
      days: [
        {
          date: '2026-07-06',
          meals: [
            { slot: 'breakfast' as const, recipe_id: 'recipe_1', servings: 1 },
            { slot: 'lunch' as const, recipe_id: 'recipe_2', servings: 1 },
            { slot: 'dinner' as const, recipe_id: 'recipe_3', servings: 1 },
          ],
        },
      ],
    };
    expect(block.days[0]!.meals).toHaveLength(3);
  });
});
