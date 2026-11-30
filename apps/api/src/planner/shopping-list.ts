/**
 * Shopping list aggregation.
 *
 * Pure functions: given meal-plan items (recipe ingredients × servings), produce
 * a merged shopping list. No DB, no HTTP — this is the part that must be easy to
 * test and safe to change.
 *
 * Merging rules:
 *  - Ingredients merge when their normalized name AND compatible unit match.
 *  - Mass units normalize to grams, volume units to millilitres; countable units
 *    (clove, piece, slice…) merge only with the identical unit.
 *  - If any merged line has no quantity ("salt to taste"), the result has no
 *    quantity either — we never invent numbers.
 */

import { parseIngredient, type ParsedIngredient } from '../utils/ingredient-parser.js';

export type ShoppingCategory =
  | 'produce'
  | 'dairy'
  | 'meat'
  | 'seafood'
  | 'bakery'
  | 'pantry'
  | 'spices'
  | 'frozen'
  | 'beverages'
  | 'other';

export interface ShoppingListLine {
  /** Display name (first-seen spelling, title-cased for output). */
  name: string;
  quantity: number | null;
  unit: string | null;
  category: ShoppingCategory;
  /** Source ingredient strings, handy for debugging and for the UI tooltip. */
  originals: string[];
}

export interface RecipeForShopping {
  title: string;
  servings: number | null;
  ingredients: string[];
  /** How many servings of this recipe the plan uses at this spot. */
  servingsPlanned: number;
}

// ── Unit normalization ─────────────────────────────────────────────────────

const MASS_TO_GRAMS: Record<string, number> = {
  g: 1,
  gram: 1,
  grams: 1,
  kg: 1000,
  kilogram: 1000,
  kilograms: 1000,
  oz: 28.35,
  ounce: 28.35,
  ounces: 28.35,
  lb: 453.59,
  lbs: 453.59,
  pound: 453.59,
  pounds: 453.59,
};

const VOLUME_TO_ML: Record<string, number> = {
  ml: 1,
  milliliter: 1,
  milliliters: 1,
  l: 1000,
  liter: 1000,
  liters: 1000,
  cup: 240,
  cups: 240,
  c: 240,
};

// Spoons stay spoons. Collapsing tsp/tbsp into millilitres makes "1 tsp salt"
// read as "5 ml salt", which nobody wants on a shopping list. They merge with
// themselves and display as spoons.
const SPOON_UNITS: Record<string, { key: string; factor: number; display: string }> = {
  tsp: { key: 'tsp', factor: 1, display: 'tsp' },
  teaspoon: { key: 'tsp', factor: 1, display: 'tsp' },
  teaspoons: { key: 'tsp', factor: 1, display: 'tsp' },
  tbsp: { key: 'tbsp', factor: 1, display: 'tbsp' },
  tablespoon: { key: 'tbsp', factor: 1, display: 'tbsp' },
  tablespoons: { key: 'tbsp', factor: 1, display: 'tbsp' },
};

interface NormalizedUnit {
  /** Canonical merge key, e.g. "g", "ml", "clove". Empty for unitless. */
  key: string;
  /** Quantity converted into the canonical unit. */
  quantity: number | null;
  /** What we show the user. */
  display: string | null;
}

export function normalizeUnit(quantity: number | null, unit: string | null): NormalizedUnit {
  if (!unit) {
    return { key: '', quantity, display: null };
  }
  const u = unit.toLowerCase().trim();

  const mass = MASS_TO_GRAMS[u];
  if (mass !== undefined) {
    return {
      key: 'g',
      quantity: quantity === null ? null : quantity * mass,
      display: 'g',
    };
  }

  const volume = VOLUME_TO_ML[u];
  if (volume !== undefined) {
    return {
      key: 'ml',
      quantity: quantity === null ? null : quantity * volume,
      display: 'ml',
    };
  }

  const spoon = SPOON_UNITS[u];
  if (spoon) {
    return {
      key: spoon.key,
      quantity: quantity === null ? null : quantity * spoon.factor,
      display: spoon.display,
    };
  }

  // Countable / ambiguous units merge only with themselves.
  const canonical = u.replace(/s$/, '');
  return { key: `count:${canonical}`, quantity, display: canonical };
}

