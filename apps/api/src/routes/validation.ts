import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { validateRecipeSchema, validateBatchSchema } from '../types/validation.js';
import { ValidationService } from '../services/validation-service.js';
import {
  enqueueBatchValidation,
  getJobStatus,
  QueueUnavailableError,
} from '../services/validation-queue.js';

const router = new Hono<{ Variables: { userId: string } }>();
const validationService = new ValidationService();

// POST /api/validation/validate-recipe
router.post('/validate-recipe', zValidator('json', validateRecipeSchema), async (c) => {
  const data = c.req.valid('json');
  const result = await validationService.validateRecipe(data);
  return c.json({ success: true, data: result });
});

// POST /api/validation/validate-batch
router.post('/validate-batch', zValidator('json', validateBatchSchema), async (c) => {
  const body = c.req.valid('json');
  try {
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
  } catch (err) {
    if (err instanceof QueueUnavailableError) {
      return c.json(
        {
          success: false,
          error: err.message,
          details: { reason: 'queue_unavailable' },
        },
        503,
      );
    }
    throw err;
  }
});

// GET /api/validation/status/:jobId
router.get('/status/:jobId', async (c) => {
  const { jobId } = c.req.param();
  try {
    const status = await getJobStatus(jobId);
    return c.json({ success: true, data: status });
  } catch (err) {
    if (err instanceof QueueUnavailableError) {
      return c.json(
        {
          success: false,
          error: err.message,
          details: { reason: 'queue_unavailable' },
        },
        503,
      );
    }
    throw err;
  }
});

export default router;
