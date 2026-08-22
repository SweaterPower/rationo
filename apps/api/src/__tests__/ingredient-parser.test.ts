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

  it('quantityToGrams converts mass units directly', async () => {
    const { parseIngredient, quantityToGrams } = await import('../utils/ingredient-parser');
    expect(quantityToGrams(parseIngredient('100 g chicken'))).toBeCloseTo(100, 5);
    expect(quantityToGrams(parseIngredient('1 kg rice'))).toBeCloseTo(1000, 3);
    expect(quantityToGrams(parseIngredient('8 oz beef'))).toBeCloseTo(8 * 28.35, 3);
    expect(quantityToGrams(parseIngredient('1 lb flour'))).toBeCloseTo(453.592, 3);
  });

  it('quantityToGrams converts volume units using density', async () => {
    const { parseIngredient, quantityToGrams } = await import('../utils/ingredient-parser');
    // 1 cup water ≈ 236.6 g; 1 cup flour ≈ 236.6 * 0.55 ≈ 130 g
    const water = quantityToGrams(parseIngredient('1 cup water'))!;
    expect(water).toBeGreaterThan(200);
    expect(water).toBeLessThan(260);
    const flour = quantityToGrams(parseIngredient('1 cup flour'))!;
    expect(flour).toBeGreaterThan(100);
    expect(flour).toBeLessThan(160);
    // 1 tbsp oil ≈ 15 * 0.92 ≈ 13.8 g
    const oil = quantityToGrams(parseIngredient('1 tbsp olive oil'))!;
    expect(oil).toBeGreaterThan(10);
    expect(oil).toBeLessThan(20);
  });

  it('quantityToGrams returns null for countable units or missing quantity', async () => {
    const { parseIngredient, quantityToGrams } = await import('../utils/ingredient-parser');
    expect(quantityToGrams(parseIngredient('3 cloves garlic'))).toBeNull();
    expect(quantityToGrams(parseIngredient('2 slices bread'))).toBeNull();
    expect(quantityToGrams(parseIngredient('salt to taste'))).toBeNull();
  });
});