import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const mealSlotSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2']);

export const createRecipeSchema = z.object({
  title: z.string().min(1, 'Title is required').max(500),
  servings: z.number().int().min(1).max(100).nullable().optional(),
  prepTimeMinutes: z.number().int().min(0).max(10_000).nullable().optional(),
  cookTimeMinutes: z.number().int().min(0).max(10_000).nullable().optional(),
  ingredients: z.array(z.string().max(500)).max(200).optional(),
  instructions: z.array(z.string().max(2000)).max(100).optional(),
  cuisine: z.array(z.string().max(100)).max(20).optional(),
  dietLabels: z.array(z.string().max(100)).max(20).optional(),
  nutritionClaimed: z.record(z.string(), z.unknown()).nullable().optional(),
  sourceUrl: z.string().url().max(2000).nullable().optional(),
  imageUrl: z.string().url().max(2000).nullable().optional(),
  sourceType: z.enum(['manual', 'spoonacular', 'themealdb', 'url_extracted']).optional(),
  sourceId: z.string().max(255).nullable().optional(),
});

export const updateRecipeSchema = createRecipeSchema.partial().extend({
  version: z.number().int().min(1).optional(),
});

export const createPlanSchema = z.object({
  title: z.string().max(255).nullable().optional(),
  startDate: isoDate,
  endDate: isoDate,
});

export const updatePlanSchema = z.object({
  title: z.string().max(255).nullable().optional(),
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  status: z.enum(['active', 'archived']).optional(),
  version: z.number().int().min(1).optional(),
});

export const addPlanItemSchema = z.object({
  recipeId: z.string().uuid('recipeId must be a UUID'),
  date: isoDate,
  mealSlot: mealSlotSchema,
  servingsPlanned: z.number().int().min(1).max(50).optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export const updatePlanItemSchema = z.object({
  date: isoDate.optional(),
  mealSlot: mealSlotSchema.optional(),
  servingsPlanned: z.number().int().min(1).max(50).optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export const addShoppingItemSchema = z.object({
  name: z.string().min(1).max(255),
  quantity: z.number().min(0).max(1_000_000).nullable().optional(),
  unit: z.string().max(50).nullable().optional(),
  category: z
    .enum([
      'produce',
      'dairy',
      'meat',
      'seafood',
      'bakery',
      'pantry',
      'spices',
      'frozen',
      'beverages',
      'other',
    ])
    .optional(),
});

export const setCheckedSchema = z.object({
  checked: z.boolean(),
});
