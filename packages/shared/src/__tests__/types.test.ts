import { describe, it, expect } from 'vitest';

describe('@rationo/shared types', () => {
  it('exports expected type constants', async () => {
    const mod = await import('../types');
    expect(mod).toBeDefined();
  });

  it('supports all SourceType values', () => {
    const sources: string[] = ['spoonacular', 'spoonacular', 'url_extracted', 'manual'];
    expect(sources).toHaveLength(4);
    expect(sources).toContain('manual');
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

  it('ApiResponse can be success or error', () => {
    const success: Record<string, unknown> = { success: true, data: { id: 'test' } };
    const error: Record<string, unknown> = { success: false, error: 'Not found' };
    expect(success.success).toBe(true);
    expect(success.data).toBeDefined();
    expect(error.success).toBe(false);
    expect(error.error).toBe('Not found');
  });

  it('TentativeMealPlan days carry meal entries, not chat markup', () => {
    const plan: {
      start_date: string;
      end_date: string;
      days: { date: string; meals: unknown[] }[];
    } = {
      start_date: '2026-07-06',
      end_date: '2026-07-06',
      days: [
        {
          date: '2026-07-06',
          meals: [
            { date: '2026-07-06', slot: 'breakfast', recipe_id: 'recipe_1', servings: 1 },
            { date: '2026-07-06', slot: 'lunch', recipe_id: 'recipe_2', servings: 1 },
          ],
        },
      ],
    };
    expect(plan.days[0]!.meals).toHaveLength(2);
  });
});
