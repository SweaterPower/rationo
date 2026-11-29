import { Hono } from 'hono';
import { MealPlanService } from '../services/index.js';
import { HTTPException } from 'hono/http-exception';
import { getDb } from '@rationo/database';
import { recipes } from '@rationo/database';
import { inArray, isNull, and } from 'drizzle-orm';

const router = new Hono<{ Variables: { userId: string } }>();

const mealPlanService = new MealPlanService();

// GET /api/meal-plans
router.get('/', async (c) => {
  const userId = c.get('userId');
  const plans = await mealPlanService.listMealPlans(userId);
  return c.json({ success: true, data: plans });
});

// GET /api/meal-plans/:id
router.get('/:id', async (c) => {
  const userId = c.get('userId');
  const planId = c.req.param('id');
  const plan = await mealPlanService.getMealPlanWithItems(planId);
  if (!plan) {
    throw new HTTPException(404, { message: 'Meal plan not found' });
  }
  if ((plan as any).userId !== userId) {
    throw new HTTPException(403, { message: 'Forbidden' });
  }

  // Fetch recipe data for each item in a single batched query
  const db = getDb();
  const items = (plan as any).items ?? [];
  const recipeIds = [...new Set(items.map((item: any) => item.recipeId))] as string[];

  const recipeMap: Record<string, any> = {};
  if (recipeIds.length > 0) {
    const rows = await db
      .select({
        id: recipes.id,
        title: recipes.title,
        sourceType: recipes.sourceType,
        servings: recipes.servings,
        nutritionClaimed: recipes.nutritionClaimed,
        nutritionValidated: recipes.nutritionValidated,
      })
      .from(recipes)
      .where(and(inArray(recipes.id, recipeIds), isNull(recipes.deletedAt)));
    for (const r of rows) {
      recipeMap[r.id] = r;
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
  const userId = c.get('userId');
  const plan = await mealPlanService.getMealPlanWithItems(c.req.param('id'));
  if (!plan) {
    throw new HTTPException(404, { message: 'Meal plan not found' });
  }
  if ((plan as any).userId !== userId) {
    throw new HTTPException(403, { message: 'Forbidden' });
  }

  // Aggregate nutrition from the plan's stored totals
  const totals = (plan as any).totalNutrition ?? {};
  return c.json({ success: true, data: totals });
});

export default router;
