import {
  parseIngredients,
  normalizeForSearch,
  quantityToGrams,
} from '../utils/ingredient-parser.js';
import { getEdamamNutrition } from '../utils/edamam.js';
import {
  cacheGet,
  cacheSet,
  nutritionCacheKey,
  recipeNutritionCacheKey,
  NUTRITION_TTL,
} from '../utils/cache.js';

export interface ValidationRequest {
  recipeId: string;
  ingredients: string[];
  servings: number;
  claimedNutrition: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
  };
}

export interface ValidationResponse {
  recipeId: string;
  status: 'success' | 'partial' | 'failed';
  nutrition: {
    calories: { claimed: number; actual: number; diff: number; unit: 'kcal' };
    protein: { claimed: number; actual: number; diff: number; unit: 'g' };
    fat: { claimed: number; actual: number; diff: number; unit: 'g' };
    carbs: { claimed: number; actual: number; diff: number; unit: 'g' };
    fiber: { claimed: number | null; actual: number; unit: 'g' };
    sugar: { actual: number; unit: 'g' };
    sodium: { actual: number; unit: 'mg' };
  } | null;
  warnings: Array<{ type: string; message: string; severity: 'info' | 'warning' | 'error' }>;
  source: 'usda' | 'edamam' | null;
  confidence: 'high' | 'medium' | 'low';
  validatedAt: string;
}

interface UsdaNutrient {
  nutrientId: number;
  value?: number;
}

interface UsdaFood {
  description?: string;
  dataType?: string;
  foodNutrients?: UsdaNutrient[];
}

// FDC energy ids: 1008 Energy (kcal), 2047 Atwater General Factors,
// 2048 Atwater Specific Factors. Foundation foods often only have the latter.
const USDA_ENERGY_IDS = [1008, 2047, 2048];

// Prefer plain ingredients over processed/deli variants when the query itself
// does not ask for a preparation method.
const USDA_PREPARED_TERMS = [
  'lunchmeat',
  'deli',
  'sliced',
  'breaded',
  'flavored',
  'seasoned',
  'canned',
  'prepackaged',
  'roll',
  'fried',
  'oven-roasted',
  'rotisserie',
  'restaurant',
  'fast food',
];

function getUsdaEnergy(nutrients: UsdaNutrient[]): number {
  for (const id of USDA_ENERGY_IDS) {
    const value = nutrients.find((n) => n.nutrientId === id)?.value;
    if (value != null && value > 0) return value;
  }
  return 0;
}

function pickBestUsdaFood(foods: UsdaFood[], query: string): UsdaFood | null {
  const queryLower = query.toLowerCase();
  const tokens = queryLower.split(/\s+/).filter(Boolean);
  let best: UsdaFood | null = null;
  let bestScore = -Infinity;

  for (const food of foods) {
    const nutrients = food.foodNutrients ?? [];
    if (getUsdaEnergy(nutrients) <= 0) continue;

    const description = (food.description ?? '').toLowerCase();
    let score = 0;
    if ([1003, 1004, 1005].every((id) => nutrients.some((n) => n.nutrientId === id))) {
      score += 10;
    }
    for (const token of tokens) {
      if (description.includes(token)) score += 2;
    }
    for (const term of USDA_PREPARED_TERMS) {
      if (description.includes(term) && !queryLower.includes(term)) score -= 3;
    }
    if (food.dataType === 'Foundation') score += 0.5;

    if (score > bestScore) {
      bestScore = score;
      best = food;
    }
  }
  return best;
}

