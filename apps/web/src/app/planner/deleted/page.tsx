'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { plannerApi, type PlannerPlan } from '@/lib/planner-api';
import { recentlyDeleted, daysLeftToRestore, RECOVERY_WINDOW_DAYS } from '@/lib/recently-deleted';

function formatDeleted(deletedAt: string | null | undefined): string {
  if (!deletedAt) return 'deleted';
  const d = new Date(deletedAt);
  if (Number.isNaN(d.getTime())) return 'deleted';
  return d.toISOString().slice(0, 10);
}

export default function DeletedPlansPage() {
  const [plans, setPlans] = useState<PlannerPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await plannerApi.listDeletedPlans();
    if (res.success && res.data) setPlans(recentlyDeleted(res.data));
    else setError(res.error ?? 'Failed to load deleted plans');
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRestore(id: string) {
    setRestoring(id);
    setError(null);
    const res = await plannerApi.restorePlan(id);
    setRestoring(null);
    if (!res.success) {
      setError(res.error ?? 'Failed to restore plan');
      return;
    }
    // The API answers `{ id }` only — re-read so the list tells the truth.
    await load();
  }

  return (
    <div className="max-w-5xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-1">Recently deleted</h1>
      <p className="text-sm text-[var(--muted-foreground)] mb-6">
        Deleted meal plans are kept for {RECOVERY_WINDOW_DAYS} days. Restore one to bring it back to
        your plans with all its meals.
      </p>

      {error && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-red-50 text-sm text-[var(--error)]">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-[var(--muted-foreground)]">Loading…</p>
      ) : plans.length === 0 ? (
        <div className="text-center text-[var(--muted-foreground)] py-16">
          <p className="text-lg">Nothing deleted</p>
          <p className="text-sm mt-1">
            Plans you delete show up here for {RECOVERY_WINDOW_DAYS} days
          </p>
          <Link href="/planner" className="inline-block mt-4 text-sm underline">
            Back to plans
          </Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {plans.map((plan) => {
            const left = daysLeftToRestore(plan.deletedAt);
            return (
              <li
                key={plan.id}
                className="border border-[var(--border)] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <h2 className="font-semibold">{plan.title ?? 'Meal Plan'}</h2>
                  <p className="text-sm text-[var(--muted-foreground)] mt-1">
                    {plan.startDate} → {plan.endDate}
                    {typeof plan.itemCount === 'number' && <> · {plan.itemCount} planned meals</>}
                  </p>
                  <p className="text-xs text-[var(--muted-foreground)] mt-1">
                    Deleted {formatDeleted(plan.deletedAt)}
                    {left !== null && <> · restorable for {left} more days</>}
                  </p>
                </div>
                <button
                  onClick={() => handleRestore(plan.id)}
                  disabled={restoring === plan.id}
                  className="px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)] disabled:opacity-50"
                >
                  {restoring === plan.id ? 'Restoring…' : 'Restore'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
