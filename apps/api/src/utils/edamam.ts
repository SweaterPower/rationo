/**
 * Edamam Nutrition Analysis API Client
 * Used as a fallback when USDA FDC has insufficient coverage.
 */

import { logger } from '../middleware/logger.js';
import { cacheGet, cacheSet, nutritionCacheKey, NUTRITION_TTL } from '../utils/cache.js';

interface EdamamNutritionResult {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  sugar: number;
  sodium: number;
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
        // Edamam couldn't parse some ingredients — return partial data
        return {
          nutrition: { calories: 0, protein: 0, fat: 0, carbs: 0, fiber: 0, sugar: 0, sodium: 0 },
          source: 'edamam',
          confidence: 'low',
        };
      }
      throw new Error(`Edamam responded with ${correctRes.status}`);
    }

    const data = (await correctRes.json()) as {
      totalNutrients?: Record<string, { quantity?: number }>;
    };

    const totalNutrients = data.totalNutrients ?? {};
    const getNutrient = (id: string) => totalNutrients[id]?.quantity ?? 0;

    const totals: EdamamNutritionResult = {
      calories: getNutrient('ENERC_KCAL'),
      protein: getNutrient('PROCNT'),
      fat: getNutrient('FAT'),
      carbs: getNutrient('CHOCDF'),
      fiber: getNutrient('FIBTG'),
      sugar: getNutrient('SUGAR'),
      sodium: getNutrient('NA'),
    };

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
      nutrition: { calories: 0, protein: 0, fat: 0, carbs: 0, fiber: 0, sugar: 0, sodium: 0 },
      source: 'edamam',
      confidence: 'low',
    };
  }
}