function buildResult(
  recipeId: string,
  actual: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
    fiber: number;
    sugar: number;
    sodium: number;
  } | null,
  claimed: { calories: number; protein: number; fat: number; carbs: number },
  source: 'usda' | 'edamam' | null,
  confidence: 'high' | 'medium' | 'low',
  warnings: Array<{ type: string; message: string; severity: 'info' | 'warning' | 'error' }> = [],
): ValidationResponse {
  if (!actual) {
    return {
      recipeId,
      status: 'failed',
      nutrition: null,
      warnings,
      source,
      confidence,
      validatedAt: new Date().toISOString(),
    };
  }

  const effectiveWarnings = [...warnings];
  const zeroEnergy = actual.calories <= 0;
  if (zeroEnergy && !effectiveWarnings.some((w) => w.type === 'missing_energy')) {
    effectiveWarnings.push({
      type: 'missing_energy',
      message: 'Nutrition data has no energy (calories) value for this recipe',
      severity: 'warning',
    });
  }

  return {
    recipeId,
    status: zeroEnergy ? 'failed' : 'success',
    nutrition: {
      calories: {
        claimed: claimed.calories,
        actual: Math.round(actual.calories),
        diff: Math.round(actual.calories - claimed.calories),
        unit: 'kcal',
      },
      protein: {
        claimed: claimed.protein,
        actual: Math.round(actual.protein),
        diff: Math.round(actual.protein - claimed.protein),
        unit: 'g',
      },
      fat: {
        claimed: claimed.fat,
        actual: Math.round(actual.fat),
        diff: Math.round(actual.fat - claimed.fat),
        unit: 'g',
      },
      carbs: {
        claimed: claimed.carbs,
        actual: Math.round(actual.carbs),
        diff: Math.round(actual.carbs - claimed.carbs),
        unit: 'g',
      },
      fiber: { claimed: null, actual: Math.round(actual.fiber), unit: 'g' },
      sugar: { actual: Math.round(actual.sugar), unit: 'g' },
      sodium: { actual: Math.round(actual.sodium), unit: 'mg' },
    },
    warnings: effectiveWarnings,
    source,
    confidence: zeroEnergy ? 'low' : confidence,
    validatedAt: new Date().toISOString(),
  };
}

export class ValidationService {
  /**
   * Validate a single recipe synchronously.
   */
  async validateRecipe(request: ValidationRequest): Promise<ValidationResponse> {
    const { recipeId, ingredients, servings, claimedNutrition } = request;

    // Check full-recipe cache first
    const recipeCacheKey = recipeNutritionCacheKey(recipeId);
    const cached = await cacheGet<ValidationResponse>(recipeCacheKey);
    if (cached) return cached;

    const usdaKey = process.env.USDA_FDC_API_KEY;
    if (!usdaKey) {
      return this.tryEdamamFallback(
        recipeId,
        ingredients,
        servings,
        claimedNutrition,
        recipeCacheKey,
      );
    }

    // Try USDA first
    const result = await this.validateWithUSDA(
      recipeId,
      ingredients,
      servings,
      claimedNutrition,
      recipeCacheKey,
      usdaKey,
    );
    if (result.status !== 'failed') {
      return result;
    }

    // Fallback to Edamam
    const fallback = await this.tryEdamamFallback(
      recipeId,
      ingredients,
      servings,
      claimedNutrition,
      recipeCacheKey,
    );
    if (fallback.status === 'failed') {
      return {
        ...fallback,
        warnings: [
          ...result.warnings,
          ...fallback.warnings.filter((w) => !result.warnings.some((u) => u.type === w.type)),
        ],
      };
    }
    return fallback;
  }

