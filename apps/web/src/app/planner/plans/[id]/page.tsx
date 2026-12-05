'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  plannerApi,
  type MealSlot,
  type PlannerPlanWithItems,
  type PlannerPlanItem,
  type PlannerRecipe,
  type ShoppingItem,
} from '@/lib/planner-api';
import { ErrorState } from '@/components/feedback/ErrorState';
import { EmptyState } from '@/components/feedback/EmptyState';
import { PlanDetailSkeleton } from '@/components/feedback/Skeleton';

const SLOT_ORDER: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2'];
const SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack_1: 'Snack 1',
  snack_2: 'Snack 2',
};

const CATEGORY_LABELS: Record<string, string> = {
  produce: 'Produce',
  meat: 'Meat',
  seafood: 'Seafood',
  dairy: 'Dairy',
  bakery: 'Bakery',
  frozen: 'Frozen',
  pantry: 'Pantry',
  spices: 'Spices',
  beverages: 'Beverages',
  other: 'Other',
};

function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (cur <= last && out.length < 120) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

function formatDay(iso: string): { weekday: string; day: string } {
  const d = new Date(`${iso}T00:00:00Z`);
  return {
    weekday: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    day: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  };
}

export default function PlanDetailPage() {
  const params = useParams<{ id: string }>();
  const planId = params.id;
  const router = useRouter();

  const [plan, setPlan] = useState<PlannerPlanWithItems | null>(null);
  const [recipes, setRecipes] = useState<PlannerRecipe[]>([]);
  const [shopping, setShopping] = useState<ShoppingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<'plan' | 'shopping'>('plan');
  // What "Try again" should repeat: the last action that failed, not just a
  // dismiss of the banner.
  const [retryAction, setRetryAction] = useState<(() => void) | null>(null);

  const fail = useCallback((message: string, retry?: () => void) => {
    setError(message);
    setRetryAction(retry ? () => retry : null);
  }, []);

  // Picker state: which cell is being filled
  const [picker, setPicker] = useState<{ date: string; slot: MealSlot } | null>(null);
  const [editing, setEditing] = useState<PlannerPlanItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [planRes, recipesRes, shoppingRes] = await Promise.all([
      plannerApi.getPlan(planId),
      plannerApi.listRecipes(),
      plannerApi.getShoppingList(planId),
    ]);
    if (planRes.success && planRes.data) setPlan(planRes.data);
    else setLoadError(planRes.error ?? 'Failed to load plan');

    if (recipesRes.success && recipesRes.data) setRecipes(recipesRes.data);
    if (shoppingRes.success && shoppingRes.data) setShopping(shoppingRes.data.items);
    setLoading(false);
  }, [planId]);

  useEffect(() => {
    load();
  }, [load]);

  const dates = useMemo(() => (plan ? datesBetween(plan.startDate, plan.endDate) : []), [plan]);

  const itemsByCell = useMemo(() => {
    const map = new Map<string, PlannerPlanItem>();
    for (const item of plan?.items ?? []) {
      map.set(`${item.date}|${item.mealSlot}`, item);
    }
    return map;
  }, [plan]);

  const recipeById = useMemo(() => {
    const map = new Map<string, PlannerRecipe>();
    for (const r of recipes) map.set(r.id, r);
    return map;
  }, [recipes]);

  async function assignRecipe(recipeId: string) {
    if (!picker) return;
    const res = await plannerApi.addItem(planId, {
      recipeId,
      date: picker.date,
      mealSlot: picker.slot,
      servingsPlanned: 1,
    });
    if (!res.success) {
      fail(res.error ?? 'Failed to add meal', () => assignRecipe(recipeId));
      return;
    }
    setPicker(null);
    await refreshAll();
  }

  async function refreshAll() {
    const [planRes, shoppingRes] = await Promise.all([
      plannerApi.getPlan(planId),
      plannerApi.getShoppingList(planId),
    ]);
    if (planRes.success && planRes.data) setPlan(planRes.data);
    if (shoppingRes.success && shoppingRes.data) setShopping(shoppingRes.data.items);
  }

  async function removeItem(item: PlannerPlanItem) {
    const res = await plannerApi.deleteItem(planId, item.id);
    if (!res.success) {
      fail(res.error ?? 'Failed to remove meal', () => removeItem(item));
      return;
    }
    await refreshAll();
  }

  async function changeServings(item: PlannerPlanItem, delta: number) {
    const next = Math.max(1, Math.min(50, item.servingsPlanned + delta));
    if (next === item.servingsPlanned) return;
    const res = await plannerApi.updateItem(planId, item.id, { servingsPlanned: next });
    if (!res.success) {
      fail(res.error ?? 'Failed to update servings', () => changeServings(item, delta));
      return;
    }
    await refreshAll();
  }

  async function moveItem(item: PlannerPlanItem, target: { date: string; slot: MealSlot }) {
    setEditing(null);
    if (item.date === target.date && item.mealSlot === target.slot) return;
    const occupied = itemsByCell.get(`${target.date}|${target.slot}`);
    if (occupied) {
      fail('That slot is already taken — remove the other meal first.');
      return;
    }
    const res = await plannerApi.updateItem(planId, item.id, {
      date: target.date,
      mealSlot: target.slot,
    });
    if (!res.success) {
      fail(res.error ?? 'Failed to move meal', () => moveItem(item, target));
      return;
    }
    await refreshAll();
  }

  async function regenerate() {
    const res = await plannerApi.regenerateShoppingList(planId);
    if (res.success && res.data) setShopping(res.data.items);
    else fail(res.error ?? 'Failed to rebuild shopping list', regenerate);
  }

  async function toggleChecked(item: ShoppingItem) {
    const next = !item.checked;
    setShopping((prev) => prev.map((i) => (i.id === item.id ? { ...i, checked: next } : i)));
    const res = await plannerApi.setShoppingItemChecked(planId, item.id, next);
    if (!res.success) {
      setShopping((prev) => prev.map((i) => (i.id === item.id ? { ...i, checked: !next } : i)));
      fail(res.error ?? 'Failed to update item', () => toggleChecked(item));
    }
  }

  async function deleteShoppingItem(item: ShoppingItem) {
    const res = await plannerApi.deleteShoppingItem(planId, item.id);
    if (res.success) setShopping((prev) => prev.filter((i) => i.id !== item.id));
    else fail(res.error ?? 'Failed to delete item', () => deleteShoppingItem(item));
  }

  async function deletePlan() {
    if (!confirm('Delete this entire meal plan?')) return;
    const res = await plannerApi.deletePlan(planId);
    if (res.success) router.push('/planner');
    else fail(res.error ?? 'Failed to delete plan', deletePlan);
  }

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto p-6">
        <PlanDetailSkeleton />
      </div>
    );
  }
  if (!plan) {
    return (
      <div className="max-w-6xl mx-auto p-6">
        <ErrorState
          title="We couldn't open this meal plan"
          error={loadError ?? 'Meal plan not found'}
          onRetry={load}
          hint="If it was deleted, you can bring it back from “Recently deleted” for 30 days."
        />
      </div>
    );
  }

  const grouped = Object.entries(
    shopping.reduce<Record<string, ShoppingItem[]>>((acc, item) => {
      (acc[item.category] ??= []).push(item);
      return acc;
    }, {}),
  );

  return (
    <div className="max-w-6xl mx-auto p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h1 className="text-2xl font-bold">{plan.title ?? 'Meal Plan'}</h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            {plan.startDate} → {plan.endDate} · {plan.items.length} planned meals
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={deletePlan}
            className="px-3 py-2 text-sm border border-[var(--border)] rounded-lg text-[var(--error)] hover:bg-red-50"
          >
            Delete plan
          </button>
        </div>
      </div>

      {error && (
        <ErrorState
          variant="inline"
          title="That didn't work"
          error={error}
          onRetry={
            retryAction
              ? () => {
                  setError(null);
                  retryAction();
                }
              : undefined
          }
          onDismiss={() => setError(null)}
        />
      )}

      <div className="flex gap-1 border-b border-[var(--border)] mb-5">
        {(['plan', 'shopping'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm border-b-2 -mb-px ${
              tab === t
                ? 'border-[var(--primary)] text-[var(--foreground)] font-medium'
                : 'border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            {t === 'plan' ? 'Plan' : `Shopping list (${shopping.length})`}
          </button>
        ))}
      </div>

      {tab === 'plan' && (
        <>
          {plan.items.length === 0 && (
            <div className="mb-4">
              <EmptyState
                icon="🍽"
                title="This plan has no meals yet"
                description={
                  recipes.length === 0
                    ? "You don't have any recipes to put in it yet — add one, then come back and fill the week."
                    : 'Click any + cell in the grid below to drop a recipe into breakfast, lunch or dinner.'
                }
                action={
                  recipes.length === 0
                    ? { label: 'Add a recipe first', href: '/planner/recipes' }
                    : undefined
                }
              />
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="border-collapse">
              <thead>
                <tr>
                  <th className="w-24 text-left p-2 text-xs font-medium text-[var(--muted-foreground)]">
                    Meal
                  </th>
                  {dates.map((date) => {
                    const f = formatDay(date);
                    return (
                      <th
                        key={date}
                        className="p-2 text-xs font-medium text-[var(--muted-foreground)] border border-[var(--border)] min-w-[140px]"
                      >
                        <div>{f.weekday}</div>
                        <div className="font-normal">{f.day}</div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {SLOT_ORDER.map((slot) => (
                  <tr key={slot}>
                    <td className="p-2 text-sm font-medium text-[var(--muted-foreground)]">
                      {SLOT_LABELS[slot]}
                    </td>
                    {dates.map((date) => {
                      const item = itemsByCell.get(`${date}|${slot}`);
                      const recipe = item ? recipeById.get(item.recipeId) : undefined;
                      return (
                        <td
                          key={`${date}-${slot}`}
                          className="p-1 border border-[var(--border)] align-top h-[92px] min-w-[140px]"
                        >
                          {item && recipe ? (
                            <div className="group relative h-full rounded bg-[var(--muted)] p-2 text-xs">
                              <p className="font-medium leading-snug pr-5">{recipe.title}</p>
                              <div className="mt-1 flex items-center gap-1">
                                <button
                                  onClick={() => changeServings(item, -1)}
                                  className="w-5 h-5 rounded border border-[var(--border)] bg-white leading-none"
                                  aria-label="Fewer servings"
                                >
                                  −
                                </button>
                                <span className="min-w-[3.5rem] text-center">
                                  {item.servingsPlanned} serv.
                                </span>
                                <button
                                  onClick={() => changeServings(item, 1)}
                                  className="w-5 h-5 rounded border border-[var(--border)] bg-white leading-none"
                                  aria-label="More servings"
                                >
                                  +
                                </button>
                              </div>
                              <button
                                onClick={() => removeItem(item)}
                                className="absolute top-1 right-1 w-5 h-5 rounded text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--error)]"
                                aria-label="Remove meal"
                              >
                                ✕
                              </button>
                              <button
                                onClick={() => setEditing(item)}
                                className="mt-1.5 text-[10px] text-[var(--primary)] opacity-0 group-hover:opacity-100"
                              >
                                move…
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setPicker({ date, slot })}
                              className="w-full h-full min-h-[76px] rounded border border-dashed border-[var(--border)] text-[var(--muted-foreground)] text-lg hover:border-[var(--primary)] hover:text-[var(--primary)]"
                              aria-label={`Add meal to ${SLOT_LABELS[slot]} on ${date}`}
                            >
                              +
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-[var(--muted-foreground)] mt-3">
            Click a free cell to add a recipe. Hover a planned meal to change servings, remove it,
            or move it to another slot.
          </p>
        </>
      )}

      {tab === 'shopping' && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <p className="text-sm text-[var(--muted-foreground)]">
              Built from the ingredients of every meal in this plan.
            </p>
            <button
              onClick={regenerate}
              className="px-3 py-2 text-sm bg-[var(--primary)] text-white rounded-lg hover:bg-[var(--primary-hover)]"
            >
              Rebuild from plan
            </button>
          </div>

          {shopping.length === 0 ? (
            <EmptyState
              icon="🛒"
              title="Shopping list is empty"
              description="It is built from the ingredients of every meal in this plan. Add meals, then rebuild the list in one click."
              action={{ label: 'Rebuild from plan', onClick: regenerate }}
            />
          ) : (
            <div className="space-y-6">
              {grouped.map(([category, items]) => (
                <section key={category}>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)] mb-2">
                    {CATEGORY_LABELS[category] ?? category}
                  </h3>
                  <ul className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-lg overflow-hidden bg-[var(--card)]">
                    {items.map((item) => (
                      <li key={item.id} className="flex items-center gap-3 px-3 py-2 text-sm group">
                        <input
                          type="checkbox"
                          checked={item.checked}
                          onChange={() => toggleChecked(item)}
                          className="w-4 h-4"
                          aria-label={`Mark ${item.name} as bought`}
                        />
                        <span
                          className={
                            item.checked ? 'line-through text-[var(--muted-foreground)]' : ''
                          }
                        >
                          {item.name}
                        </span>
                        <span className="ml-auto text-xs text-[var(--muted-foreground)]">
                          {item.quantity ? `${Number(item.quantity)}` : ''}
                          {item.unit ? ` ${item.unit}` : ''}
                        </span>
                        <button
                          onClick={() => deleteShoppingItem(item)}
                          className="text-xs text-[var(--error)] opacity-0 group-hover:opacity-100"
                          aria-label={`Remove ${item.name}`}
                        >
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recipe picker */}
      {picker && (
        <div
          className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center p-4"
          onClick={() => setPicker(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl max-w-lg w-full max-h-[70vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-[var(--border)]">
              <h3 className="font-semibold">
                Add to {SLOT_LABELS[picker.slot]} · {picker.date}
              </h3>
            </div>
            <div className="overflow-y-auto p-2">
              {recipes.length === 0 ? (
                <div className="p-4 text-sm text-[var(--muted-foreground)]">
                  <p>
                    You have no recipes in your library yet, so there is nothing to put in this
                    slot.
                  </p>
                  <Link
                    href="/planner/recipes"
                    className="inline-block mt-2 text-[var(--primary)] underline"
                  >
                    Add a recipe
                  </Link>
                </div>
              ) : (
                <ul>
                  {recipes.map((r) => (
                    <li key={r.id}>
                      <button
                        onClick={() => assignRecipe(r.id)}
                        className="w-full text-left px-3 py-2 rounded hover:bg-[var(--muted)] text-sm"
                      >
                        <span className="font-medium">{r.title}</span>
                        <span className="text-xs text-[var(--muted-foreground)] ml-2">
                          {r.servings ? `${r.servings} servings` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="p-3 border-t border-[var(--border)] text-right">
              <button
                onClick={() => setPicker(null)}
                className="px-4 py-2 border border-[var(--border)] rounded-lg text-sm hover:bg-[var(--muted)]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move dialog */}
      {editing && (
        <div
          className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center p-4"
          onClick={() => setEditing(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl max-w-md w-full p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-semibold mb-1">Move meal</h3>
            <p className="text-sm text-[var(--muted-foreground)] mb-4">
              {recipeById.get(editing.recipeId)?.title}
            </p>

            <label className="block text-sm mb-3">
              <span className="block text-[var(--muted-foreground)] mb-1">Date</span>
              <select
                value={editing.date}
                onChange={(e) => setEditing({ ...editing, date: e.target.value })}
                className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
              >
                {dates.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-sm mb-4">
              <span className="block text-[var(--muted-foreground)] mb-1">Slot</span>
              <select
                value={editing.mealSlot}
                onChange={(e) => setEditing({ ...editing, mealSlot: e.target.value as MealSlot })}
                className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
              >
                {SLOT_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {SLOT_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setEditing(null)}
                className="px-4 py-2 border border-[var(--border)] rounded-lg text-sm hover:bg-[var(--muted)]"
              >
                Cancel
              </button>
              <button
                onClick={() => moveItem(editing, { date: editing.date, slot: editing.mealSlot })}
                className="px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)]"
              >
                Move here
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
