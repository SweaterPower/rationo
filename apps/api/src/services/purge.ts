import { getDb, mealPlans, mealPlanItems, recipes, shoppingListItems } from '@rationo/database';
import { and, lt, sql } from 'drizzle-orm';
import { logger } from '../middleware/logger.js';

/** Recovery window promised by the UI/MCP/docs: soft-deleted rows live 30 days. */
export const PURGE_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PurgeResult {
  shoppingListItems: number;
  mealPlanItems: number;
  mealPlans: number;
  recipes: number;
}

/**
 * Hard-delete soft-deleted rows past the 30-day recovery window (R-9.3).
 *
 * Safe to run repeatedly: it only removes rows whose deleted_at is older than
 * the cutoff, so a concurrent restore inside the window wins. Soft-deleted
 * recipes are removed only when no live meal-plan item still references them,
 * because meal_plan_items.recipe_id is ON DELETE CASCADE and a hard delete
 * would otherwise silence meals in a live plan.
 */
export async function purgeSoftDeleted(
  now: Date = new Date(),
  windowDays: number = PURGE_WINDOW_DAYS,
): Promise<PurgeResult> {
  const cutoff = new Date(now.getTime() - windowDays * DAY_MS);
  const db = getDb();

  return db.transaction(async (tx) => {
    const shopping = await tx
      .delete(shoppingListItems)
      .where(lt(shoppingListItems.deletedAt, cutoff))
      .returning({ id: shoppingListItems.id });
    const items = await tx
      .delete(mealPlanItems)
      .where(lt(mealPlanItems.deletedAt, cutoff))
      .returning({ id: mealPlanItems.id });
    const plans = await tx
      .delete(mealPlans)
      .where(lt(mealPlans.deletedAt, cutoff))
      .returning({ id: mealPlans.id });
    const recipeRows = await tx
      .delete(recipes)
      .where(
        and(
          lt(recipes.deletedAt, cutoff),
          sql`not exists (select 1 from ${mealPlanItems} where ${mealPlanItems.recipeId} = ${recipes.id} and ${mealPlanItems.deletedAt} is null)`,
        ),
      )
      .returning({ id: recipes.id });

    return {
      shoppingListItems: shopping.length,
      mealPlanItems: items.length,
      mealPlans: plans.length,
      recipes: recipeRows.length,
    };
  });
}

/**
 * Runs the purge at startup and then on an interval (default 6h, override with
 * PURGE_INTERVAL_MS). Returns a stop function for graceful shutdown.
 */
export function startPurgeScheduler(options: { intervalMs?: number } = {}): () => void {
  const intervalMs =
    options.intervalMs ?? Number(process.env.PURGE_INTERVAL_MS ?? 6 * 60 * 60 * 1000);
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return () => {};

  const run = async () => {
    try {
      const result = await purgeSoftDeleted();
      logger.info(result, 'Soft-delete purge completed');
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'Soft-delete purge failed',
      );
    }
  };

  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
