/**
 * Planner service — the non-AI path to a meal plan.
 *
 * The user creates recipes by hand or imports them, builds a plan by placing
 * recipes into (date, slot) cells, and gets a shopping list derived from the
 * plan. No external service is involved anywhere in this path.
 *
 * This module owns its own queries rather than going through
 * `MealPlanService` (which serves the read-only `/api/meal-plans` endpoints) so
 * the two can evolve independently. Both write to the same `meal_plans` /
 * `meal_plan_items` tables.
 */

import { getDb, recipes, mealPlans, mealPlanItems, shoppingListItems } from '@rationo/database';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { buildShoppingList, shoppingLineKey } from './shopping-list.js';

/** Name of the partial unique index that makes a plan cell hold one live meal. */
export const CELL_UNIQUE_CONSTRAINT = 'uq_meal_plan_items_cell';

/** Soft-deleted plans can be restored for this many days after deletion. */
export const RECOVERY_WINDOW_DAYS = 30;
const RECOVERY_WINDOW_MS = RECOVERY_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** The shared Drizzle connection or a transaction handle opened on it. */
type QueryExecutor =
  ReturnType<typeof getDb> | Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/**
 * Translate a unique-violation on the cell index into a 409 domain error.
 * Postgres.js reports `23505` on the error itself; Drizzle can wrap driver
 * errors, so the cause chain is checked too. When the driver names the
 * constraint, only the cell index is translated — any other unique violation
 * stays a bug, not a "slot is taken" response.
 */
export function mapCellConstraintError(err: unknown): unknown {
  const error = err as { code?: string; constraint_name?: string; cause?: unknown } | null;
  const cause = error?.cause as { code?: string; constraint_name?: string } | undefined;
  const code = error?.code ?? cause?.code;
  if (code !== '23505') return err;
  const constraint = error?.constraint_name ?? cause?.constraint_name;
  if (constraint && constraint !== CELL_UNIQUE_CONSTRAINT) return err;
  return new PlannerError('That slot already has a meal. Remove it first, or move it.', 409, {
    reason: 'cell_occupied',
  });
}

export interface RecipeInput {
  title: string;
  servings?: number | null;
  prepTimeMinutes?: number | null;
  cookTimeMinutes?: number | null;
  ingredients?: string[];
  instructions?: string[];
  cuisine?: string[];
  dietLabels?: string[];
  nutritionClaimed?: Record<string, unknown> | null;
  sourceUrl?: string | null;
  imageUrl?: string | null;
  sourceType?: 'manual' | 'spoonacular' | 'themealdb' | 'url_extracted';
  sourceId?: string | null;
}

export interface PlanItemInput {
  recipeId: string;
  date: string;
  mealSlot: string;
  servingsPlanned?: number;
  notes?: string | null;
}

export class PlannerError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
    /** Machine-readable tags merged into the error body as `details` (contract §12). */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PlannerError';
  }
}

/**
 * Raised when a conditional update loses the version race. Carries the current
 * server state so the caller can show it to the user (contract §4).
 */
export class VersionConflictError extends Error {
  constructor(
    readonly current: { id: string; version: number; updatedAt?: Date | string },
    readonly yourVersion: number,
  ) {
    super('Entity was modified since you read it.');
    this.name = 'VersionConflictError';
  }
}

export class PlannerService {
  // ── Recipes ──────────────────────────────────────────────────────────────

  async listRecipes(userId: string) {
    const db = getDb();
    return db
      .select()
      .from(recipes)
      .where(and(eq(recipes.userId, userId), isNull(recipes.deletedAt)))
      .orderBy(asc(recipes.title));
  }

  async getRecipe(userId: string, recipeId: string) {
    const db = getDb();
    const [row] = await db
      .select()
      .from(recipes)
      .where(and(eq(recipes.id, recipeId), eq(recipes.userId, userId), isNull(recipes.deletedAt)));
    return row ?? null;
  }

