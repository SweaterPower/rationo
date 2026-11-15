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

  return {
    recipeId,
    status: actual.calories > 0 ? 'success' : 'failed',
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
    warnings,
    source,
    confidence,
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
    return this.tryEdamamFallback(
      recipeId,
      ingredients,
      servings,
      claimedNutrition,
      recipeCacheKey,
    );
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
          `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${usdaKey}&query=${encodeURIComponent(searchQuery)}&pageSize=1&dataType=Foundation,SR Legacy`,
          { signal: AbortSignal.timeout(10_000) },
        );
        if (!searchRes.ok) continue;

        const searchData = (await searchRes.json()) as {
          foods?: Array<{
            foodNutrients?: Array<{ nutrientId: number; value?: number }>;
          }>;
        };
        const food = searchData.foods?.[0];
        if (!food) continue;

        const nutrients = food.foodNutrients ?? [];
        const getNutrient = (id: number) => {
          const n = nutrients.find((n) => n.nutrientId === id);
          return n ? (n.value ?? 0) : 0;
        };

        // USDA nutrient values are per 100 g. Convert the ingredient to grams,
        // then scale accordingly.
        const raw = {
          calories: getNutrient(1008),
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
      const result = buildResult(
        recipeId,
        edamamResult.confidence === 'low' && edamamResult.nutrition.calories === 0
          ? null
          : edamamResult.nutrition,
        claimedNutrition,
        'edamam',
        edamamResult.confidence,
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
