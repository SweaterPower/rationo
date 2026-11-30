import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, and, isNull } from 'drizzle-orm';

/**
 * Integration test for the planner cell-uniqueness rule: a meal plan holds at
 * most one meal per (date, meal_slot). Runs against a REAL PostgreSQL instance
 * and is skipped automatically when no database URL is available.
 */
const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

describeIf('planner cell uniqueness (integration, real Postgres)', () => {
  const TEST_USER_ID = '00000000-0000-4000-a000-0000000000bb';
  let schema: any;
  let db: any;
  let planId: string;
  let recipeId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB_URL;
    const database = await import('@rationo/database');
    schema = database;
    try {
      await database.runMigration();
    } catch {
      // schema already present locally
    }
    db = database.getDb();

    const { UserService } = await import('../services/index.js');
    await new UserService().ensureUser(TEST_USER_ID, 'planner-cell@rationo.test');

    const { PlannerService } = await import('../planner/service.js');
    const planner = new PlannerService();
    const recipe = await planner.createRecipe(TEST_USER_ID, { title: 'Cell Test Recipe' });
    recipeId = recipe.id;
    const plan = await planner.createPlan(TEST_USER_ID, {
      startDate: '2026-02-01',
      endDate: '2026-02-07',
    });
    planId = plan.id;
  });

  afterAll(async () => {
    if (db) {
      if (planId) await db.delete(schema.mealPlans).where(eq(schema.mealPlans.id, planId));
      if (recipeId) await db.delete(schema.recipes).where(eq(schema.recipes.id, recipeId));
      await db.delete(schema.users).where(eq(schema.users.id, TEST_USER_ID));
    }
    if (schema?.closeDb) schema.closeDb();
  });

  it('accepts the first meal in a cell and rejects a second one with 409', async () => {
    const { PlannerService } = await import('../planner/service.js');
    const planner = new PlannerService();

    const first = await planner.addItem(TEST_USER_ID, planId, {
      recipeId,
      date: '2026-02-01',
      mealSlot: 'lunch',
    });
    expect(first.id).toBeTruthy();

    await expect(
      planner.addItem(TEST_USER_ID, planId, {
        recipeId,
        date: '2026-02-01',
        mealSlot: 'lunch',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('allows a different slot on the same day', async () => {
    const { PlannerService } = await import('../planner/service.js');
    const planner = new PlannerService();
    const dinner = await planner.addItem(TEST_USER_ID, planId, {
      recipeId,
      date: '2026-02-01',
      mealSlot: 'dinner',
    });
    expect(dinner.id).toBeTruthy();
  });

  it('rejects moving a meal onto an occupied cell with 409', async () => {
    const { PlannerService } = await import('../planner/service.js');
    const planner = new PlannerService();
    const [dinner] = await db
      .select()
      .from(schema.mealPlanItems)
      .where(
        and(
          eq(schema.mealPlanItems.mealPlanId, planId),
          eq(schema.mealPlanItems.mealSlot, 'dinner'),
        ),
      );

    await expect(
      planner.updateItem(TEST_USER_ID, planId, dinner.id, { mealSlot: 'lunch' }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rejects a racing second insert with 409 instead of a 500', async () => {
    // Two requests that both pass the friendly pre-check: the DB constraint is
    // the real guard, and its 23505 must surface as 409 on the loser.
    const { PlannerService, PlannerError } = await import('../planner/service.js');
    const planner = new PlannerService();

    const attempts = await Promise.allSettled([
      planner.addItem(TEST_USER_ID, planId, {
        recipeId,
        date: '2026-02-03',
        mealSlot: 'breakfast',
      }),
      planner.addItem(TEST_USER_ID, planId, {
        recipeId,
        date: '2026-02-03',
        mealSlot: 'breakfast',
      }),
    ]);

    const ok = attempts.filter((a) => a.status === 'fulfilled');
    const rejected = attempts.filter((a) => a.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const err = (rejected[0] as PromiseRejectedResult).reason;
    expect(err).toBeInstanceOf(PlannerError);
    expect((err as InstanceType<typeof PlannerError>).status).toBe(409);
  });

  it('soft-deletes a plan (hides it) and restores it', async () => {
    const { PlannerService } = await import('../planner/service.js');
    const planner = new PlannerService();

    await planner.deletePlan(TEST_USER_ID, planId);
    expect(await planner.getPlan(TEST_USER_ID, planId)).toBeNull();
    const listed = await planner.listPlans(TEST_USER_ID);
    expect(listed.some((p: any) => p.id === planId)).toBe(false);

    await planner.restorePlan(TEST_USER_ID, planId);
    const restored = await planner.getPlan(TEST_USER_ID, planId);
    expect(restored).not.toBeNull();
    expect(restored!.items.length).toBeGreaterThan(0);
  });

  it('frees a slot after the occupying item is soft-deleted', async () => {
    const { PlannerService } = await import('../planner/service.js');
    const planner = new PlannerService();

    const [lunch] = await db
      .select()
      .from(schema.mealPlanItems)
      .where(
        and(
          eq(schema.mealPlanItems.mealPlanId, planId),
          eq(schema.mealPlanItems.mealSlot, 'lunch'),
          isNull(schema.mealPlanItems.deletedAt),
        ),
      );

    await planner.deleteItem(TEST_USER_ID, planId, lunch.id);
    const replacement = await planner.addItem(TEST_USER_ID, planId, {
      recipeId,
      date: '2026-02-01',
      mealSlot: 'lunch',
    });
    expect(replacement.id).toBeTruthy();
  });

  it('enforces optimistic concurrency with a version check', async () => {
    const { PlannerService, VersionConflictError } = await import('../planner/service.js');
    const planner = new PlannerService();

    const recipe = await planner.getRecipe(TEST_USER_ID, recipeId);
    const v1 = recipe!.version;
    expect(v1).toBeGreaterThanOrEqual(1);

    // First update using the version we read succeeds and bumps it.
    const updated = await planner.updateRecipe(TEST_USER_ID, recipeId, { title: 'Renamed' }, v1);
    expect(updated.version).toBe(v1 + 1);

    // Re-using the stale version must be rejected, not silently applied.
    await expect(
      planner.updateRecipe(TEST_USER_ID, recipeId, { title: 'Stale Write' }, v1),
    ).rejects.toBeInstanceOf(VersionConflictError);
  });
});