  private async validateWithUSDA(
    recipeId: string,
    ingredients: string[],
    servings: number,
    claimedNutrition: { calories: number; protein: number; fat: number; carbs: number },
    recipeCacheKey: string,
    usdaKey: string,
  ): Promise<ValidationResponse> {
    const parsedIngredients = parseIngredients(ingredients);
    const nutritionResults: Array<{
      calories: number;
      protein: number;
      fat: number;
      carbs: number;
      fiber: number;
      sugar: number;
      sodium: number;
    }> = [];
    let missingEnergyCount = 0;

    for (const parsed of parsedIngredients) {
      const searchQuery = normalizeForSearch(parsed);
      // Cache key must include amount+unit, otherwise "1 cup X" poisons "100 g X"
      const amountTag =
        parsed.quantity && parsed.unit ? `${parsed.quantity}_${parsed.unit}` : 'noamount';
      const ingCacheKey = nutritionCacheKey(`usda:${amountTag}:${searchQuery}`);
      const cached = await cacheGet<(typeof nutritionResults)[0]>(ingCacheKey);
      if (cached) {
        nutritionResults.push(cached);
        continue;
      }

      try {
        const searchRes = await fetch(
          `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${usdaKey}&query=${encodeURIComponent(searchQuery)}&pageSize=10&dataType=Foundation,SR Legacy`,
          { signal: AbortSignal.timeout(10_000) },
        );
        if (!searchRes.ok) continue;

        const searchData = (await searchRes.json()) as {
          foods?: UsdaFood[];
        };
        const foods = searchData.foods ?? [];
        if (foods.length === 0) continue;
        const food = pickBestUsdaFood(foods, searchQuery);
        if (!food) {
          missingEnergyCount += 1;
          continue;
        }

        const nutrients = food.foodNutrients ?? [];
        const getNutrient = (id: number) => {
          const n = nutrients.find((n) => n.nutrientId === id);
          return n ? (n.value ?? 0) : 0;
        };

        // USDA nutrient values are per 100 g. Convert the ingredient to grams,
        // then scale accordingly.
        const raw = {
          calories: getUsdaEnergy(nutrients),
          protein: getNutrient(1003),
          fat: getNutrient(1004),
          carbs: getNutrient(1005),
          fiber: getNutrient(1079),
          sugar: getNutrient(2000),
          sodium: getNutrient(1093),
        };

        const grams = quantityToGrams(parsed);
        if (grams == null) {
          // Cannot convert this unit to a mass — skip rather than guess wildly.
          continue;
        }
        const multiplier = grams / 100;
        const scaled = {
          calories: raw.calories * multiplier,
          protein: raw.protein * multiplier,
          fat: raw.fat * multiplier,
          carbs: raw.carbs * multiplier,
          fiber: raw.fiber * multiplier,
          sugar: raw.sugar * multiplier,
          sodium: raw.sodium * multiplier,
        };

        await cacheSet(ingCacheKey, scaled, NUTRITION_TTL);
        nutritionResults.push(scaled);
      } catch {
        // Skip failed ingredient lookups
      }
    }

    const coverage = nutritionResults.length / ingredients.length;
    const warnings: ValidationResponse['warnings'] = [];

    if (missingEnergyCount > 0) {
      warnings.push({
        type: 'missing_energy',
        message: `${missingEnergyCount} ingredient(s) had USDA search results without an energy value`,
        severity: 'warning',
      });
    }

    if (coverage < 0.5) {
      warnings.push({
        type: 'low_coverage',
        message: `Only ${Math.round(coverage * 100)}% of ingredients matched in USDA database`,
        severity: 'warning',
      });
    }

    if (nutritionResults.length === 0) {
      return buildResult(recipeId, null, claimedNutrition, 'usda', 'low', warnings);
    }

    const total = nutritionResults.reduce(
      (acc, curr) => ({
        calories: acc.calories + curr.calories,
        protein: acc.protein + curr.protein,
        fat: acc.fat + curr.fat,
        carbs: acc.carbs + curr.carbs,
        fiber: acc.fiber + curr.fiber,
        sugar: acc.sugar + curr.sugar,
        sodium: acc.sodium + curr.sodium,
      }),
      { calories: 0, protein: 0, fat: 0, carbs: 0, fiber: 0, sugar: 0, sodium: 0 },
    );

    const perServing = {
      calories: total.calories / servings,
      protein: total.protein / servings,
      fat: total.fat / servings,
      carbs: total.carbs / servings,
      fiber: total.fiber / servings,
      sugar: total.sugar / servings,
      sodium: total.sodium / servings,
    };

    const confidence: 'high' | 'medium' | 'low' =
      coverage >= 0.8 ? 'high' : coverage >= 0.5 ? 'medium' : 'low';

    const result = buildResult(
      recipeId,
      perServing,
      claimedNutrition,
      'usda',
      confidence,
      warnings,
    );
    await cacheSet(recipeCacheKey, result, NUTRITION_TTL);
    return result;
  }

  private async tryEdamamFallback(
    recipeId: string,
    ingredients: string[],
    servings: number,
    claimedNutrition: { calories: number; protein: number; fat: number; carbs: number },
    recipeCacheKey: string,
  ): Promise<ValidationResponse> {
    try {
      const edamamResult = await getEdamamNutrition(ingredients, servings);
      const warnings: ValidationResponse['warnings'] = edamamResult.warning
        ? [{ ...edamamResult.warning }]
        : [];
      const result = buildResult(
        recipeId,
        edamamResult.nutrition.calories === 0 ? null : edamamResult.nutrition,
        claimedNutrition,
        'edamam',
        edamamResult.confidence,
        warnings,
      );
      await cacheSet(recipeCacheKey, result, NUTRITION_TTL);
      return result;
    } catch {
      return buildResult(recipeId, null, claimedNutrition, null, 'low', [
        {
          type: 'no_api_key',
          message: 'No nutrition API configured (USDA FDC or Edamam). Validation unavailable.',
          severity: 'error',
        },
      ]);
    }
  }
}
