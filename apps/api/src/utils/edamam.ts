/**
 * Edamam Nutrition Analysis API Client
 * Used as a fallback when USDA FDC has insufficient coverage.
 */

import { logger } from '../middleware/logger.js';
import { cacheGet, cacheSet, nutritionCacheKey, NUTRITION_TTL } from '../utils/cache.js';

export interface EdamamNutritionResult {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  sugar: number;
  sodium: number;
}

export interface EdamamWarning {
  type: string;
  message: string;
  severity: 'warning' | 'error';
}

interface EdamamNutrient {
  quantity?: number;
}

interface EdamamResponse {
  totalNutrients?: Record<string, EdamamNutrient>;
  ingredients?: Array<{
    parsed?: Array<{ nutrients?: Record<string, EdamamNutrient> }>;
  }>;
}

const EMPTY_NUTRITION: EdamamNutritionResult = {
  calories: 0,
  protein: 0,
  fat: 0,
  carbs: 0,
  fiber: 0,
  sugar: 0,
  sodium: 0,
};

function toNutrition(nutrients: Record<string, EdamamNutrient>): EdamamNutritionResult {
  const get = (id: string) => nutrients[id]?.quantity ?? 0;
  return {
    calories: get('ENERC_KCAL'),
    protein: get('PROCNT'),
    fat: get('FAT'),
    carbs: get('CHOCDF'),
    fiber: get('FIBTG'),
    sugar: get('SUGAR'),
    sodium: get('NA'),
  };
}

/**
 * Edamam sometimes omits totalNutrients but still returns per-ingredient
 * parsed nutrients. Sum those so a valid analysis is not reported as zeros.
 */
function aggregateIngredientNutrients(
  ingredients: EdamamResponse['ingredients'],
): Record<string, EdamamNutrient> {
  const totals: Record<string, EdamamNutrient> = {};
  for (const ingredient of ingredients ?? []) {
    for (const parsed of ingredient.parsed ?? []) {
      for (const [id, nutrient] of Object.entries(parsed.nutrients ?? {})) {
        if (typeof nutrient?.quantity !== 'number') continue;
        totals[id] = { quantity: (totals[id]?.quantity ?? 0) + nutrient.quantity };
      }
    }
  }
  return totals;
}

/**
 * Look up nutrition for a recipe via Edamam Nutrition Analysis API.
 * Takes a list of ingredient strings and returns aggregated nutrition per serving.
 */
export async function getEdamamNutrition(
  ingredients: string[],
  servings: number,
): Promise<{
  nutrition: EdamamNutritionResult;
  source: 'edamam';
  confidence: 'high' | 'medium' | 'low';
  warning?: EdamamWarning;
}> {
  const appId = process.env.EDAMAM_APP_ID;
  const appKey = process.env.EDAMAM_APP_KEY;

  if (!appId || !appKey) {
    throw new Error('Edamam API credentials not configured (EDAMAM_APP_ID and EDAMAM_APP_KEY)');
  }

  // Check cache for recipe-level nutrition
  const joinedIngredientKey = ingredients.join('|');
  const cacheKey = nutritionCacheKey(`edamam:${joinedIngredientKey}`);
  const cached = await cacheGet<EdamamNutritionResult>(cacheKey);
  if (cached) {
    return {
      nutrition: cached,
      source: 'edamam',
      confidence: 'high',
    };
  }

  // Edamam expects ingredients as a single string, one per line
  try {
    const correctRes = await fetch(
      `https://api.edamam.com/api/nutrition-details?app_id=${appId}&app_key=${appKey}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ingr: ingredients }),
      },
    );

    if (!correctRes.ok) {
      if (correctRes.status === 422) {
        // Edamam couldn't parse some ingredients — report explicitly, don't guess.
        return {
          nutrition: { ...EMPTY_NUTRITION },
          source: 'edamam',
          confidence: 'low',
          warning: {
            type: 'edamam_parse_error',
            message: 'Edamam could not parse one or more ingredients',
            severity: 'warning',
          },
        };
      }
      throw new Error(`Edamam responded with ${correctRes.status}`);
    }

    const data = (await correctRes.json()) as EdamamResponse;

    const totalNutrients =
      data.totalNutrients && Object.keys(data.totalNutrients).length > 0
        ? data.totalNutrients
        : aggregateIngredientNutrients(data.ingredients);
    const totals = toNutrition(totalNutrients);

    if (totals.calories <= 0) {
      logger.warn(
        { keyCount: Object.keys(totalNutrients).length },
        'Edamam response has no usable nutrition totals',
      );
      return {
        nutrition: { ...EMPTY_NUTRITION },
        source: 'edamam',
        confidence: 'low',
        warning: {
          type: 'edamam_incomplete_response',
          message: 'Edamam response did not include totalNutrients or usable calories',
          severity: 'warning',
        },
      };
    }

    // Per-serving
    const perServing: EdamamNutritionResult = {
      calories: totals.calories / servings,
      protein: totals.protein / servings,
      fat: totals.fat / servings,
      carbs: totals.carbs / servings,
      fiber: totals.fiber / servings,
      sugar: totals.sugar / servings,
      sodium: totals.sodium / servings,
    };

    // Cache for 24h
    await cacheSet(cacheKey, perServing, NUTRITION_TTL);

    return {
      nutrition: perServing,
      source: 'edamam',
      confidence: 'high',
    };
  } catch (err: any) {
    logger.error({ err, message: err.message }, 'Edamam API call failed');
    return {
      nutrition: { ...EMPTY_NUTRITION },
      source: 'edamam',
      confidence: 'low',
      warning: {
        type: 'edamam_error',
        message: 'Edamam nutrition request failed',
        severity: 'warning',
      },
    };
  }
}