  async createRecipe(userId: string, input: RecipeInput) {
    if (!input.title?.trim()) throw new PlannerError('Recipe title is required');
    const db = getDb();
    const [row] = await db
      .insert(recipes)
      .values({
        userId,
        title: input.title.trim(),
        sourceType: input.sourceType ?? 'manual',
        sourceId: input.sourceId ?? null,
        sourceUrl: input.sourceUrl ?? null,
        imageUrl: input.imageUrl ?? null,
        servings: input.servings ?? null,
        prepTimeMinutes: input.prepTimeMinutes ?? null,
        cookTimeMinutes: input.cookTimeMinutes ?? null,
        ingredients: input.ingredients ?? [],
        instructions: input.instructions ?? [],
        cuisine: input.cuisine ?? [],
        dietLabels: input.dietLabels ?? [],
        nutritionClaimed: input.nutritionClaimed ?? null,
      })
      .returning();
    return row!;
  }

  async updateRecipe(
    userId: string,
    recipeId: string,
    input: Partial<RecipeInput>,
    expectedVersion?: number,
  ) {
    const existing = await this.getRecipe(userId, recipeId);
    if (!existing) throw new PlannerError('Recipe not found', 404);

    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.servings !== undefined) patch.servings = input.servings;
    if (input.prepTimeMinutes !== undefined) patch.prepTimeMinutes = input.prepTimeMinutes;
    if (input.cookTimeMinutes !== undefined) patch.cookTimeMinutes = input.cookTimeMinutes;
    if (input.ingredients !== undefined) patch.ingredients = input.ingredients;
    if (input.instructions !== undefined) patch.instructions = input.instructions;
    if (input.cuisine !== undefined) patch.cuisine = input.cuisine;
    if (input.dietLabels !== undefined) patch.dietLabels = input.dietLabels;
    if (input.nutritionClaimed !== undefined) patch.nutritionClaimed = input.nutritionClaimed;
    if (input.sourceUrl !== undefined) patch.sourceUrl = input.sourceUrl;
    if (input.imageUrl !== undefined) patch.imageUrl = input.imageUrl;
    if (input.sourceType !== undefined) patch.sourceType = input.sourceType;
    if (input.sourceId !== undefined) patch.sourceId = input.sourceId;

    if (Object.keys(patch).length === 0) return existing;

    const db = getDb();
    // Optimistic concurrency: only apply if the row still holds the version the
    // client read. Bump the version on success.
    const conditions = [eq(recipes.id, recipeId), eq(recipes.userId, userId)];
    if (expectedVersion !== undefined) conditions.push(eq(recipes.version, expectedVersion));
    const [row] = await db
      .update(recipes)
      .set({ ...patch, version: sql`${recipes.version} + 1` })
      .where(and(...conditions))
      .returning();

