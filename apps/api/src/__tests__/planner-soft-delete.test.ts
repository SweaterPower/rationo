import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';

/**
 * Integration tests for the planner soft-delete and version-ordering fixes
 * (R-9.1). They run against a REAL PostgreSQL instance and are skipped when no
 * database URL is available.
 */
const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

const DAY_MS = 24 * 60 * 60 * 1000;

describeIf('planner soft-delete invariants (integration, real Postgres)', () => {
  const TEST_USER_ID = '00000000-0000-4000-a000-0000000000c1';
  let schema: any;
  let db: any;
  let planner: any;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB_URL;
    schema = await import('@rationo/database');
    try {
      await schema.runMigration();
    } catch {
      // schema already present locally
    }
    db = schema.getDb();

    const { UserService } = await import('../services/index.js');
    await new UserService().ensureUser(TEST_USER_ID, 'planner-softdelete@rationo.test');

    const { PlannerService } = await import('../planner/service.js');
    planner = new PlannerService();
  });

  afterAll(async () => {
    if (db) await db.delete(schema.users).where(eq(schema.users.id, TEST_USER_ID));
    if (schema?.closeDb) schema.closeDb();
  });

  async function makePlan(startDate: string, endDate: string) {
    return planner.createPlan(TEST_USER_ID, { startDate, endDate });
  }

  it('a version-conflict PATCH does not soft-delete out-of-range items', async () => {
    const recipe = await planner.createRecipe(TEST_USER_ID, { title: 'Conflict Recipe' });
    const plan = await makePlan('2026-03-01', '2026-03-07');
    const item = await planner.addItem(TEST_USER_ID, plan.id, {
      recipeId: recipe.id,
      date: '2026-03-05',
      mealSlot: 'lunch',
    });

    const before = await planner.getPlan(TEST_USER_ID, plan.id);
    await expect(
      planner.updatePlan(
        TEST_USER_ID,
        plan.id,
        { startDate: '2026-03-01', endDate: '2026-03-03' },
        before.version + 5,
      ),
    ).rejects.toMatchObject({ name: 'VersionConflictError' });

    const after = await planner.getPlan(TEST_USER_ID, plan.id);
    expect(after.endDate).toBe('2026-03-07');
    expect(after.version).toBe(before.version);
    expect(after.items.map((i: any) => i.id)).toContain(item.id);

    // With the right version the same shrink still drops the out-of-range item.
    const shrunk = await planner.updatePlan(TEST_USER_ID, plan.id, {
      startDate: '2026-03-01',
      endDate: '2026-03-03',
    });
    expect(shrunk.endDate).toBe('2026-03-03');
    const trimmed = await planner.getPlan(TEST_USER_ID, plan.id);
    expect(trimmed.items.map((i: any) => i.id)).not.toContain(item.id);
  });

  it('delete and restore bump version and restore does not resurrect individual deletes', async () => {
    const recipe = await planner.createRecipe(TEST_USER_ID, { title: 'Restore Recipe' });
    const plan = await makePlan('2026-04-01', '2026-04-07');
    const kept = await planner.addItem(TEST_USER_ID, plan.id, {
      recipeId: recipe.id,
      date: '2026-04-02',
      mealSlot: 'lunch',
    });
    const removed = await planner.addItem(TEST_USER_ID, plan.id, {
      recipeId: recipe.id,
      date: '2026-04-03',
      mealSlot: 'dinner',
    });
    await planner.deleteItem(TEST_USER_ID, plan.id, removed.id);

    const manual = await planner.addShoppingItem(TEST_USER_ID, plan.id, { name: 'Manual item' });
    await planner.deleteShoppingItem(TEST_USER_ID, plan.id, manual.id);

    const beforeDelete = await planner.getPlan(TEST_USER_ID, plan.id);
    await planner.deletePlan(TEST_USER_ID, plan.id);
    const listed = await planner.listPlans(TEST_USER_ID, { includeDeleted: true });
    const deletedPlan = listed.find((p: any) => p.id === plan.id);
    expect(deletedPlan.version).toBe(beforeDelete.version + 1);
    expect(deletedPlan.updatedAt.getTime()).toBeGreaterThan(
      new Date(beforeDelete.updatedAt).getTime(),
    );

    await planner.restorePlan(TEST_USER_ID, plan.id);
    const restored = await planner.getPlan(TEST_USER_ID, plan.id);
    expect(restored.version).toBe(beforeDelete.version + 2);
    expect(restored.items.map((i: any) => i.id)).toEqual([kept.id]);

    const shopping = await planner.getShoppingList(TEST_USER_ID, plan.id);
    expect(shopping.items.map((i: any) => i.name)).not.toContain('Manual item');
  });

  it('restore respects the 30-day recovery window', async () => {
    const plan = await makePlan('2026-05-01', '2026-05-03');
    await planner.deletePlan(TEST_USER_ID, plan.id);

    await db
      .update(schema.mealPlans)
      .set({ deletedAt: new Date(Date.now() - 31 * DAY_MS) })
      .where(eq(schema.mealPlans.id, plan.id));

    await expect(planner.restorePlan(TEST_USER_ID, plan.id)).rejects.toMatchObject({
      status: 410,
      details: { reason: 'recovery_window_expired' },
    });
    expect(await planner.getPlan(TEST_USER_ID, plan.id)).toBeNull();
  });

  it('a recipe deleted while its plan is in the trash never returns on restore', async () => {
    const recipe = await planner.createRecipe(TEST_USER_ID, {
      title: 'Deleted Recipe',
      ingredients: ['2 cups flour'],
    });
    const plan = await makePlan('2026-06-01', '2026-06-03');
    await planner.addItem(TEST_USER_ID, plan.id, {
      recipeId: recipe.id,
      date: '2026-06-02',
      mealSlot: 'lunch',
    });

    await planner.deletePlan(TEST_USER_ID, plan.id);
    await planner.deleteRecipe(TEST_USER_ID, recipe.id);
    await planner.restorePlan(TEST_USER_ID, plan.id);

    const restored = await planner.getPlan(TEST_USER_ID, plan.id);
    expect(restored).not.toBeNull();
    expect(restored.items).toHaveLength(0);

    const shopping = await planner.regenerateShoppingList(TEST_USER_ID, plan.id);
    expect(shopping.items).toHaveLength(0);
  });

  it('regenerateShoppingList ignores recipes soft-deleted behind the plan', async () => {
    const recipe = await planner.createRecipe(TEST_USER_ID, {
      title: 'Legacy Dangling Recipe',
      ingredients: ['2 cups flour'],
    });
    const plan = await makePlan('2026-07-01', '2026-07-03');
    await planner.addItem(TEST_USER_ID, plan.id, {
      recipeId: recipe.id,
      date: '2026-07-02',
      mealSlot: 'lunch',
    });

    // Simulate legacy data where the recipe was deleted while an item stayed live.
    await db
      .update(schema.recipes)
      .set({ deletedAt: new Date() })
      .where(eq(schema.recipes.id, recipe.id));

    const shopping = await planner.regenerateShoppingList(TEST_USER_ID, plan.id);
    expect(shopping.items).toHaveLength(0);
  });
});
