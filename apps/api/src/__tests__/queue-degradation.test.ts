import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Hono } from 'hono';

const cacheState = vi.hoisted(() => ({ ready: false }));

vi.mock('../utils/cache', () => ({
  isRedisReady: () => cacheState.ready,
  getRedis: () => {
    throw new Error('not needed in this test');
  },
  cacheGet: vi.fn().mockResolvedValue(null),
  cacheSet: vi.fn().mockResolvedValue(undefined),
  nutritionCacheKey: (s: string) => `nutrition:${s}`,
  recipeNutritionCacheKey: (s: string) => `nutrition:recipe:${s}`,
  NUTRITION_TTL: 86400,
}));

vi.mock('../middleware/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const validRecipe = {
  recipeId: 'recipe_1',
  ingredients: ['1 cup rice'],
  servings: 1,
  claimedNutrition: { calories: 200, protein: 5, fat: 1, carbs: 40 },
};

describe('validation queue degradation', () => {
  beforeEach(() => {
    cacheState.ready = false;
  });

  it('rejects queue calls while Redis is unavailable', async () => {
    const { enqueueBatchValidation, getJobStatus, QueueUnavailableError } =
      await import('../services/validation-queue');

    await expect(enqueueBatchValidation([validRecipe])).rejects.toBeInstanceOf(
      QueueUnavailableError,
    );
    await expect(getJobStatus('some-job')).rejects.toBeInstanceOf(QueueUnavailableError);
  });

  it('answers validate-batch with 503 and a structured reason when Redis is down', async () => {
    const { default: validationRoutes } = await import('../routes/validation');
    const app = new Hono();
    app.route('/api/validation', validationRoutes);

    const res = await app.request('/api/validation/validate-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipes: [validRecipe] }),
    });

    expect(res.status).toBe(503);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.details).toEqual({ reason: 'queue_unavailable' });
    expect(body.error).toContain('Redis is not connected');
  });

  it('answers job status with 503 instead of throwing when Redis is down', async () => {
    const { default: validationRoutes } = await import('../routes/validation');
    const app = new Hono();
    app.route('/api/validation', validationRoutes);

    const res = await app.request('/api/validation/status/job-123');

    expect(res.status).toBe(503);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.details).toEqual({ reason: 'queue_unavailable' });
  });
});
