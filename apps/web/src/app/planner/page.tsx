'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { plannerApi, type PlannerPlan } from '@/lib/planner-api';
import { ErrorState } from '@/components/feedback/ErrorState';
import { EmptyState } from '@/components/feedback/EmptyState';
import { PlansSkeleton } from '@/components/feedback/Skeleton';

function todayISO(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export default function PlannerPage() {
  const router = useRouter();
  const [plans, setPlans] = useState<PlannerPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({
    title: '',
    startDate: todayISO(),
    endDate: todayISO(6),
  });

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const res = await plannerApi.listPlans();
    if (res.success && res.data) setPlans(res.data);
    else setLoadError(res.error ?? 'Failed to load plans');
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    const res = await plannerApi.createPlan({
      title: form.title.trim() || null,
      startDate: form.startDate,
      endDate: form.endDate,
    });
    setCreating(false);
    if (res.success && res.data) {
      router.push(`/planner/plans/${res.data.id}`);
    } else {
      setError(res.error ?? 'Failed to create plan');
    }
  }

  async function handleDelete(id: string) {
    if (
      !confirm('Delete this meal plan? You can restore it from "Recently deleted" within 30 days.')
    )
      return;
    const res = await plannerApi.deletePlan(id);
    if (res.success) setPlans((prev) => prev.filter((p) => p.id !== id));
    else setError(res.error ?? 'Failed to delete plan');
  }

  return (
    <div className="max-w-5xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-1">Meal Plans</h1>
      <p className="text-sm text-[var(--muted-foreground)] mb-6">
        Build a plan by hand — no AI required.
      </p>

      {error && (
        <ErrorState
          variant="inline"
          title="That didn't work"
          error={error}
          onDismiss={() => setError(null)}
        />
      )}

      {/* New plan form */}
      <form
        onSubmit={handleCreate}
        className="border border-[var(--border)] rounded-xl p-5 mb-8 bg-[var(--card)]"
      >
        <h2 className="font-semibold mb-3">New plan</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">
            <span className="block text-[var(--muted-foreground)] mb-1">Title (optional)</span>
            <input
              ref={titleInputRef}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Week of…"
              className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
            />
          </label>
          <label className="text-sm">
            <span className="block text-[var(--muted-foreground)] mb-1">Start</span>
            <input
              type="date"
              required
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
            />
          </label>
          <label className="text-sm">
            <span className="block text-[var(--muted-foreground)] mb-1">End</span>
            <input
              type="date"
              required
              value={form.endDate}
              onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={creating}
          className="mt-4 px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)] disabled:opacity-50"
        >
          {creating ? 'Creating…' : 'Create plan'}
        </button>
      </form>

      {/* Plan list */}
      {loading ? (
        <PlansSkeleton />
      ) : loadError ? (
        <ErrorState
          title="We couldn't load your meal plans"
          error={loadError}
          onRetry={load}
          hint="Nothing was changed — this is only the list on screen."
        />
      ) : plans.length === 0 ? (
        <EmptyState
          icon="📋"
          title="No meal plans yet"
          description="A plan is a week (or any date range) of meals. Name it, pick the dates, and start dropping recipes into slots."
          action={{
            label: 'Create your first plan',
            onClick: () => titleInputRef.current?.focus(),
          }}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {plans.map((plan) => (
            <div
              key={plan.id}
              className="border border-[var(--border)] rounded-lg p-4 hover:shadow-md transition-shadow group"
            >
              <Link href={`/planner/plans/${plan.id}`} className="block">
                <div className="flex justify-between items-start">
                  <h2 className="font-semibold">{plan.title ?? 'Meal Plan'}</h2>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]">
                    {plan.status}
                  </span>
                </div>
                <p className="text-sm text-[var(--muted-foreground)] mt-1">
                  {plan.startDate} → {plan.endDate}
                </p>
                <p className="text-xs text-[var(--muted-foreground)] mt-1">
                  {plan.itemCount ?? 0} planned meals
                </p>
              </Link>
              <button
                onClick={() => handleDelete(plan.id)}
                aria-label={`Delete ${plan.title ?? 'meal plan'} (moves it to Recently deleted)`}
                className="mt-3 text-xs text-[var(--error-text)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
