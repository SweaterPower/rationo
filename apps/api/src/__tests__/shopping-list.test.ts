import { describe, it, expect } from 'vitest';
import {
  buildShoppingList,
  categorizeIngredient,
  normalizeIngredientName,
  normalizeUnit,
  shoppingLineKey,
} from '../planner/shopping-list.js';

describe('normalizeUnit', () => {
  it('maps mass units to grams', () => {
    expect(normalizeUnit(2, 'oz')).toEqual({ key: 'g', quantity: 56.7, display: 'g' });
    expect(normalizeUnit(1, 'kg')).toEqual({ key: 'g', quantity: 1000, display: 'g' });
  });

  it('maps volume units to millilitres', () => {
    expect(normalizeUnit(1, 'cup')).toEqual({ key: 'ml', quantity: 240, display: 'ml' });
    expect(normalizeUnit(2, 'l')).toEqual({ key: 'ml', quantity: 2000, display: 'ml' });
  });

  it('keeps spoons as spoons instead of collapsing to millilitres', () => {
    expect(normalizeUnit(2, 'tbsp')).toEqual({ key: 'tbsp', quantity: 2, display: 'tbsp' });
    expect(normalizeUnit(1, 'teaspoon')).toEqual({ key: 'tsp', quantity: 1, display: 'tsp' });
  });

  it('keeps countable units separate', () => {
    expect(normalizeUnit(3, 'cloves')).toEqual({
      key: 'count:clove',
      quantity: 3,
      display: 'clove',
    });
  });

  it('handles missing units and quantities', () => {
    expect(normalizeUnit(null, null)).toEqual({ key: '', quantity: null, display: null });
    expect(normalizeUnit(null, 'tsp')).toEqual({ key: 'tsp', quantity: null, display: 'tsp' });
  });
});

describe('normalizeIngredientName', () => {
  it('merges plurals', () => {
    expect(normalizeIngredientName('Tomatoes')).toBe('tomato');
    expect(normalizeIngredientName('tomato')).toBe('tomato');
  });

  it('strips preparation descriptors', () => {
    expect(normalizeIngredientName('finely chopped onion')).toBe('onion');
    expect(normalizeIngredientName('olive oil, optional')).toBe('olive oil');
  });

  it('does not merge different products', () => {
    expect(normalizeIngredientName('tomato paste')).toBe('tomato paste');
    expect(normalizeIngredientName('tomato')).toBe('tomato');
  });
});

describe('categorizeIngredient', () => {
  it('keeps ground/black pepper with spices but bell peppers with produce', () => {
    expect(categorizeIngredient('ground black pepper')).toBe('spices');
    expect(categorizeIngredient('black pepper')).toBe('spices');
    expect(categorizeIngredient('salt')).toBe('spices');
    expect(categorizeIngredient('cayenne pepper')).toBe('spices');
    expect(categorizeIngredient('bell pepper')).toBe('produce');
    expect(categorizeIngredient('red pepper')).toBe('produce');
  });

  it('assigns categories by keyword', () => {
    expect(categorizeIngredient('chicken breast')).toBe('meat');
    expect(categorizeIngredient('olive oil')).toBe('pantry');
    expect(categorizeIngredient('parsley')).toBe('produce');
    expect(categorizeIngredient('cheddar')).toBe('dairy');
    expect(categorizeIngredient('mystery item')).toBe('other');
  });
});

