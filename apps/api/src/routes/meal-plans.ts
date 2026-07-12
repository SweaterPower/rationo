import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { MealPlanService } from '../services/index.js';
import { createMealPlanSchema } from '../types/validation.js';
import { HTTPException } from 'hono/http-exception';
import { getDb } from '@rationo/database';
import { recipes } from '@rationo/database';
import { eq } from 'drizzle-orm';

const router = new Hono();

const mealPlanService = new MealPlanService();

// GET /api/meal-plans
router.get('/', async (c) => {
  const userId = c.get('userId') as string;
  const plans = await mealPlanService.listMealPlans(userId);
  return c.json({ success: true, data: plans });
});

// GET /api/meal-plans/:id
router.get('/:id', async (c) => {
  const planId = c.req.param('id');
  const plan = await mealPlanService.getMealPlanWithItems(planId);
  if (!plan) {
    throw new HTTPException(404, { message: 'Meal plan not found' });
  }

  // Fetch recipe data for each item
  const db = getDb();
  const items = (plan as any).items ?? [];
  const recipeIds = [...new Set(items.map((item: any) => item.recipeId))];

  const recipeMap: Record<string, any> = {};
  if (recipeIds.length > 0) {
    for (const rid of recipeIds) {
      const [recipe] = await db
        .select({
          id: recipes.id,
          title: recipes.title,
          sourceType: recipes.sourceType,
          servings: recipes.servings,
          nutritionClaimed: recipes.nutritionClaimed,
          nutritionValidated: recipes.nutritionValidated,
        })
        .from(recipes)
        .where(eq(recipes.id, rid));
      if (recipe) {
        recipeMap[rid] = recipe;
      }
    }
  }

  // Attach recipe data to each item
  const itemsWithRecipes = items.map((item: any) => ({
    ...item,
    recipe: recipeMap[item.recipeId] ?? null,
  }));

  return c.json({
    success: true,
    data: {
      ...plan,
      items: itemsWithRecipes,
    },
  });
});

// GET /api/meal-plans/:id/nutrition
router.get('/:id/nutrition', async (c) => {
  const plan = await mealPlanService.getMealPlanWithItems(c.req.param('id'));
  if (!plan) {
    throw new HTTPException(404, { message: 'Meal plan not found' });
  }

  // Aggregate nutrition from the plan's stored totals
  const totals = (plan as any).totalNutrition ?? {};
  return c.json({ success: true, data: totals });
});

export default router;