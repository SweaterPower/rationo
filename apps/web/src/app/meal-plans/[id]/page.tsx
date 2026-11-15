'use client';

import { use, useState, useEffect } from 'react';
import { api } from '@/lib/api';

interface MealPlanItem {
  id: string;
  date: string;
  mealSlot: string;
  servingsPlanned: number;
  notes: string | null;
  recipe: {
    id: string;
    title: string;
    sourceType: string;
    servings: number;
    nutritionClaimed: {
      calories: number;
      protein: string;
      fat: string;
      carbs: string;
    } | null;
    nutritionValidated: {
      calories: number;
      protein: number;
      fat: number;
      carbs: number;
    } | null;
  } | null;
}

interface MealPlanDetail {
  id: string;
  title: string | null;
  startDate: string;
  endDate: string;
  status: string;
  items: MealPlanItem[];
  totalNutrition?: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
  };
  dailyNutritionTotals?: Record<
    string,
    {
      calories: number;
      protein: number;
      fat: number;
      carbs: number;
    }
  >;
}

const SLOT_LABELS: Record<string, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack_1: 'Snack 1',
  snack_2: 'Snack 2',
};

export default function MealPlanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [plan, setPlan] = useState<MealPlanDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const res = await api.getMealPlan(id);
      if (!cancelled) {
        if (res.success && res.data) {
          setPlan(res.data as any);
        }
        setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading)
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-[var(--muted-foreground)]">Loading...</p>
      </div>
    );
  if (!plan)
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-[var(--muted-foreground)]">Plan not found</p>
      </div>
    );

  // Group items by date
  const byDate = (plan.items ?? []).reduce<Record<string, MealPlanItem[]>>((acc, item) => {
    if (!acc[item.date]) acc[item.date] = [];
    acc[item.date]!.push(item);
    return acc;
  }, {});

  const dates = Object.keys(byDate).sort();

  // Compute aggregate nutrition per day from recipe data
  const getDailyNutrition = (date: string) => {
    const items = byDate[date] ?? [];
    return items.reduce(
      (acc, item) => {
        const rc = item.recipe?.nutritionClaimed;
        const rv = item.recipe?.nutritionValidated;
        if (rv) {
          acc.calories += rv.calories * item.servingsPlanned;
          acc.protein += rv.protein * item.servingsPlanned;
          acc.fat += rv.fat * item.servingsPlanned;
          acc.carbs += rv.carbs * item.servingsPlanned;
        } else if (rc) {
          acc.calories += (rc.calories ?? 0) * item.servingsPlanned;
          acc.protein += parseFloat(rc.protein ?? '0') * item.servingsPlanned;
          acc.fat += parseFloat(rc.fat ?? '0') * item.servingsPlanned;
          acc.carbs += parseFloat(rc.carbs ?? '0') * item.servingsPlanned;
        }
        return acc;
      },
      { calories: 0, protein: 0, fat: 0, carbs: 0 },
    );
  };

  // Aggregate total nutrition
  const totalNutrition = Object.keys(byDate).reduce(
    (acc, date) => {
      const day = getDailyNutrition(date);
      acc.calories += day.calories;
      acc.protein += day.protein;
      acc.fat += day.fat;
      acc.carbs += day.carbs;
      return acc;
    },
    { calories: 0, protein: 0, fat: 0, carbs: 0 },
  );

  return (
    <div className="max-w-4xl mx-auto p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold">{plan.title ?? 'Meal Plan'}</h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          {plan.startDate} → {plan.endDate} · {dates.length} days · {plan.items?.length ?? 0} meals
        </p>
        <span className="text-xs mt-2 inline-block px-2 py-0.5 rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]">
          {plan.status}
        </span>
      </div>

      {dates.map((date) => {
        const dayNut = getDailyNutrition(date);
        return (
          <div key={date} className="mb-6">
            <div className="flex justify-between items-center mb-3">
              <h2 className="text-lg font-semibold">
                {new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                })}
              </h2>
              <span className="text-xs text-[var(--muted-foreground)]">
                {Math.round(dayNut.calories)} kcal · P:{Math.round(dayNut.protein)}g · F:
                {Math.round(dayNut.fat)}g · C:{Math.round(dayNut.carbs)}g
              </span>
            </div>
            <div className="space-y-2">
              {(byDate[date] ?? []).map((item) => {
                const recipe = item.recipe;
                const nutri = recipe?.nutritionValidated ?? recipe?.nutritionClaimed;
                return (
                  <div
                    key={item.id}
                    className="border border-[var(--border)] rounded-lg p-4 bg-white"
                  >
                    <div className="flex justify-between items-start">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-xs font-medium text-[var(--muted-foreground)] bg-[var(--muted)] px-2 py-0.5 rounded">
                            {SLOT_LABELS[item.mealSlot] ?? item.mealSlot}
                          </span>
                          <span className="text-xs text-[var(--muted-foreground)]">
                            {item.servingsPlanned} serving{item.servingsPlanned !== 1 ? 's' : ''}
                          </span>
                        </div>
                        <h3 className="font-medium text-sm">{recipe?.title ?? 'Unknown Recipe'}</h3>
                        <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                          Source: {recipe?.sourceType ?? 'N/A'}
                        </p>
                      </div>
                      {nutri && (
                        <div className="text-right text-xs text-[var(--muted-foreground)] ml-4">
                          <p>{Math.round(Number(nutri.calories) * item.servingsPlanned)} kcal</p>
                          <p>P: {Math.round(Number(nutri.protein) * item.servingsPlanned)}g</p>
                          <p>F: {Math.round(Number(nutri.fat) * item.servingsPlanned)}g</p>
                          <p>C: {Math.round(Number(nutri.carbs) * item.servingsPlanned)}g</p>
                        </div>
                      )}
                    </div>
                    {item.notes && (
                      <p className="text-xs text-[var(--muted-foreground)] mt-2 italic">
                        {item.notes}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* Aggregate nutrition totals */}
      <div className="border-t border-[var(--border)] pt-6 mt-6">
        <h3 className="text-lg font-semibold mb-3">Total Plan Nutrition</h3>
        <div className="grid grid-cols-4 gap-4 text-center">
          <div className="p-4 bg-[var(--muted)] rounded-lg">
            <p className="text-xs text-[var(--muted-foreground)]">Calories</p>
            <p className="text-xl font-bold">{Math.round(totalNutrition.calories)}</p>
          </div>
          <div className="p-4 bg-[var(--muted)] rounded-lg">
            <p className="text-xs text-[var(--muted-foreground)]">Protein</p>
            <p className="text-xl font-bold">{Math.round(totalNutrition.protein)}g</p>
          </div>
          <div className="p-4 bg-[var(--muted)] rounded-lg">
            <p className="text-xs text-[var(--muted-foreground)]">Fat</p>
            <p className="text-xl font-bold">{Math.round(totalNutrition.fat)}g</p>
          </div>
          <div className="p-4 bg-[var(--muted)] rounded-lg">
            <p className="text-xs text-[var(--muted-foreground)]">Carbs</p>
            <p className="text-xl font-bold">{Math.round(totalNutrition.carbs)}g</p>
          </div>
        </div>
        <p className="text-xs text-[var(--muted-foreground)] text-center mt-2">
          Per day avg: {dates.length ? Math.round(totalNutrition.calories / dates.length) : 0} kcal
          · P: {dates.length ? Math.round(totalNutrition.protein / dates.length) : 0}g · F:{' '}
          {dates.length ? Math.round(totalNutrition.fat / dates.length) : 0}g · C:{' '}
          {dates.length ? Math.round(totalNutrition.carbs / dates.length) : 0}g
        </p>
      </div>
    </div>
  );
}