describe('buildShoppingList', () => {
  it('merges identical ingredients across recipes', () => {
    const list = buildShoppingList([
      { title: 'A', servings: 2, ingredients: ['1 cup flour', '2 eggs'], servingsPlanned: 2 },
      { title: 'B', servings: 2, ingredients: ['2 cups flour'], servingsPlanned: 2 },
    ]);

    const flour = list.find((l) => l.name.toLowerCase() === 'flour');
    expect(flour).toBeDefined();
    // 1 cup + 2 cups = 3 cups = 720 ml
    expect(flour!.quantity).toBe(720);
    expect(flour!.unit).toBe('ml');
  });

  it('scales ingredients by servings planned', () => {
    const list = buildShoppingList([
      { title: 'A', servings: 2, ingredients: ['200 g rice'], servingsPlanned: 4 },
    ]);
    const rice = list.find((l) => l.name.toLowerCase() === 'rice');
    expect(rice!.quantity).toBe(400);
    expect(rice!.unit).toBe('g');
  });

  it('does not scale beyond stated ingredients when servings unknown', () => {
    const list = buildShoppingList([
      { title: 'A', servings: null, ingredients: ['3 eggs'], servingsPlanned: 5 },
    ]);
    const eggs = list.find((l) => l.name.toLowerCase().startsWith('egg'));
    expect(eggs!.quantity).toBe(3);
  });

  it('keeps quantity null when an ingredient has no measure', () => {
    const list = buildShoppingList([
      { title: 'A', servings: 1, ingredients: ['salt to taste'], servingsPlanned: 1 },
    ]);
    const salt = list.find((l) => l.name.toLowerCase().startsWith('salt'));
    expect(salt!.quantity).toBeNull();
    expect(salt!.unit).toBeNull();
  });

  it('groups lines by category in a stable order', () => {
    const list = buildShoppingList([
      {
        title: 'A',
        servings: 1,
        ingredients: ['1 onion', '200 g chicken', '1 tsp salt'],
        servingsPlanned: 1,
      },
    ]);
    expect(list.map((l) => l.category)).toEqual(['produce', 'meat', 'spices']);
  });

  it('lists salt and spices in spoons, never in millilitres', () => {
    const list = buildShoppingList([
      {
        title: 'Spiced chicken',
        servings: 2,
        ingredients: [
          '1 tsp salt',
          '1/2 tsp ground black pepper',
          '1 tbsp paprika',
          '2 tbsp olive oil',
        ],
        servingsPlanned: 2,
      },
    ]);

    const salt = list.find((l) => l.name.toLowerCase() === 'salt');
    const pepper = list.find((l) => l.name.toLowerCase().includes('pepper'));
    const paprika = list.find((l) => l.name.toLowerCase() === 'paprika');
    const oil = list.find((l) => l.name.toLowerCase() === 'olive oil');

    expect({ quantity: salt!.quantity, unit: salt!.unit }).toEqual({ quantity: 1, unit: 'tsp' });
    expect({ quantity: pepper!.quantity, unit: pepper!.unit }).toEqual({
      quantity: 0.5,
      unit: 'tsp',
    });
    expect({ quantity: paprika!.quantity, unit: paprika!.unit }).toEqual({
      quantity: 1,
      unit: 'tbsp',
    });
    expect({ quantity: oil!.quantity, unit: oil!.unit }).toEqual({ quantity: 2, unit: 'tbsp' });
    // The whole point of the task: no "5 ml salt" and no "15 ml paprika".
    expect(list.some((l) => l.unit === 'ml')).toBe(false);
  });

  it('keeps spoons when a recipe is scaled by servings planned', () => {
    const list = buildShoppingList([
      {
        title: 'A',
        servings: 2,
        ingredients: ['1 tsp salt', '1 tbsp paprika'],
        servingsPlanned: 4,
      },
    ]);

    const salt = list.find((l) => l.name.toLowerCase() === 'salt');
    const paprika = list.find((l) => l.name.toLowerCase() === 'paprika');
    expect({ quantity: salt!.quantity, unit: salt!.unit }).toEqual({ quantity: 2, unit: 'tsp' });
    expect({ quantity: paprika!.quantity, unit: paprika!.unit }).toEqual({
      quantity: 2,
      unit: 'tbsp',
    });
  });

  it('does not merge teaspoons into tablespoons or into millilitres', () => {
    const list = buildShoppingList([
      { title: 'A', servings: 1, ingredients: ['1 tsp salt', '1 tbsp salt'], servingsPlanned: 1 },
    ]);

    const salt = list.filter((l) => l.name.toLowerCase() === 'salt');
    expect(salt.map((l) => [l.quantity, l.unit])).toEqual([
      [1, 'tsp'],
      [1, 'tbsp'],
    ]);
    expect(list.some((l) => l.unit === 'ml')).toBe(false);
  });

  it('still shows liquid ingredients in millilitres', () => {
    // Guard against over-correcting: only spoons stay spoons.
    const list = buildShoppingList([
      { title: 'A', servings: 1, ingredients: ['200 ml milk', '1 cup water'], servingsPlanned: 1 },
    ]);

    const milk = list.find((l) => l.name.toLowerCase() === 'milk');
    const water = list.find((l) => l.name.toLowerCase() === 'water');
    expect({ quantity: milk!.quantity, unit: milk!.unit }).toEqual({ quantity: 200, unit: 'ml' });
    expect({ quantity: water!.quantity, unit: water!.unit }).toEqual({ quantity: 240, unit: 'ml' });
  });

  it('collects original ingredient strings', () => {
    const list = buildShoppingList([
      { title: 'A', servings: 2, ingredients: ['1 cup flour'], servingsPlanned: 2 },
      { title: 'B', servings: 2, ingredients: ['2 cups flour'], servingsPlanned: 2 },
    ]);
    const flour = list.find((l) => l.name.toLowerCase() === 'flour');
    expect(flour!.originals).toEqual(['1 cup flour', '2 cups flour']);
  });
});

describe('shoppingLineKey', () => {
  it('is stable across spelling and casing', () => {
    expect(shoppingLineKey('Tomatoes', 'g')).toBe(shoppingLineKey('tomato', 'G'));
  });
});
