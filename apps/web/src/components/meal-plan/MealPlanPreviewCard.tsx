'use client';

import type { TentativeMealPlan, ParsedRecipe, MealSlot } from '@rationo/shared';

interface MealPlanPreviewCardProps {
  plan: TentativeMealPlan;
  recipes: Record<string, ParsedRecipe>;
  onApply: () => void;
  onModify: () => void;
  loading?: boolean;
}

const SLOT_LABELS: Record<string, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack_1: 'Snack 1',
  snack_2: 'Snack 2',
};

export function MealPlanPreviewCard({
  plan,
  recipes,
  onApply,
  onModify,
  loading,
}: MealPlanPreviewCardProps) {
  const totalDays = plan.days?.length ?? 0;
  const totalMeals = plan.days?.reduce((sum, d) => sum + d.meals.length, 0) ?? 0;

  // Aggregate nutrition across all days
  const totals = plan.days?.reduce(
    (acc, day) => {
      day.meals.forEach((meal) => {
        const recipe = recipes[meal.recipe_id];
        if (recipe) {
          acc.calories += recipe.calories * meal.servings;
          acc.protein += parseFloat(recipe.protein ?? '0') * meal.servings;
          acc.fat += parseFloat(recipe.fat ?? '0') * meal.servings;
          acc.carbs += parseFloat(recipe.carbs ?? '0') * meal.servings;
        }
      });
      return acc;
    },
    { calories: 0, protein: 0, fat: 0, carbs: 0 },
  );

  return (
    <div className="border border-[var(--card-border)] rounded-lg bg-white shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[var(--border)] bg-[var(--muted)]">
        <h3 className="font-semibold text-sm">Proposed Meal Plan</h3>
        <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
          {plan.start_date} → {plan.end_date} · {totalDays} day{totalDays !== 1 ? 's' : ''} ·{' '}
          {totalMeals} meal{totalMeals !== 1 ? 's' : ''}
        </p>
      </div>

      {/* Compact day grid */}
      <div className="divide-y divide-[var(--border)] max-h-[300px] overflow-y-auto">
        {plan.days?.map((day) => (
          <div key={day.date} className="px-4 py-2">
            <p className="text-xs font-medium text-[var(--muted-foreground)] mb-1">
              {new Date(day.date + 'T00:00:00').toLocaleDateString('en-US', {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
              })}
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(['breakfast', 'lunch', 'dinner'] as MealSlot[]).map((slot) => {
                const meal = day.meals.find((m) => m.slot === slot);
                const recipe = meal ? recipes[meal.recipe_id] : undefined;
                return (
                  <div key={slot} className="text-xs p-1.5 rounded bg-[var(--muted)]">
                    <span className="text-[10px] text-[var(--muted-foreground)] block">
                      {SLOT_LABELS[slot] ?? slot}
                    </span>
                    {recipe ? (
                      <>
                        <span className="font-medium truncate block">{recipe.title}</span>
                        <span className="text-[10px] text-[var(--muted-foreground)]">
                          {recipe.calories * (meal?.servings ?? 1)} kcal
                        </span>
                      </>
                    ) : (
                      <span className="text-[var(--muted-foreground)]">—</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Nutrition summary */}
      <div className="px-4 py-2 border-t border-[var(--border)] bg-[var(--muted)]">
        <div className="grid grid-cols-4 gap-2 text-center">
          <div>
            <p className="text-[10px] text-[var(--muted-foreground)]">Calories</p>
            <p className="text-sm font-semibold">{Math.round(totals.calories)}</p>
          </div>
          <div>
            <p className="text-[10px] text-[var(--muted-foreground)]">Protein</p>
            <p className="text-sm font-semibold">{Math.round(totals.protein)}g</p>
          </div>
          <div>
            <p className="text-[10px] text-[var(--muted-foreground)]">Fat</p>
            <p className="text-sm font-semibold">{Math.round(totals.fat)}g</p>
          </div>
          <div>
            <p className="text-[10px] text-[var(--muted-foreground)]">Carbs</p>
            <p className="text-sm font-semibold">{Math.round(totals.carbs)}g</p>
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex gap-2 px-4 py-3 border-t border-[var(--border)]">
        <button
          onClick={onApply}
          disabled={loading}
          className="flex-1 px-3 py-1.5 bg-[var(--success)] text-white rounded text-xs font-medium hover:bg-green-700 disabled:opacity-50"
        >
          {loading ? 'Applying...' : 'Apply Plan'}
        </button>
        <button
          onClick={onModify}
          disabled={loading}
          className="flex-1 px-3 py-1.5 border border-[var(--border)] rounded text-xs hover:bg-[var(--muted)] disabled:opacity-50"
        >
          Modify
        </button>
      </div>
    </div>
  );
}
