import { z } from 'zod';

// User profile validation
export const updateProfileSchema = z.object({
  dietaryRestrictions: z.array(z.string()).optional(),
  allergies: z.array(z.string()).optional(),
  dislikedIngredients: z.array(z.string()).optional(),
  preferredCuisines: z.array(z.string()).optional(),
  dailyCalorieTarget: z.number().int().min(500).max(10000).nullable().optional(),
  proteinPct: z.number().min(0).max(100).nullable().optional(),
  fatPct: z.number().min(0).max(100).nullable().optional(),
  carbPct: z.number().min(0).max(100).nullable().optional(),
  mealsPerDay: z.number().int().min(1).max(6).optional(),
});

// Recipe search validation
export const searchRecipesSchema = z.object({
  query: z.string().min(1),
  cuisine: z.string().optional(),
  diet: z.string().optional(),
  intolerances: z.string().optional(),
  maxCalories: z.number().optional(),
  maxResults: z.number().int().min(1).max(20).default(5),
});

// Recipe URL extraction — HTTPS only to avoid chaining SSRF through Spoonacular
export const extractUrlSchema = z.object({
  url: z
    .string()
    .url('Must be a valid URL')
    .refine((u) => u.startsWith('https://'), {
      message: 'Only HTTPS URLs are supported for recipe extraction',
    }),
});

// Validation schemas
export const validateRecipeSchema = z.object({
  recipeId: z.string().min(1),
  ingredients: z.array(z.string()),
  servings: z.number().int().min(1),
  claimedNutrition: z.object({
    calories: z.number(),
    protein: z.number(),
    fat: z.number(),
    carbs: z.number(),
  }),
});

// Batch validation schema
export const validateBatchSchema = z.object({
  recipes: z
    .array(
      z.object({
        recipeId: z.string().min(1),
        ingredients: z.array(z.string()).min(1, 'At least one ingredient is required'),
        servings: z.number().int().min(1),
        claimedNutrition: z.object({
          calories: z.number(),
          protein: z.number(),
          fat: z.number(),
          carbs: z.number(),
        }),
      }),
    )
    .min(1, 'At least one recipe is required'),
});
