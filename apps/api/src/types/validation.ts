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

// LLM config validation
export const llmConfigSchema = z.object({
  provider: z.enum(['openai-compatible']).default('openai-compatible'),
  base_url: z.string().url('Must be a valid URL (e.g., https://api.openai.com/v1)'),
  // Optional — if omitted/empty, the existing encrypted key is preserved
  api_key: z.string().optional(),
  model_name: z.string().min(1, 'Model name is required'),
  max_tokens: z.number().int().min(256).max(128000).default(4096),
  temperature: z.number().min(0).max(2).default(0.7),
});

export const llmTestSchema = z.object({
  base_url: z.string().url(),
  api_key: z.string().min(1),
  model_name: z.string().min(1),
});

// Chat session validation
export const createSessionSchema = z.object({
  plan_start_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  plan_end_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const sendMessageSchema = z.object({
  content: z.string().min(1, 'Message content is required'),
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

// Session update schema (for PATCH /sessions/:id)
export const updateSessionSchema = z.object({
  status: z.enum(['suggesting_recipes', 'planning', 'completed', 'archived']).optional(),
  context: z
    .object({
      phase: z.enum(['suggesting_recipes', 'planning']).optional(),
      recipes: z.record(z.string(), z.any()).optional(),
      tentativePlan: z.any().nullable().optional(),
      appliedPlan: z.any().nullable().optional(),
    })
    .optional(),
});

// Session context update schema (for PATCH /sessions/:id/context).
// Fields are merged into the existing context, so the client can send only
// what changed (e.g. just the recipes map after a nutrition validation).
export const updateContextSchema = z.object({
  phase: z.enum(['suggesting_recipes', 'planning']).optional(),
  recipeCounter: z.number().int().min(0).optional(),
  recipes: z.record(z.string(), z.any()).optional(),
  tentativePlan: z.any().nullable().optional(),
  appliedPlan: z.any().nullable().optional(),
});

// Meal plan schemas
export const createMealPlanSchema = z.object({
  title: z.string().optional(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z
    .array(
      z.object({
        recipe_id: z.string().uuid(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        meal_slot: z.enum(['breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2']),
        servings_planned: z.number().int().min(1).default(1),
        notes: z.string().optional(),
      }),
    )
    .optional(),
});
