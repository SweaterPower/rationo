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
import { Modal } from '@/components/ui/Modal';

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

/** "Breakfast · Dec 7" — what a screen reader hears for a grid cell. */
function cellLabel(date: string, slot: MealSlot): string {
  const f = formatDay(date);
  return `${SLOT_LABELS[slot]} on ${f.day}`;
}

const TABS = [
  { id: 'plan', label: 'Plan' },
  { id: 'shopping', label: 'Shopping list' },
] as const;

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
  // Cell ("date|slot") that should get focus after the next plan refresh. The
  // trigger that opened a dialog is often gone by then (the recipe button in
  // the picker, the Move… button of a meal that moved), so the page focuses the
  // cell that now holds the meal instead of leaving focus on <body>.
  const [focusCell, setFocusCell] = useState<string | null>(null);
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

  useEffect(() => {
    if (!focusCell) return;
    const cell = document.querySelector<HTMLElement>(`[data-cell="${focusCell}"]`);
    // The meal's own controls when the cell is filled, the "+" cell otherwise.
    const target = cell?.querySelector<HTMLElement>('button, a[href]') ?? null;
    target?.focus();
    setFocusCell(null);
  }, [focusCell, plan]);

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
    const cell = `${picker.date}|${picker.slot}`;
    setPicker(null);
    await refreshAll();
    setFocusCell(cell);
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
    // The remove button did not survive the refresh; keep the keyboard user in
    // the same cell (now its "+" button) instead of dropping focus to <body>.
    setFocusCell(`${item.date}|${item.mealSlot}`);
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
    // Compare with where the meal actually is, not with `item`: the dialog edits
    // a copy of it, so `item.date`/`item.mealSlot` are already the new values by
    // the time "Move here" runs — the old check compared the target with itself
    // and every move was a silent no-op.
    const current = plan?.items.find((i) => i.id === item.id);
    if (current && current.date === target.date && current.mealSlot === target.slot) return;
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
    setFocusCell(`${target.date}|${target.slot}`);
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

  const closePicker = useCallback(() => setPicker(null), []);
  const closeEditor = useCallback(() => setEditing(null), []);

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
            className="px-3 py-2 text-sm border border-[var(--border)] rounded-lg text-[var(--error-text)] hover:bg-red-50"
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

      <div
        role="tablist"
        aria-label="Plan sections"
        className="flex gap-1 border-b border-[var(--border)] mb-5"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            // Roving tabindex: Tab enters the tab strip once, arrows move within it.
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const next = tab === 'plan' ? 'shopping' : 'plan';
              setTab(next);
              document.getElementById(`tab-${next}`)?.focus();
            }}
            className={`px-4 py-2 text-sm border-b-2 -mb-px ${
              tab === t.id
                ? 'border-[var(--primary)] text-[var(--foreground)] font-medium'
                : 'border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            {t.id === 'plan' ? 'Plan' : `Shopping list (${shopping.length})`}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id="panel-plan"
        aria-labelledby="tab-plan"
        hidden={tab !== 'plan'}
        tabIndex={0}
      >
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
              {/* Meal slots × days: a real table so the column/row headers are announced. */}
              <table className="border-collapse">
                <caption className="sr-only">
                  Meal plan grid. {plan.items.length} planned meals between {plan.startDate} and{' '}
                  {plan.endDate}.
                </caption>
                <thead>
                  <tr>
                    <th
                      scope="col"
                      className="w-24 text-left p-2 text-xs font-medium text-[var(--muted-foreground)]"
                    >
                      Meal
                    </th>
                    {dates.map((date) => {
                      const f = formatDay(date);
                      return (
                        <th
                          key={date}
                          scope="col"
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
                      <th
                        scope="row"
                        className="p-2 text-sm font-medium text-[var(--muted-foreground)]"
                      >
                        {SLOT_LABELS[slot]}
                      </th>
                      {dates.map((date) => {
                        const item = itemsByCell.get(`${date}|${slot}`);
                        const recipe = item ? recipeById.get(item.recipeId) : undefined;
                        return (
                          <td
                            key={`${date}-${slot}`}
                            data-cell={`${date}|${slot}`}
                            className="p-1 border border-[var(--border)] align-top h-[92px] min-w-[140px]"
                          >
                            {item && recipe ? (
                              <div className="group relative h-full rounded bg-[var(--muted)] p-2 text-xs">
                                <p className="font-medium leading-snug pr-6">{recipe.title}</p>
                                <div className="mt-1 flex items-center gap-1">
                                  <button
                                    onClick={() => changeServings(item, -1)}
                                    className="grid-cell w-7 h-7 rounded border border-[var(--border)] bg-white leading-none"
                                    aria-label={`Fewer servings of ${recipe.title} (${cellLabel(date, slot)})`}
                                  >
                                    <span aria-hidden="true">−</span>
                                  </button>
                                  <span className="min-w-[3.5rem] text-center">
                                    {item.servingsPlanned} serv.
                                  </span>
                                  <button
                                    onClick={() => changeServings(item, 1)}
                                    className="grid-cell w-7 h-7 rounded border border-[var(--border)] bg-white leading-none"
                                    aria-label={`More servings of ${recipe.title} (${cellLabel(date, slot)})`}
                                  >
                                    <span aria-hidden="true">+</span>
                                  </button>
                                </div>
                                <div className="mt-1.5 flex items-center gap-3">
                                  <button
                                    onClick={() => setEditing(item)}
                                    className="grid-cell text-xs text-[var(--primary)] underline underline-offset-2 py-1"
                                  >
                                    Move…
                                  </button>
                                  <button
                                    onClick={() => removeItem(item)}
                                    className="grid-cell w-7 h-7 rounded text-[var(--muted-foreground)] hover:text-[var(--error-text)]"
                                    aria-label={`Remove ${recipe.title} from ${cellLabel(date, slot)}`}
                                  >
                                    <span aria-hidden="true">✕</span>
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                onClick={() => setPicker({ date, slot })}
                                className="grid-cell w-full h-full min-h-[76px] rounded border border-dashed border-[var(--border)] text-[var(--muted-foreground)] text-lg hover:border-[var(--primary)] hover:text-[var(--primary)]"
                                aria-label={`Add a meal to ${cellLabel(date, slot)}`}
                              >
                                <span aria-hidden="true">+</span>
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
              Press a free cell to add a recipe. Inside a planned meal you can change servings, move
              it to another slot, or remove it — those controls are buttons, so Tab reaches them
              too.
            </p>
          </>
        )}
      </div>

      <div
        role="tabpanel"
        id="panel-shopping"
        aria-labelledby="tab-shopping"
        hidden={tab !== 'shopping'}
        tabIndex={0}
      >
        {tab === 'shopping' && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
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
                  <section key={category} aria-labelledby={`shopping-${category}`}>
                    <h3
                      id={`shopping-${category}`}
                      className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)] mb-2"
                    >
                      {CATEGORY_LABELS[category] ?? category}
                    </h3>
                    <ul className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-lg overflow-hidden bg-[var(--card)]">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center gap-3 px-3 py-2 text-sm group"
                        >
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
                            className="w-7 h-7 rounded text-xs text-[var(--error-text)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                            aria-label={`Remove ${item.name} from the shopping list`}
                          >
                            <span aria-hidden="true">✕</span>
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
      </div>

      {/* Recipe picker */}
      {picker && (
        <Modal
          labelledBy="picker-title"
          onClose={closePicker}
          panelClassName="max-w-lg"
          footer={
            <div className="text-right">
              <button
                onClick={closePicker}
                className="px-4 py-2 border border-[var(--border)] rounded-lg text-sm hover:bg-[var(--muted)]"
              >
                Cancel
              </button>
            </div>
          }
        >
          <div className="p-4 border-b border-[var(--border)]">
            <h2 id="picker-title" className="font-semibold">
              Add to {SLOT_LABELS[picker.slot]} · {picker.date}
            </h2>
          </div>
          <div className="p-2">
            {recipes.length === 0 ? (
              <div className="p-4 text-sm text-[var(--muted-foreground)]">
                <p>
                  You have no recipes in your library yet, so there is nothing to put in this slot.
                </p>
                <Link
                  href="/planner/recipes"
                  className="inline-block mt-2 text-[var(--primary)] underline"
                >
                  Add a recipe
                </Link>
              </div>
            ) : (
              <ul aria-labelledby="picker-title">
                {recipes.map((r) => (
                  <li key={r.id}>
                    <button
                      onClick={() => assignRecipe(r.id)}
                      className="w-full text-left px-3 py-2 rounded hover:bg-[var(--muted)] text-sm"
                      aria-label={`Add ${r.title} to ${cellLabel(picker.date, picker.slot)}`}
                    >
                      <span className="font-medium" aria-hidden="true">
                        {r.title}
                      </span>
                      <span
                        className="text-xs text-[var(--muted-foreground)] ml-2"
                        aria-hidden="true"
                      >
                        {r.servings ? `${r.servings} servings` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Modal>
      )}

      {/* Move dialog */}
      {editing && (
        <Modal
          labelledBy="move-title"
          onClose={closeEditor}
          panelClassName="max-w-md"
          footer={
            <div className="flex justify-end gap-2">
              <button
                onClick={closeEditor}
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
          }
        >
          <div className="p-5">
            <h2 id="move-title" className="font-semibold mb-1">
              Move meal
            </h2>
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
          </div>
        </Modal>
      )}
    </div>
  );
}
