import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq, isNull, sql } from 'drizzle-orm';

/**
 * Integration tests for planner transactions (R-9.2). They run against a REAL
 * PostgreSQL instance and are skipped when no database URL is available.
 *
 * Rollback is verified by installing a temporary trigger that fails the last
 * write of an operation; every earlier write must disappear with it.
 */
const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

describeIf('planner transactions (integration, real Postgres)', () => {
  const TEST_USER_ID = '00000000-0000-4000-a000-0000000000d2';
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
    await new UserService().ensureUser(TEST_USER_ID, 'planner-transactions@rationo.test');

    const { PlannerService } = await import('../planner/service.js');
    planner = new PlannerService();
  });

  afterAll(async () => {
    if (db) await db.delete(schema.users).where(eq(schema.users.id, TEST_USER_ID));
    if (schema?.closeDb) schema.closeDb();
  });

  /**
   * Run fn with a temporary BEFORE trigger on `table` that raises for rows of
   * one plan. The trigger is dropped afterwards even when fn throws.
   */
  async function withFailingTrigger(
    table: string,
    event: string,
    planId: string,
    fn: () => Promise<unknown>,
  ) {
    const suffix = Math.random().toString(36).slice(2, 10);
    const name = `test_fail_${suffix}`;
    await db.execute(
      sql.raw(
        `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$`,
      ),
    );
    await db.execute(
      sql.raw(
        `CREATE TRIGGER ${name} BEFORE ${event} ON ${table} FOR EACH ROW WHEN (NEW.meal_plan_id = '${planId}'::uuid) EXECUTE FUNCTION ${name}()`,
      ),
    );
    try {
      return await fn();
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${name} ON ${table}`));
      await db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${name}()`));
    }
  }

  async function makePlanWithMeal() {
    const recipe = await planner.createRecipe(TEST_USER_ID, {
      title: 'Chicken and Rice',
      ingredients: ['200 g chicken breast', '100 g rice'],
    });
    const plan = await planner.createPlan(TEST_USER_ID, {
      startDate: '2026-08-01',
      endDate: '2026-08-07',
    });
    await planner.addItem(TEST_USER_ID, plan.id, {
      recipeId: recipe.id,
      date: '2026-08-05',
      mealSlot: 'lunch',
    });
    return { recipe, plan };
  }

  it('updatePlan rolls back the plan update when item soft-delete fails', async () => {
    const { plan } = await makePlanWithMeal();
    const before = await planner.getPlan(TEST_USER_ID, plan.id);

    await expect(
      withFailingTrigger('meal_plan_items', 'UPDATE', plan.id, () =>
        planner.updatePlan(TEST_USER_ID, plan.id, {
          startDate: '2026-08-01',
          endDate: '2026-08-03',
        }),
      ),
    ).rejects.toThrow();

    const after = await planner.getPlan(TEST_USER_ID, plan.id);
    expect(after).not.toBeNull();
    expect(after.endDate).toBe('2026-08-07');
    expect(after.version).toBe(before.version);
    expect(after.items.map((i: any) => i.id)).toEqual(before.items.map((i: any) => i.id));
  });

  it('deletePlan rolls back plan and items when shopping list soft-delete fails', async () => {
    const { plan } = await makePlanWithMeal();
    await planner.regenerateShoppingList(TEST_USER_ID, plan.id);
    const before = await planner.getPlan(TEST_USER_ID, plan.id);
    const shoppingBefore = await planner.getShoppingList(TEST_USER_ID, plan.id);
    expect(shoppingBefore.items.length).toBeGreaterThan(0);

    await expect(
      withFailingTrigger('shopping_list_items', 'UPDATE', plan.id, () =>
        planner.deletePlan(TEST_USER_ID, plan.id),
      ),
    ).rejects.toThrow();

    const after = await planner.getPlan(TEST_USER_ID, plan.id);
    expect(after).not.toBeNull();
    expect(after.version).toBe(before.version);
    expect(after.items).toHaveLength(1);
    const shoppingAfter = await planner.getShoppingList(TEST_USER_ID, plan.id);
    expect(shoppingAfter.items.map((i: any) => i.id)).toEqual(
      shoppingBefore.items.map((i: any) => i.id),
    );
  });

  it('restorePlan rolls back the plan restore when shopping list restore fails', async () => {
    const { plan } = await makePlanWithMeal();
    await planner.regenerateShoppingList(TEST_USER_ID, plan.id);
    await planner.deletePlan(TEST_USER_ID, plan.id);
    const listedBefore = await planner.listPlans(TEST_USER_ID, { includeDeleted: true });
    const deletedBefore = listedBefore.find((p: any) => p.id === plan.id);
    expect(deletedBefore.deletedAt).not.toBeNull();

    await expect(
      withFailingTrigger('shopping_list_items', 'UPDATE', plan.id, () =>
        planner.restorePlan(TEST_USER_ID, plan.id),
      ),
    ).rejects.toThrow();

    expect(await planner.getPlan(TEST_USER_ID, plan.id)).toBeNull();
    const listedAfter = await planner.listPlans(TEST_USER_ID, { includeDeleted: true });
    const deletedAfter = listedAfter.find((p: any) => p.id === plan.id);
    expect(deletedAfter.deletedAt).not.toBeNull();
    expect(deletedAfter.version).toBe(deletedBefore.version);
  });

  it('regenerateShoppingList rolls back soft-delete when inserting lines fails', async () => {
    const { plan } = await makePlanWithMeal();
    const first = await planner.regenerateShoppingList(TEST_USER_ID, plan.id);
    expect(first.items.length).toBeGreaterThan(0);
    const beforeIds = first.items.map((i: any) => i.id);

    await expect(
      withFailingTrigger('shopping_list_items', 'INSERT', plan.id, () =>
        planner.regenerateShoppingList(TEST_USER_ID, plan.id),
      ),
    ).rejects.toThrow();

    const live = await db
      .select()
      .from(schema.shoppingListItems)
      .where(
        and(
          eq(schema.shoppingListItems.mealPlanId, plan.id),
          isNull(schema.shoppingListItems.deletedAt),
        ),
      );
    expect(live.map((r: any) => r.id)).toEqual(beforeIds);
  });

  it('concurrent regenerations never leave duplicate live lines', async () => {
    const { plan } = await makePlanWithMeal();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => planner.regenerateShoppingList(TEST_USER_ID, plan.id)),
    );
    for (const result of results) {
      expect(result.items).toHaveLength(2);
    }

    const live = await db
      .select()
      .from(schema.shoppingListItems)
      .where(
        and(
          eq(schema.shoppingListItems.mealPlanId, plan.id),
          isNull(schema.shoppingListItems.deletedAt),
        ),
      );
    expect(live).toHaveLength(2);
    expect(new Set(live.map((r: any) => `${r.name}|${r.unit ?? ''}`)).size).toBe(2);
  });

  it('concurrent addShoppingItem calls get distinct sort_order values', async () => {
    const { plan } = await makePlanWithMeal();
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        planner.addShoppingItem(TEST_USER_ID, plan.id, { name: `Concurrent item ${i}` }),
      ),
    );

    const live = await db
      .select()
      .from(schema.shoppingListItems)
      .where(
        and(
          eq(schema.shoppingListItems.mealPlanId, plan.id),
          isNull(schema.shoppingListItems.deletedAt),
        ),
      );
    expect(live).toHaveLength(6);
    expect(new Set(live.map((r: any) => r.sortOrder)).size).toBe(6);
  });
});
