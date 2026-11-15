import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';

/**
 * End-to-end integration test for the critical path that was previously broken:
 *
 *   session → PATCH /sessions/:id/context (client edits: validated nutrition,
 *   applied plan) → POST /sessions/:id/finalize → persisted meal_plan + items.
 *
 * This runs against a REAL PostgreSQL instance. It is skipped automatically when
 * neither TEST_DATABASE_URL nor DATABASE_URL is set, so plain `npm run test`
 * without a database still passes. CI provides DATABASE_URL.
 */
const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

describeIf('meal plan finalization (integration, real Postgres)', () => {
  const TEST_USER_ID = '00000000-0000-4000-a000-0000000000aa';
  let db: any;
  let schema: any;
  let app: Hono<{ Variables: { userId: string } }>;
  const createdSessionIds: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB_URL;
    const database = await import('@rationo/database');
    schema = database;
    // CI starts from an empty database and needs the migration. A local dev DB
    // created with `drizzle-kit push` already has the tables, so a failure here
    // is expected and harmless.
    try {
      await database.runMigration();
    } catch {
      // ignore: schema already present
    }
    db = database.getDb();

    // Exercise the real dev-mode provisioning path instead of inserting directly.
    const { UserService } = await import('../services/index.js');
    await new UserService().ensureUser(TEST_USER_ID, 'integration@rationo.test');
    const [provisioned] = await db
      .select({ id: database.users.id })
      .from(database.users)
      .where(eq(database.users.id, TEST_USER_ID));
    if (!provisioned) throw new Error('ensureUser did not provision the test user');

    // Mount the real chat routes with a stub auth middleware that injects the
    // test user id (the real middleware only reads the X-User-Id header).
    const { default: chatRoutes } = await import('../routes/chat.js');
    const { errorHandler } = await import('../middleware/error.js');
    app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', async (c, next) => {
      c.set('userId', TEST_USER_ID);
      await next();
    });
    app.route('/api/chat', chatRoutes);
    app.onError(errorHandler);
  });

  afterAll(async () => {
    if (db) {
      for (const sessionId of createdSessionIds) {
        await db.delete(schema.chatSessions).where(eq(schema.chatSessions.id, sessionId));
      }
      await db.delete(schema.users).where(eq(schema.users.id, TEST_USER_ID));
    }
    if (schema?.closeDb) schema.closeDb();
  });

  async function createSession(): Promise<string> {
    const { ChatSessionService } = await import('../services/index.js');
    const session = await new ChatSessionService().createSession(TEST_USER_ID, {});
    if (!session) throw new Error('Failed to create test session');
    createdSessionIds.push(session.id);
    return session.id;
  }

  // Claimed values are deliberately different from the validated ones so the
  // test proves validated nutrition wins and is scaled by servings.
  const validatedRecipe = {
    id: 'recipe_1',
    title: 'Test Oats',
    source: 'llm_generated',
    servings: 2,
    prep_time: 1,
    cook_time: 2,
    calories: 300, // claimed
    protein: '10g',
    fat: '5g',
    carbs: '40g',
    tags: ['quick'],
    ingredients: ['1 cup oats', '1 cup milk'],
    instructions: ['Mix', 'Cook'],
    status: 'validated',
    nutritionValidated: {
      calories: 250,
      protein: 12,
      fat: 4,
      carbs: 38,
      fiber: 6,
      sugar: 2,
      sodium: 100,
      source: 'usda',
      confidence: 'high',
    },
  };

  const appliedPlan = {
    start_date: '2026-01-01',
    end_date: '2026-01-01',
    days: [
      {
        date: '2026-01-01',
        meals: [{ date: '2026-01-01', slot: 'breakfast', recipe_id: 'recipe_1', servings: 2 }],
      },
    ],
  };

  it('persists client context and finalizes with validated nutrition', async () => {
    const sessionId = await createSession();

    // 1. Client persists its context (validated recipes + applied plan).
    const patchRes = await app.request(`/api/chat/sessions/${sessionId}/context`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phase: 'planning',
        recipeCounter: 1,
        recipes: { recipe_1: validatedRecipe },
        appliedPlan,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as any;
    expect(patched.data.context.appliedPlan.days[0].meals[0].recipe_id).toBe('recipe_1');

    // 2. Server-side finalize must read the persisted context.
    const finalRes = await app.request(`/api/chat/sessions/${sessionId}/finalize`, {
      method: 'POST',
    });
    expect(finalRes.status).toBe(200);
    const body = (await finalRes.json()) as any;

    expect(body.success).toBe(true);
    expect(body.data.skipped).toEqual([]);
    // validated 250 kcal/serving × 2 servings = 500 (NOT claimed 300 × 2)
    expect(body.data.mealPlan.totalNutrition.calories).toBe(500);
    expect(body.data.mealPlan.totalNutrition.protein).toBe(24);

    // 3. Plan items + recipe were persisted and the session was archived.
    const { MealPlanService, ChatSessionService } = await import('../services/index.js');
    const planService = new MealPlanService();
    const withItems = await planService.getMealPlanWithItems(body.data.mealPlan.id);
    expect(withItems?.items).toHaveLength(1);
    expect(withItems?.items[0]!.mealSlot).toBe('breakfast');

    const session = await new ChatSessionService().getSession(sessionId);
    expect(session?.status).toBe('completed');

    // 4. Finalizing again is idempotent.
    const againRes = await app.request(`/api/chat/sessions/${sessionId}/finalize`, {
      method: 'POST',
    });
    const again = (await againRes.json()) as any;
    expect(again.data.duplicate).toBe(true);
  });

  it('rejects finalization when no meal references a known recipe', async () => {
    const sessionId = await createSession();

    const badPlan = {
      start_date: '2026-02-01',
      end_date: '2026-02-01',
      days: [
        {
          date: '2026-02-01',
          meals: [{ date: '2026-02-01', slot: 'lunch', recipe_id: 'recipe_missing', servings: 1 }],
        },
      ],
    };

    await app.request(`/api/chat/sessions/${sessionId}/context`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phase: 'planning', recipes: {}, appliedPlan: badPlan }),
    });

    const finalRes = await app.request(`/api/chat/sessions/${sessionId}/finalize`, {
      method: 'POST',
    });
    expect(finalRes.status).toBe(400);
    const body = (await finalRes.json()) as any;
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/known recipe/i);
  });
});
