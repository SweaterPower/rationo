import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { validateRecipeSchema } from '../types/validation.js';
import { HTTPException } from 'hono/http-exception';
import { ValidationService } from '../services/validation-service.js';
import { enqueueBatchValidation, getJobStatus } from '../services/validation-queue.js';

const router = new Hono();
const validationService = new ValidationService();

// POST /api/validation/validate-recipe
router.post('/validate-recipe', zValidator('json', validateRecipeSchema), async (c) => {
  const data = c.req.valid('json');
  const result = await validationService.validateRecipe(data);
  return c.json({ success: true, data: result });
});

// POST /api/validation/validate-batch
router.post('/validate-batch', async (c) => {
  const body = await c.req.json() as { recipes: Array<{
    recipeId: string;
    ingredients: string[];
    servings: number;
    claimedNutrition: { calories: number; protein: number; fat: number; carbs: number };
  }> };

  if (!body.recipes || !Array.isArray(body.recipes) || body.recipes.length === 0) {
    throw new HTTPException(400, { message: 'recipes array is required with at least one item' });
  }

  const { batchId, jobIds } = await enqueueBatchValidation(body.recipes);
  return c.json({
    success: true,
    data: {
      batchId,
      jobIds,
      status: 'queued',
      message: `${body.recipes.length} recipe(s) queued for validation`,
    },
  });
});

// GET /api/validation/status/:jobId
router.get('/status/:jobId', async (c) => {
  const { jobId } = c.req.param();
  const status = await getJobStatus(jobId);
  return c.json({ success: true, data: status });
});

export default router;