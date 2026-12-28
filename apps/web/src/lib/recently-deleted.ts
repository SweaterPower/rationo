/**
 * "Recently deleted" policy, kept out of the page component so it can be tested
 * without a DOM.
 *
 * Contract §7 promises a plan stays restorable for 30 days and that the web UI
 * exposes a view for exactly that window. The API lists every soft-deleted row; the server purges rows past the
 * window every few hours (apps/api/src/services/purge.ts), and the window is
 * also applied here so the view shows exactly what the contract promises.
 */

import type { PlannerPlan } from './planner-api';

export const RECOVERY_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days left in the recovery window; 0 once it has passed. */
export function daysLeftToRestore(
  deletedAt: string | null | undefined,
  now: number = Date.now(),
): number | null {
  if (!deletedAt) return null;
  const deleted = new Date(deletedAt).getTime();
  if (Number.isNaN(deleted)) return null;
  const elapsed = now - deleted;
  return Math.max(0, RECOVERY_WINDOW_DAYS - Math.floor(elapsed / DAY_MS));
}

/**
 * Soft-deleted plans inside the recovery window, newest deletion first.
 * Rows with no (or unreadable) `deletedAt` are dropped: they are not deleted
 * plans and have nothing to restore.
 */
export function recentlyDeleted(plans: PlannerPlan[], now: number = Date.now()): PlannerPlan[] {
  return plans
    .filter((plan) => {
      const left = daysLeftToRestore(plan.deletedAt, now);
      return left !== null && left > 0;
    })
    .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
}