    if (!row) {
      if (expectedVersion !== undefined) {
        const current = await this.getRecipe(userId, recipeId);
        if (current) throw new VersionConflictError(current, expectedVersion);
      }
      throw new PlannerError('Recipe not found', 404);
    }
    return row;
  }

  async deleteRecipe(userId: string, recipeId: string) {
    // Refuse to delete a recipe that is referenced by a live plan item — the
    // user should remove it from the plan first.
    const db = getDb();
    const [used] = await db
      .select({ id: mealPlanItems.id })
      .from(mealPlanItems)
      .innerJoin(mealPlans, eq(mealPlans.id, mealPlanItems.mealPlanId))
      .where(
        and(
          eq(mealPlanItems.recipeId, recipeId),
          eq(mealPlans.userId, userId),
          isNull(mealPlanItems.deletedAt),
          isNull(mealPlans.deletedAt),
        ),
      )
      .limit(1);

    if (used) {
      throw new PlannerError('Recipe is used in a meal plan. Remove it from plans first.', 409, {
        reason: 'entity_in_use',
      });
    }

    const [row] = await db
      .update(recipes)
      .set({ deletedAt: new Date() })
      .where(and(eq(recipes.id, recipeId), eq(recipes.userId, userId), isNull(recipes.deletedAt)))
      .returning({ id: recipes.id });
    if (!row) throw new PlannerError('Recipe not found', 404);
    return row;
  }

  // ── Plans ────────────────────────────────────────────────────────────────

  /**
   * List the user's meal plans.
   *
   * `includeDeleted` widens the default scope (live rows only) to soft-deleted
   * plans as well — the "Recently deleted" view needs them to offer a restore.
   * The flag is additive: without it the query is byte-for-byte the old one, so
   * every existing client keeps seeing exactly the live plans.
   */
  async listPlans(userId: string, options: { includeDeleted?: boolean } = {}) {
    const db = getDb();
    const scope = options.includeDeleted
      ? eq(mealPlans.userId, userId)
      : and(eq(mealPlans.userId, userId), isNull(mealPlans.deletedAt));
    const rows = await db
      .select()
      .from(mealPlans)
      .where(scope)
      .orderBy(sql`${mealPlans.startDate} desc`);

    if (rows.length === 0) return [];

    // "Recently deleted" must tell the truth about what Restore brings back.
    // `deletePlan` soft-deletes the plan's items too, so a live-only count would
    // report "0 planned meals" under every deleted plan while Restore hands the
    // meals back. Count both flavours in one pass and pick per row: deleted plans
    // report everything Restore un-deletes, live plans keep exactly the old
    // number (live items only).
    const counts = await db
      .select({
        mealPlanId: mealPlanItems.mealPlanId,
        liveCount: sql<number>`cast(count(*) filter (where ${mealPlanItems.deletedAt} is null) as int)`,
        totalCount: sql<number>`cast(count(*) as int)`,
      })
      .from(mealPlanItems)
      .where(
        inArray(
          mealPlanItems.mealPlanId,
          rows.map((r) => r.id),
        ),
      )
      .groupBy(mealPlanItems.mealPlanId);

    const byPlan = new Map(counts.map((c) => [c.mealPlanId, c]));
    return rows.map((r) => {
      const counted = byPlan.get(r.id);
      const itemCount = r.deletedAt ? (counted?.totalCount ?? 0) : (counted?.liveCount ?? 0);
      return { ...r, itemCount };
    });
  }

  async getPlan(userId: string, planId: string) {
    return this.getPlanWith(getDb(), userId, planId);
  }

  private async getPlanWith(db: QueryExecutor, userId: string, planId: string) {
    const [plan] = await db
      .select()
      .from(mealPlans)
      .where(
        and(eq(mealPlans.id, planId), eq(mealPlans.userId, userId), isNull(mealPlans.deletedAt)),
      );
    if (!plan) return null;

    const items = await db
      .select()
      .from(mealPlanItems)
      .where(and(eq(mealPlanItems.mealPlanId, planId), isNull(mealPlanItems.deletedAt)))
      .orderBy(asc(mealPlanItems.date), asc(mealPlanItems.mealSlot));

    return { ...plan, items };
  }

  async createPlan(
    userId: string,
    input: { title?: string | null; startDate: string; endDate: string },
  ) {
    if (!input.startDate || !input.endDate) {
      throw new PlannerError('startDate and endDate are required');
    }
    if (input.endDate < input.startDate) {
      throw new PlannerError('endDate must not be before startDate');
    }

    const db = getDb();
    const [row] = await db
      .insert(mealPlans)
      .values({
        userId,
        title: input.title?.trim() || null,
        startDate: input.startDate,
        endDate: input.endDate,
        status: 'active',
      })
      .returning();
    return row!;
  }

  async updatePlan(
    userId: string,
    planId: string,
    patch: { title?: string | null; startDate?: string; endDate?: string; status?: string },
    expectedVersion?: number,
  ) {
    const db = getDb();
    return db.transaction(async (tx) => {
      const plan = await this.getPlanWith(tx, userId, planId);
      if (!plan) throw new PlannerError('Meal plan not found', 404);

      const set: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.title !== undefined) set.title = patch.title?.trim() || null;
      if (patch.startDate !== undefined) set.startDate = patch.startDate;
      if (patch.endDate !== undefined) set.endDate = patch.endDate;
      if (patch.status !== undefined) set.status = patch.status;

      const nextStart = (set.startDate as string) ?? plan.startDate;
      const nextEnd = (set.endDate as string) ?? plan.endDate;
      if (nextEnd < nextStart) throw new PlannerError('endDate must not be before startDate');

      const conditions = [
        eq(mealPlans.id, planId),
        eq(mealPlans.userId, userId),
        isNull(mealPlans.deletedAt),
      ];
      if (expectedVersion !== undefined) conditions.push(eq(mealPlans.version, expectedVersion));

      const [row] = await tx
        .update(mealPlans)
        .set({ ...set, version: sql`${mealPlans.version} + 1` })
        .where(and(...conditions))
        .returning();

      if (!row) {
        if (expectedVersion !== undefined) {
          const current = await this.getPlanWith(tx, userId, planId);
          if (current) throw new VersionConflictError(current, expectedVersion);
        }
        throw new PlannerError('Meal plan not found', 404);
      }

      // Drop items that fall outside the new range — otherwise a shrunk plan
      // keeps invisible meals that still show up in the shopping list. Run in
      // the same transaction as the versioned UPDATE, so a failed write
      // (409, 404 or DB error) never soft-deletes anything.
      if (patch.startDate !== undefined || patch.endDate !== undefined) {
        await tx
          .update(mealPlanItems)
          .set({ deletedAt: new Date() })
          .where(
            and(
              eq(mealPlanItems.mealPlanId, planId),
              isNull(mealPlanItems.deletedAt),
              sql`(${mealPlanItems.date} < ${nextStart} OR ${mealPlanItems.date} > ${nextEnd})`,
            ),
          );
      }
      return row;
    });
  }

  async deletePlan(userId: string, planId: string) {
    // Soft delete: mark the plan (and its items) deleted; recovery is possible.
    const db = getDb();
    const now = new Date();
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(mealPlans)
        .set({ deletedAt: now, updatedAt: now, version: sql`${mealPlans.version} + 1` })
        .where(
          and(eq(mealPlans.id, planId), eq(mealPlans.userId, userId), isNull(mealPlans.deletedAt)),
        )
        .returning({ id: mealPlans.id });
      if (!row) throw new PlannerError('Meal plan not found', 404);
      await tx
        .update(mealPlanItems)
        .set({ deletedAt: now })
        .where(and(eq(mealPlanItems.mealPlanId, planId), isNull(mealPlanItems.deletedAt)));
      await tx
        .update(shoppingListItems)
        .set({ deletedAt: now })
        .where(and(eq(shoppingListItems.mealPlanId, planId), isNull(shoppingListItems.deletedAt)));
      return row;
    });
  }

  async restorePlan(userId: string, planId: string) {
    // Restore a soft-deleted plan within the recovery window.
    const db = getDb();
    return db.transaction(async (tx) => {
      const [plan] = await tx
        .select()
        .from(mealPlans)
        .where(and(eq(mealPlans.id, planId), eq(mealPlans.userId, userId)))
        .limit(1);
      if (!plan) throw new PlannerError('Meal plan not found', 404);
      if (!plan.deletedAt) {
        throw new PlannerError('Meal plan is not deleted', 409, { reason: 'not_deleted' });
      }
      if (Date.now() - new Date(plan.deletedAt).getTime() > RECOVERY_WINDOW_MS) {
        throw new PlannerError('Meal plan can no longer be restored', 410, {
          reason: 'recovery_window_expired',
        });
      }

      const now = new Date();
      const [row] = await tx
        .update(mealPlans)
        .set({ deletedAt: null, updatedAt: now, version: sql`${mealPlans.version} + 1` })
        .where(
          and(
            eq(mealPlans.id, planId),
            eq(mealPlans.userId, userId),
            isNotNull(mealPlans.deletedAt),
            eq(mealPlans.deletedAt, plan.deletedAt),
          ),
        )
        .returning({ id: mealPlans.id });
      if (!row) throw new PlannerError('Meal plan not found', 404);

      // Only rows deleted together with the plan come back; rows the user had
      // deleted individually before that stay deleted. Items pointing at a
      // recipe deleted while the plan was in the trash stay deleted too — a
      // restored plan must not expose a deleted recipe.
      await tx
        .update(mealPlanItems)
        .set({ deletedAt: null })
        .where(
          and(
            eq(mealPlanItems.mealPlanId, planId),
            eq(mealPlanItems.deletedAt, plan.deletedAt),
            inArray(
              mealPlanItems.recipeId,
              tx.select({ id: recipes.id }).from(recipes).where(isNull(recipes.deletedAt)),
            ),
          ),
        );
      await tx
        .update(shoppingListItems)
        .set({ deletedAt: null })
        .where(
          and(
            eq(shoppingListItems.mealPlanId, planId),
            eq(shoppingListItems.deletedAt, plan.deletedAt),
          ),
        );
      return row;
    });
  }

  // ── Plan items ───────────────────────────────────────────────────────────

  private async assertPlanOwnership(userId: string, planId: string) {
    return this.assertPlanOwnershipWith(getDb(), userId, planId);
  }

  private async assertPlanOwnershipWith(db: QueryExecutor, userId: string, planId: string) {
    const plan = await this.getPlanWith(db, userId, planId);
    if (!plan) throw new PlannerError('Meal plan not found', 404);
    return plan;
  }

  private async assertRecipeOwnership(userId: string, recipeId: string) {
    const recipe = await this.getRecipe(userId, recipeId);
    if (!recipe) throw new PlannerError('Recipe not found', 404);
    return recipe;
  }

  async addItem(userId: string, planId: string, input: PlanItemInput) {
    const plan = await this.assertPlanOwnership(userId, planId);
    await this.assertRecipeOwnership(userId, input.recipeId);

    if (input.date < plan.startDate || input.date > plan.endDate) {
      throw new PlannerError('Date is outside the plan range');
    }

    await this.assertCellFree(planId, input.date, input.mealSlot);

    const db = getDb();
    try {
      const [row] = await db
        .insert(mealPlanItems)
        .values({
          mealPlanId: planId,
          recipeId: input.recipeId,
          date: input.date,
          mealSlot: input.mealSlot,
          servingsPlanned: input.servingsPlanned ?? 1,
          notes: input.notes ?? null,
        })
        .returning();
      return row!;
    } catch (err) {
      throw this.mapCellConflict(err);
    }
  }

  /**
   * A plan cell holds at most one meal: (plan, date, slot) is unique. Called
   * both as a friendly pre-check and as a safety net when two requests race
   * past the check (the DB constraint is the real guard).
   */
  private async assertCellFree(
    planId: string,
    date: string,
    mealSlot: string,
    exceptItemId?: string,
  ) {
    const db = getDb();
    const [existing] = await db
      .select({ id: mealPlanItems.id })
      .from(mealPlanItems)
      .where(
        and(
          eq(mealPlanItems.mealPlanId, planId),
          eq(mealPlanItems.date, date),
          eq(mealPlanItems.mealSlot, mealSlot),
          isNull(mealPlanItems.deletedAt),
        ),
      )
      .limit(1);
    if (existing && existing.id !== exceptItemId) {
      throw new PlannerError('That slot already has a meal. Remove it first, or move it.', 409, {
        reason: 'cell_occupied',
      });
    }
  }

  /** See {@link mapCellConstraintError}. */
  private mapCellConflict(err: unknown): unknown {
    return mapCellConstraintError(err);
  }

  async updateItem(
    userId: string,
    planId: string,
    itemId: string,
    patch: { date?: string; mealSlot?: string; servingsPlanned?: number; notes?: string | null },
  ) {
    const plan = await this.assertPlanOwnership(userId, planId);

    if (patch.date !== undefined && (patch.date < plan.startDate || patch.date > plan.endDate)) {
      throw new PlannerError('Date is outside the plan range');
    }

    const set: Record<string, unknown> = {};
    if (patch.date !== undefined) set.date = patch.date;
    if (patch.mealSlot !== undefined) set.mealSlot = patch.mealSlot;
    if (patch.servingsPlanned !== undefined) set.servingsPlanned = patch.servingsPlanned;
    if (patch.notes !== undefined) set.notes = patch.notes;
    if (Object.keys(set).length === 0) throw new PlannerError('Nothing to update');

    // If the cell is changing, make sure the destination is free.
    if (set.date !== undefined || set.mealSlot !== undefined) {
      const current = await this.getItemCell(planId, itemId);
      await this.assertCellFree(
        planId,
        (set.date as string) ?? current.date,
        (set.mealSlot as string) ?? current.mealSlot,
        itemId,
      );
    }

    const db = getDb();
    try {
      const [row] = await db
        .update(mealPlanItems)
        .set(set)
        .where(
          and(
            eq(mealPlanItems.id, itemId),
            eq(mealPlanItems.mealPlanId, planId),
            isNull(mealPlanItems.deletedAt),
          ),
        )
        .returning();
      if (!row) throw new PlannerError('Plan item not found', 404);
      return row;
    } catch (err) {
      throw this.mapCellConflict(err);
    }
  }

  private async getItemCell(
    planId: string,
    itemId: string,
  ): Promise<{ date: string; mealSlot: string }> {
    const db = getDb();
    const [row] = await db
      .select({ date: mealPlanItems.date, mealSlot: mealPlanItems.mealSlot })
      .from(mealPlanItems)
      .where(
        and(
          eq(mealPlanItems.id, itemId),
          eq(mealPlanItems.mealPlanId, planId),
          isNull(mealPlanItems.deletedAt),
        ),
      );
    if (!row) throw new PlannerError('Plan item not found', 404);
    return row;
  }

  async deleteItem(userId: string, planId: string, itemId: string) {
    await this.assertPlanOwnership(userId, planId);
    const db = getDb();
    const [row] = await db
      .update(mealPlanItems)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(mealPlanItems.id, itemId),
          eq(mealPlanItems.mealPlanId, planId),
          isNull(mealPlanItems.deletedAt),
        ),
      )
      .returning({ id: mealPlanItems.id });
    if (!row) throw new PlannerError('Plan item not found', 404);
    return row;
  }

  // ── Shopping list ────────────────────────────────────────────────────────

  async getShoppingList(userId: string, planId: string) {
    return this.getShoppingListWith(getDb(), userId, planId);
  }

  private async getShoppingListWith(db: QueryExecutor, userId: string, planId: string) {
    const plan = await this.assertPlanOwnershipWith(db, userId, planId);
    const rows = await db
      .select()
      .from(shoppingListItems)
      .where(and(eq(shoppingListItems.mealPlanId, planId), isNull(shoppingListItems.deletedAt)))
      .orderBy(asc(shoppingListItems.sortOrder), asc(shoppingListItems.name));
    return { planId: plan.id, items: rows };
  }

  /**
   * Rebuild the shopping list from the plan's current items.
   *
   * Regeneration is idempotent-ish: the `checked` flag survives for lines whose
   * (normalized name, unit) key still exists, so a user who ticked off "milk"
   * does not lose that when they add one more dinner.
   */
  async regenerateShoppingList(userId: string, planId: string) {
    const db = getDb();
    return db.transaction(async (tx) => {
      // Serialize regenerations per plan: the row lock makes a concurrent call
      // wait for this one to commit before it reads or rewrites the list.
      const [plan] = await tx
        .select({ id: mealPlans.id })
        .from(mealPlans)
        .where(
          and(eq(mealPlans.id, planId), eq(mealPlans.userId, userId), isNull(mealPlans.deletedAt)),
        )
        .for('update');
      if (!plan) throw new PlannerError('Meal plan not found', 404);

      const rows = await tx
        .select({
          servingsPlanned: mealPlanItems.servingsPlanned,
          title: recipes.title,
          servings: recipes.servings,
          ingredients: recipes.ingredients,
        })
        .from(mealPlanItems)
        .innerJoin(recipes, eq(recipes.id, mealPlanItems.recipeId))
        .where(
          and(
            eq(mealPlanItems.mealPlanId, planId),
            isNull(mealPlanItems.deletedAt),
            isNull(recipes.deletedAt),
          ),
        );

      const lines = buildShoppingList(
        rows.map((r) => ({
          title: r.title,
          servings: r.servings ?? null,
          ingredients: (r.ingredients as string[] | null) ?? [],
          servingsPlanned: r.servingsPlanned ?? 1,
        })),
      );

      // Preserve checked state across regeneration.
      const existing = await tx
        .select()
        .from(shoppingListItems)
        .where(and(eq(shoppingListItems.mealPlanId, planId), isNull(shoppingListItems.deletedAt)));
      const checkedKeys = new Set(
        existing.filter((e) => e.checked).map((e) => shoppingLineKey(e.name, e.unit)),
      );

      // Soft-delete current lines, then insert the fresh set.
      await tx
        .update(shoppingListItems)
        .set({ deletedAt: new Date() })
        .where(and(eq(shoppingListItems.mealPlanId, planId), isNull(shoppingListItems.deletedAt)));

      if (lines.length > 0) {
        await tx.insert(shoppingListItems).values(
          lines.map((line, index) => ({
            mealPlanId: planId,
            name: line.name,
            quantity: line.quantity === null ? null : String(line.quantity),
            unit: line.unit,
            category: line.category,
            checked: checkedKeys.has(shoppingLineKey(line.name, line.unit)),
            sortOrder: index,
          })),
        );
      }

      return this.getShoppingListWith(tx, userId, planId);
    });
  }

  async setShoppingItemChecked(userId: string, planId: string, itemId: string, checked: boolean) {
    await this.assertPlanOwnership(userId, planId);
    const db = getDb();
    const [row] = await db
      .update(shoppingListItems)
      .set({ checked })
      .where(
        and(
          eq(shoppingListItems.id, itemId),
          eq(shoppingListItems.mealPlanId, planId),
          isNull(shoppingListItems.deletedAt),
        ),
      )
      .returning();
    if (!row) throw new PlannerError('Shopping list item not found', 404);
    return row;
  }

  async addShoppingItem(
    userId: string,
    planId: string,
    input: { name: string; quantity?: number | null; unit?: string | null; category?: string },
  ) {
    if (!input.name?.trim()) throw new PlannerError('Item name is required');

    const db = getDb();
    return db.transaction(async (tx) => {
      // Lock the plan row so two concurrent adds cannot read the same max
      // sort_order and end up sharing it.
      const [plan] = await tx
        .select({ id: mealPlans.id })
        .from(mealPlans)
        .where(
          and(eq(mealPlans.id, planId), eq(mealPlans.userId, userId), isNull(mealPlans.deletedAt)),
        )
        .for('update');
      if (!plan) throw new PlannerError('Meal plan not found', 404);

      const [orderRow] = await tx
        .select({ maxOrder: sql<number>`coalesce(max(${shoppingListItems.sortOrder}), 0)::int` })
        .from(shoppingListItems)
        .where(and(eq(shoppingListItems.mealPlanId, planId), isNull(shoppingListItems.deletedAt)));
      const maxOrder = orderRow?.maxOrder ?? 0;

      const [row] = await tx
        .insert(shoppingListItems)
        .values({
          mealPlanId: planId,
          name: input.name.trim(),
          quantity:
            input.quantity === null || input.quantity === undefined ? null : String(input.quantity),
          unit: input.unit ?? null,
          category: input.category ?? 'other',
          checked: false,
          sortOrder: maxOrder + 1,
        })
        .returning();
      return row!;
    });
  }

  async deleteShoppingItem(userId: string, planId: string, itemId: string) {
    await this.assertPlanOwnership(userId, planId);
    const db = getDb();
    const [row] = await db
      .update(shoppingListItems)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(shoppingListItems.id, itemId),
          eq(shoppingListItems.mealPlanId, planId),
          isNull(shoppingListItems.deletedAt),
        ),
      )
      .returning({ id: shoppingListItems.id });
    if (!row) throw new PlannerError('Shopping list item not found', 404);
    return row;
  }
}
