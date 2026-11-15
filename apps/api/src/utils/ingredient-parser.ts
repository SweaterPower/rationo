/**
 * Ingredient Parser
 * Parses recipe ingredient strings into structured { quantity, unit, ingredient } objects.
 *
 * Examples:
 *   "1 cup flour"        → { quantity: 1, unit: "cup", ingredient: "flour" }
 *   "2 tbsp olive oil"   → { quantity: 2, unit: "tbsp", ingredient: "olive oil" }
 *   "3 cloves garlic"    → { quantity: 3, unit: "cloves", ingredient: "garlic" }
 *   "salt to taste"      → { quantity: null, unit: null, ingredient: "salt to taste" }
 *   "1/2 tsp cinnamon"   → { quantity: 0.5, unit: "tsp", ingredient: "cinnamon" }
 */

const UNIT_PATTERNS = [
  /^(cup|cups|c)$/i,
  /^(tablespoon|tablespoons|tbsp|T)$/i,
  /^(teaspoon|teaspoons|tsp|t)$/i,
  /^(ounce|ounces|oz)$/i,
  /^(pound|pounds|lb|lbs)$/i,
  /^(gram|grams|g)$/i,
  /^(kilogram|kilograms|kg)$/i,
  /^(milliliter|milliliters|ml)$/i,
  /^(liter|liters|l)$/i,
  /^(pinch|dash)$/i,
  /^(clove|cloves)$/i,
  /^(piece|pieces|pc|pcs)$/i,
  /^(slice|slices)$/i,
  /^(can|cans)$/i,
  /^(package|packages|pkg)$/i,
  /^(bunch|bunches)$/i,
  /^(stick|sticks)$/i,
  /^(head|heads)$/i,
  /^(handful|handfuls)$/i,
  /^(medium|large|small)$/i, // size descriptors
];

const FRACTION_RE = /^(\d+)\/(\d+)$/;
const MIXED_FRACTION_RE = /^(\d+)\s+(\d+)\/(\d+)/;

export interface ParsedIngredient {
  quantity: number | null;
  unit: string | null;
  ingredient: string;
  original: string;
}

/**
 * Parse a single ingredient string into structured data.
 */
export function parseIngredient(input: string): ParsedIngredient {
  const trimmed = input.trim().replace(/^-\s*/, '').trim();

  // Match leading quantity + unit + ingredient
  // Pattern: optional number, optional unit, rest is ingredient name
  const parts = trimmed.split(/\s+/);
  let idx = 0;
  let quantity: number | null = null;
  let unit: string | null = null;

  // Try to parse quantity from first part
  if (parts.length > 0) {
    const first = parts[0]!;

    // Handle fractions like "1/2"
    const fractionMatch = first.match(FRACTION_RE);
    if (fractionMatch) {
      quantity = parseInt(fractionMatch[1]!, 10) / parseInt(fractionMatch[2]!, 10);
      idx = 1;
    } else {
      // Handle mixed fractions like "1 1/2"
      const mixedMatch = trimmed.match(MIXED_FRACTION_RE);
      if (mixedMatch) {
        quantity =
          parseInt(mixedMatch[1]!, 10) +
          parseInt(mixedMatch[2]!, 10) / parseInt(mixedMatch[3]!, 10);
        idx = 2; // skip "1" and "1/2"
      } else {
        const num = parseFloat(first);
        if (!isNaN(num)) {
          quantity = num;
          idx = 1;
        }
      }
    }
  }

  // Try to parse unit from the next part
  if (idx > 0 && parts.length > idx) {
    const next = parts[idx]!;
    if (UNIT_PATTERNS.some((p) => p.test(next))) {
      unit = next.toLowerCase();
      idx++;
    }
  }

  // Rest is the ingredient name
  const ingredient = parts.slice(idx).join(' ') || trimmed;

  return {
    quantity,
    unit,
    ingredient: ingredient.trim(),
    original: trimmed,
  };
}

/**
 * Parse multiple ingredient strings.
 */
export function parseIngredients(inputs: string[]): ParsedIngredient[] {
  return inputs.map(parseIngredient);
}

/**
 * Approximate US-cup volume in grams for water-like density (236.6 g).
 * Used to convert volumetric ingredient quantities to a mass so USDA's
 * per-100g nutrient values can be scaled correctly.
 */
const GRAMS_PER_CUP_WATER = 236.588;

// Approximate bulk density (g/ml) for common food categories. Many are close
// to water (1.0 g/ml). These are deliberate engineering approximations — the
// goal is to be *in the right ballpark* rather than 1×…100× off.
function densityGramsPerMl(ingredient: string): number {
  const s = ingredient.toLowerCase();
  if (/(flour|sugar|oat|grain|rice|pasta|semolina)/.test(s)) return 0.55;
  if (/(milk|water|broth|stock|cream|juice|wine)/.test(s)) return 1.0;
  if (/(oil|butter|honey|syrup)/.test(s)) return 0.92;
  if (/((^|\s)salt|salt$)/.test(s)) return 1.2;
  if (/(vegetable|lettuce|spinach|leafy|greens)/.test(s)) return 0.35;
  return 0.6; // default for chopped/dry goods
}

/**
 * Convert a parsed ingredient's { quantity, unit } to an approximate GRAMS
 * amount so USDA's per-100g nutrient values can be scaled correctly.
 * Returns null when the unit can't be converted reliably (countable units
 * like clove/piece/slice, or when no unit is present).
 */
export function quantityToGrams(parsed: ParsedIngredient): number | null {
  if (!parsed.quantity) return null;
  const q = parsed.quantity;
  const unit = parsed.unit;
  if (!unit) return null;

  // Mass units — direct
  switch (unit) {
    case 'g':
    case 'gram':
    case 'grams':
      return q;
    case 'kg':
    case 'kilogram':
    case 'kilograms':
      return q * 1000;
    case 'oz':
    case 'ounce':
    case 'ounces':
      return q * 28.35;
    case 'lb':
    case 'lbs':
    case 'pound':
    case 'pounds':
      return q * 453.592;
    case 'ml':
    case 'milliliter':
    case 'milliliters':
      return q; // 1 ml ≈ 1 g for water-like foods
    case 'l':
    case 'liter':
    case 'liters':
      return q * 1000;
  }

  // Volume units — scale by approximate ingredient density
  const density = densityGramsPerMl(parsed.ingredient);
  switch (unit) {
    case 'cup':
    case 'cups':
    case 'c':
      return q * GRAMS_PER_CUP_WATER * density;
    case 'tbsp':
    case 'tablespoon':
    case 'tablespoons':
      return q * 15 * density;
    case 'tsp':
    case 'teaspoon':
    case 'teaspoons':
      return q * 5 * density;
  }

  return null;
}

/**
 * Normalize a parsed ingredient for USDA search (clean it up).
 */
export function normalizeForSearch(parsed: ParsedIngredient): string {
  // Remove common descriptors that confuse USDA search
  const name = parsed.ingredient
    .replace(
      /,?\s*(optional|to taste|fresh|dried|cooked|raw|chopped|diced|minced|sliced|peeled|whole|ground|powdered|organic)\b/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();

  return name || parsed.ingredient;
}
