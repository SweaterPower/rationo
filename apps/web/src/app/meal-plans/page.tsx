'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';

export default function MealPlansPage() {
  const [plans, setPlans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const res = await api.listMealPlans();
      if (res.success && res.data) setPlans(res.data as any[]);
      setLoading(false);
    }
    load();
  }, []);

  return (
    <div className="max-w-4xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-6">Meal Plans</h1>
      {loading ? (
        <p className="text-[var(--muted-foreground)]">Loading...</p>
      ) : plans.length === 0 ? (
        <div className="text-center text-[var(--muted-foreground)] mt-20">
          <p className="text-lg">No meal plans yet</p>
          <p className="text-sm mt-1">Create a new meal plan from the chat workspace</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {plans.map((plan) => (
            <Link
              key={plan.id}
              href={`/meal-plans/${plan.id}`}
              className="block border border-[var(--border)] rounded-lg p-4 hover:shadow-md transition-shadow"
            >
              <h2 className="font-semibold">{plan.title ?? 'Meal Plan'}</h2>
              <p className="text-sm text-[var(--muted-foreground)] mt-1">
                {plan.startDate} → {plan.endDate}
              </p>
              <span className="text-xs mt-2 inline-block px-2 py-0.5 rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]">
                {plan.status}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
