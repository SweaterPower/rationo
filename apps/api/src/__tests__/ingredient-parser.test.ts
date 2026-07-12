import { describe, it, expect } from 'vitest';

describe('ingredient-parser', () => {
  it('parses simple "quantity unit ingredient" format', async () => {
    const { parseIngredient } = await import('../utils/ingredient-parser');
    const result = parseIngredient('1 cup flour');
    expect(result.quantity).toBe(1);
    expect(result.unit).toBe('cup');
    expect(result.ingredient).toBe('flour');
  });

  it('parses tablespoons', async () => {
    const { parseIngredient } = await import('../utils/ingredient-parser');
    const result = parseIngredient('2 tbsp olive oil');
    expect(result.quantity).toBe(2);
    expect(result.unit).toBe('tbsp');
    expect(result.ingredient).toBe('olive oil');
  });

  it('parses fractions like 1/2', async () => {
    const { parseIngredient } = await import('../utils/ingredient-parser');
    const result = parseIngredient('1/2 tsp cinnamon');
    expect(result.quantity).toBeCloseTo(0.5);
    expect(result.unit).toBe('tsp');
    expect(result.ingredient).toBe('cinnamon');
  });

  it('parses mixed fractions like 1 1/2', async () => {
    const { parseIngredient } = await import('../utils/ingredient-parser');
    const result = parseIngredient('1 1/2 cups sugar');
    expect(result.quantity).toBeCloseTo(1.5);
    expect(result.unit).toBe('cups');
    expect(result.ingredient).toBe('sugar');
  });

  it('handles "to taste" with no quantity', async () => {
    const { parseIngredient } = await import('../utils/ingredient-parser');
    const result = parseIngredient('salt to taste');
    expect(result.quantity).toBeNull();
    expect(result.unit).toBeNull();
    expect(result.ingredient).toBe('salt to taste');
  });

  it('parses multiple ingredients', async () => {
    const { parseIngredients } = await import('../utils/ingredient-parser');
    const results = parseIngredients([
      '1 cup flour',
      '2 tbsp sugar',
      '1/2 tsp salt',
    ]);
    expect(results).toHaveLength(3);
    expect(results[0]!.ingredient).toBe('flour');
    expect(results[1]!.ingredient).toBe('sugar');
    expect(results[2]!.ingredient).toBe('salt');
  });

  it('normalizes ingredient names for USDA search', async () => {
    const { parseIngredient, normalizeForSearch } = await import('../utils/ingredient-parser');
    const parsed = parseIngredient('1 cup chopped fresh tomatoes');
    const normalized = normalizeForSearch(parsed);
    expect(normalized).not.toContain('chopped');
    expect(normalized).not.toContain('fresh');
    expect(normalized.toLowerCase()).toContain('tomato');
  });

  it('handles ingredient prefixed with dash', async () => {
    const { parseIngredient } = await import('../utils/ingredient-parser');
    const result = parseIngredient('- 3 cloves garlic, minced');
    expect(result.quantity).toBe(3);
    expect(result.unit).toBe('cloves');
    expect(result.ingredient).toContain('garlic');
  });

  it('preserves original text', async () => {
    const { parseIngredient } = await import('../utils/ingredient-parser');
    const result = parseIngredient('2 cups all-purpose flour');
    expect(result.original).toBe('2 cups all-purpose flour');
  });

  it('returns empty ingredient for empty input gracefully', async () => {
    const { parseIngredient } = await import('../utils/ingredient-parser');
    const result = parseIngredient('');
    expect(result.quantity).toBeNull();
    expect(result.unit).toBeNull();
  });

  it('normalizeForSearch returns ingredient even if all descriptors removed', async () => {
    const { parseIngredient, normalizeForSearch } = await import('../utils/ingredient-parser');
    const parsed = parseIngredient('1 lb ground beef');
    const normalized = normalizeForSearch(parsed);
    expect(normalized).toBeTruthy();
  });
});