/** Render a canonical quantity back into something a human wants to read. */
export function formatQuantity(n: NormalizedUnit): {
  quantity: number | null;
  unit: string | null;
} {
  if (n.quantity === null || !n.display) return { quantity: n.quantity, unit: n.display };

  if (n.display === 'g' && n.quantity >= 1000) {
    return { quantity: round(n.quantity / 1000, 2), unit: 'kg' };
  }
  if (n.display === 'ml' && n.quantity >= 1000) {
    return { quantity: round(n.quantity / 1000, 2), unit: 'l' };
  }
  return { quantity: round(n.quantity, 2), unit: n.display };
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// ── Name normalization ─────────────────────────────────────────────────────

const DESCRIPTOR_RE =
  /,?\s*(optional|to taste|fresh|dried|cooked|raw|chopped|diced|minced|sliced|peeled|whole|ground|powdered|organic|finely|roughly|thinly|large|medium|small|extra)\b/gi;

/**
 * Normalized merge key for an ingredient name. Deliberately conservative:
 * we only strip preparation words and simple plurals so that "Tomatoes" and
 * "tomato" merge while "tomato paste" stays separate.
 */
export function normalizeIngredientName(name: string): string {
  let s = name
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(DESCRIPTOR_RE, ' ')
    .replace(/[.,;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Simple plural stripping, skipping short words and words ending in "ss".
  if (s.length > 3 && s.endsWith('es') && !s.endsWith('ses')) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);

  return s.trim();
}

// ── Categorization ─────────────────────────────────────────────────────────

const CATEGORY_RULES: Array<[ShoppingCategory, RegExp]> = [
  [
    'produce',
    /\b(tomato|onion|garlic|carrot|potato|lettuce|spinach|kale|broccoli|cucumber|zucchini|celery|mushroom|avocado|lemon|lime|apple|banana|orange|berry|berries|herb|parsley|cilantro|basil|thyme|ginger|scallion|cabbage|pumpkin|squash|eggplant|corn|pea|bean\s*sprout|(red|green|yellow|bell|sweet)\s*peppers?)/i,
  ],
  [
    'meat',
    /\b(chicken|beef|pork|lamb|turkey|bacon|sausage|ham|meat|steak|mince|ground\s*(beef|pork|turkey))/i,
  ],
  ['seafood', /\b(fish|salmon|tuna|shrimp|prawn|cod|tilapia|anchovy|mussel|clam|squid|seafood)/i],
  ['dairy', /\b(milk|cheese|butter|cream|yogurt|yoghurt|egg|parmesan|mozzarella|cheddar|feta)/i],
  ['bakery', /\b(bread|bun|bagel|tortilla|pita|baguette|croissant|pastry)/i],
  [
    'spices',
    /\b(salt|pepper|peppercorn|black\s*pepper|white\s*pepper|cayenne|chili\s*flakes?|cumin|paprika|cinnamon|turmeric|oregano|chili|curry|nutmeg|clove|cardamom|spice|seasoning)/i,
  ],
  [
    'pantry',
    /\b(flour|sugar|rice|pasta|oil|vinegar|sauce|stock|broth|honey|syrup|yeast|baking|noodle|oat|lentil|chickpea|canned|can|tin|water|wine)/i,
  ],
  ['frozen', /\b(frozen)/i],
  ['beverages', /\b(juice|coffee|tea|soda|water\s*bottle)/i],
];

export function categorizeIngredient(name: string): ShoppingCategory {
  for (const [category, re] of CATEGORY_RULES) {
    if (re.test(name)) return category;
  }
  return 'other';
}

// ── Aggregation ────────────────────────────────────────────────────────────

function titleCase(name: string): string {
  return name.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Display name: keeps the original spelling/plural, drops preparation noise. */
function displayName(ingredient: string): string {
  const cleaned = ingredient
    .replace(/,\s*(optional|to taste)\b/gi, '')
    .replace(/\s+(to taste|optional)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || ingredient.trim();
}

/**
 * Build a shopping list from a set of planned recipes.
 *
 * Each entry is one recipe × the number of servings planned. Ingredients are
 * scaled by `servingsPlanned / recipe.servings` when both are known, otherwise
 * taken as written.
 */
export function buildShoppingList(entries: RecipeForShopping[]): ShoppingListLine[] {
  interface Bucket {
    name: string;
    key: string;
    unitKey: string;
    quantity: number | null;
    hasImplicitQuantity: boolean;
    originals: string[];
    seen: Set<string>;
  }

  const buckets = new Map<string, Bucket>();

  for (const entry of entries) {
    const baseServings = entry.servings && entry.servings > 0 ? entry.servings : null;
    const planned = entry.servingsPlanned > 0 ? entry.servingsPlanned : 1;
    const scale = baseServings ? planned / baseServings : 1;

    for (const raw of entry.ingredients ?? []) {
      const parsed: ParsedIngredient = parseIngredient(raw);
      const name = normalizeIngredientName(parsed.ingredient);
      if (!name) continue;

      const scaledQuantity = parsed.quantity === null ? null : round(parsed.quantity * scale, 3);
      const normalized = normalizeUnit(scaledQuantity, parsed.unit);

      const key = `${name}|${normalized.key}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          name: displayName(parsed.ingredient),
          key,
          unitKey: normalized.key,
          quantity: null,
          hasImplicitQuantity: false,
          originals: [],
          seen: new Set(),
        };
        buckets.set(key, bucket);
      }

      if (normalized.quantity === null) {
        bucket.hasImplicitQuantity = true;
      } else {
        bucket.quantity = round((bucket.quantity ?? 0) + normalized.quantity, 3);
      }

      if (!bucket.seen.has(raw)) {
        bucket.seen.add(raw);
        bucket.originals.push(raw);
      }
    }
  }

  const lines = [...buckets.values()].map<ShoppingListLine>((b) => {
    const display = formatQuantity({
      key: b.unitKey,
      quantity: b.hasImplicitQuantity ? null : b.quantity,
      display:
        b.unitKey === '' ? null : b.unitKey.startsWith('count:') ? b.unitKey.slice(6) : b.unitKey,
    });

    return {
      name: titleCase(b.name),
      quantity: display.quantity,
      unit: display.unit,
      category: categorizeIngredient(b.name),
      originals: b.originals,
    };
  });

  // Stable, human-friendly ordering: category order, then name.
  const categoryOrder: ShoppingCategory[] = [
    'produce',
    'meat',
    'seafood',
    'dairy',
    'bakery',
    'frozen',
    'pantry',
    'spices',
    'beverages',
    'other',
  ];

  lines.sort((a, b) => {
    const ca = categoryOrder.indexOf(a.category);
    const cb = categoryOrder.indexOf(b.category);
    if (ca !== cb) return ca - cb;
    return a.name.localeCompare(b.name);
  });

  return lines;
}

/** Stable key used to preserve `checked` state across regeneration. */
export function shoppingLineKey(name: string, unit: string | null): string {
  return `${normalizeIngredientName(name)}|${(unit ?? '').toLowerCase()}`;
}
