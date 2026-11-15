'use client';

import { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useAppStore } from '@/stores/app-store';
import type { TentativeMealPlan, MealSlot, MealSlotEntry, ParsedRecipe } from '@rationo/shared';

interface MealPlanTabProps {
  session: {
    id: string;
    status: string;
    context: any;
  };
}

const SLOT_ORDER: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2'];
const SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack_1: 'Snack 1',
  snack_2: 'Snack 2',
};

interface DragPreview {
  label: string;
  sub: string;
}

/** A single (date, slot) drop target. The meal inside it is draggable. */
function MealCell({
  slotKey,
  meal,
  recipe,
  onContextMenu,
}: {
  slotKey: string;
  meal?: MealSlotEntry;
  recipe?: ParsedRecipe;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: slotKey,
    data: { type: 'slot' },
  });
  const drag = useDraggable({
    id: slotKey,
    disabled: !meal,
    data: {
      type: 'meal',
      label: recipe?.title ?? '',
      sub: recipe ? `${recipe.calories * (meal?.servings ?? 1)} kcal` : '',
    },
  });

  const setRefs = (node: HTMLElement | null) => {
    setDropRef(node);
    drag.setNodeRef(node);
  };

  return (
    <td
      ref={setRefs}
      onContextMenu={onContextMenu}
      className={`p-2 border border-[var(--border)] align-top text-xs min-h-[60px] transition-colors ${
        isOver ? 'bg-blue-50 ring-2 ring-blue-300' : 'hover:bg-[var(--muted)]'
      }`}
    >
      {recipe ? (
        <div
          {...drag.listeners}
          {...drag.attributes}
          className={
            drag.isDragging ? 'opacity-40' : 'cursor-grab active:cursor-grabbing touch-none'
          }
        >
          <p className="font-medium truncate" title={recipe.title}>
            {recipe.title}
          </p>
          <p className="text-[var(--muted-foreground)] mt-1">
            {recipe.calories * (meal?.servings ?? 1)} kcal · {meal?.servings ?? 1} svg
          </p>
          <p className="text-[10px] text-[var(--muted-foreground)]">
            P: {parseFloat(recipe.protein ?? '0').toFixed(1)}g · F:{' '}
            {parseFloat(recipe.fat ?? '0').toFixed(1)}g · C:{' '}
            {parseFloat(recipe.carbs ?? '0').toFixed(1)}g
          </p>
        </div>
      ) : (
        <span className="text-[var(--muted-foreground)]">—</span>
      )}
    </td>
  );
}

/** An available recipe that can be dragged onto a slot. */
function RecipeChip({ recipe }: { recipe: ParsedRecipe }) {
  const drag = useDraggable({
    id: `available-${recipe.id}`,
    data: { type: 'available', label: recipe.title, sub: 'recipe' },
  });

  return (
    <div
      ref={drag.setNodeRef}
      {...drag.listeners}
      {...drag.attributes}
      className={`px-3 py-1.5 border border-[var(--border)] rounded text-xs touch-none ${
        drag.isDragging
          ? 'opacity-40'
          : 'cursor-grab hover:bg-[var(--muted)] active:cursor-grabbing'
      }`}
    >
      {recipe.title}
    </div>
  );
}

export function MealPlanTab({ session }: MealPlanTabProps) {
  const router = useRouter();
  const { moveMeal, removeMealFromSlot, duplicateMeal, finalizePlan, loading } = useAppStore();
  const [activeDrag, setActiveDrag] = useState<DragPreview | null>(null);
  const [showFinalizeDialog, setShowFinalizeDialog] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    date: string;
    slot: string;
  } | null>(null);

  const sensors = useSensors(
    // A small distance threshold keeps clicks (and right-clicks) from starting a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );

  const context = session.context;
  const plan: TentativeMealPlan | null = context?.appliedPlan ?? context?.tentativePlan;
  const recipes: Record<string, ParsedRecipe> = context?.recipes ?? {};

  // Get unique dates from plan
  const dates = plan?.days?.map((d) => d.date) ?? [];

  const getMealForSlot = (date: string, slot: MealSlot) => {
    const day = plan?.days.find((d) => d.date === date);
    return day?.meals.find((m) => m.slot === slot);
  };

  // ── Drag & Drop handlers ──
  const handleDragStart = useCallback((event: DragStartEvent) => {
    const data = event.active.data.current as Partial<DragPreview> | undefined;
    setActiveDrag({ label: data?.label ?? '', sub: data?.sub ?? '' });
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveDrag(null);
      const { active, over } = event;
      if (!over) return;
      const sourceKey = String(active.id);
      const targetKey = String(over.id);
      if (sourceKey === targetKey) return;
      moveMeal(sourceKey, targetKey);
    },
    [moveMeal],
  );

  // ── Context menu handlers ──
  const handleContextMenu = useCallback(
    (e: React.MouseEvent, date: string, slot: string) => {
      e.preventDefault();
      const meal = getMealForSlot(date, slot as MealSlot);
      if (!meal) return;
      setContextMenu({ x: e.clientX, y: e.clientY, date, slot });
    },
    [plan],
  );

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  // Get available recipes not yet in the plan
  const plannedRecipeIds = new Set<string>();
  plan?.days?.forEach((day) => day.meals.forEach((m) => plannedRecipeIds.add(m.recipe_id)));
  const availableRecipes = Object.values(recipes).filter((r) => !plannedRecipeIds.has(r.id));

  // Compute daily totals
  const getDailyTotals = (date: string) => {
    const day = plan?.days.find((d) => d.date === date);
    if (!day) return { calories: 0, protein: 0, fat: 0, carbs: 0 };
    return day.meals.reduce(
      (acc, meal) => {
        const recipe = recipes[meal.recipe_id];
        if (recipe) {
          acc.calories += recipe.calories * meal.servings;
          acc.protein += parseFloat(recipe.protein ?? '0') * meal.servings;
          acc.fat += parseFloat(recipe.fat ?? '0') * meal.servings;
          acc.carbs += parseFloat(recipe.carbs ?? '0') * meal.servings;
        }
        return acc;
      },
      { calories: 0, protein: 0, fat: 0, carbs: 0 },
    );
  };

  return (
    <div className="h-full overflow-y-auto p-6" onClick={closeContextMenu}>
      {/* Plan header */}
      <div className="mb-6">
        <h2 className="text-lg font-semibold">Meal Plan</h2>
        {plan && (
          <p className="text-sm text-[var(--muted-foreground)]">
            {plan.start_date} → {plan.end_date} · {plan.days?.length ?? 0} days
          </p>
        )}
      </div>

      {!plan ? (
        <div className="text-center text-[var(--muted-foreground)] mt-20">
          <p>No meal plan yet</p>
          <p className="text-sm mt-1">
            Ask the AI to create a meal plan, or click &quot;Apply Plan&quot; on a preview
          </p>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setActiveDrag(null)}
        >
          {/* Calendar grid */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="w-24 text-left p-2 text-xs text-[var(--muted-foreground)] font-medium">
                    Meal
                  </th>
                  {dates.map((date) => (
                    <th
                      key={date}
                      className="p-2 text-xs text-[var(--muted-foreground)] font-medium border border-[var(--border)] text-center"
                    >
                      {new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SLOT_ORDER.map((slot) => (
                  <tr key={slot}>
                    <td className="p-2 text-sm font-medium text-[var(--muted-foreground)]">
                      {SLOT_LABELS[slot]}
                    </td>
                    {dates.map((date) => {
                      const meal = getMealForSlot(date, slot);
                      const slotKey = `${date}-${slot}`;
                      return (
                        <MealCell
                          key={slotKey}
                          slotKey={slotKey}
                          meal={meal}
                          recipe={meal ? recipes[meal.recipe_id] : undefined}
                          onContextMenu={(e) => handleContextMenu(e, date, slot)}
                        />
                      );
                    })}
                  </tr>
                ))}
                {/* Daily nutrition totals row */}
                <tr>
                  <td className="p-2 text-sm font-semibold text-[var(--foreground)] bg-[var(--muted)] sticky">
                    Daily Totals
                  </td>
                  {dates.map((date) => {
                    const totals = getDailyTotals(date);
                    return (
                      <td
                        key={date}
                        className="p-2 border border-[var(--border)] bg-[var(--muted)] text-xs text-center"
                      >
                        <div className="space-y-0.5">
                          <p>
                            <span className="font-medium">{Math.round(totals.calories)}</span> kcal
                          </p>
                          <p className="text-[10px] text-[var(--muted-foreground)]">
                            P: {Math.round(totals.protein)}g · F: {Math.round(totals.fat)}g · C:{' '}
                            {Math.round(totals.carbs)}g
                          </p>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>

          {/* Available recipes panel */}
          <div className="mt-6">
            <h3 className="text-sm font-semibold mb-2">Available Recipes</h3>
            {availableRecipes.length === 0 ? (
              <p className="text-xs text-[var(--muted-foreground)]">All recipes are in the plan</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {availableRecipes.map((recipe) => (
                  <RecipeChip key={recipe.id} recipe={recipe} />
                ))}
              </div>
            )}
          </div>

          <DragOverlay>
            {activeDrag ? (
              <div className="px-3 py-1.5 bg-white border border-[var(--border)] rounded shadow text-xs">
                <div className="font-medium">{activeDrag.label}</div>
                {activeDrag.sub && (
                  <div className="text-[10px] text-[var(--muted-foreground)]">{activeDrag.sub}</div>
                )}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* Actions */}
      {plan && (
        <div className="mt-6 flex gap-2">
          <button
            onClick={() => setShowFinalizeDialog(true)}
            disabled={loading}
            className="px-4 py-2 bg-[var(--success)] text-white rounded-lg text-sm hover:bg-green-700 disabled:opacity-50"
          >
            {loading ? 'Finalizing...' : 'Finalize Plan'}
          </button>
        </div>
      )}

      {/* Context menu */}
      {contextMenu && (
        <div
          className="fixed bg-white border border-[var(--border)] rounded-lg shadow-lg py-1 z-50 min-w-[140px]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            className="w-full text-left px-3 py-1.5 text-sm hover:bg-[var(--muted)]"
            onClick={() => {
              removeMealFromSlot(contextMenu.date, contextMenu.slot);
              closeContextMenu();
            }}
          >
            🗑 Remove
          </button>
          <button
            className="w-full text-left px-3 py-1.5 text-sm hover:bg-[var(--muted)]"
            onClick={() => {
              duplicateMeal(contextMenu.date, contextMenu.slot);
              closeContextMenu();
            }}
          >
            📋 Duplicate
          </button>
          <button
            className="w-full text-left px-3 py-1.5 text-sm hover:bg-[var(--muted)]"
            onClick={() => {
              // Move the meal to the next empty slot in the same day
              const day = plan?.days.find((d) => d.date === contextMenu.date);
              if (day) {
                const nextEmpty = SLOT_ORDER.find((s) => !day.meals.find((m) => m.slot === s));
                if (nextEmpty) {
                  moveMeal(
                    `${contextMenu.date}-${contextMenu.slot}`,
                    `${contextMenu.date}-${nextEmpty}`,
                  );
                }
              }
              closeContextMenu();
            }}
          >
            🔀 Move…
          </button>
        </div>
      )}

      {/* Finalization confirmation dialog */}
      {showFinalizeDialog && (
        <div
          className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center"
          onClick={() => setShowFinalizeDialog(false)}
        >
          <div
            className="bg-white rounded-xl shadow-xl p-6 max-w-md w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold mb-2">Finalize Meal Plan?</h3>
            <p className="text-sm text-[var(--muted-foreground)] mb-4">
              This will save your meal plan permanently and archive the chat session. Pending
              recipes will be nutritionally validated first. You will still be able to view the plan
              from the Meal Plans page.
            </p>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setShowFinalizeDialog(false)}
                className="px-4 py-2 border border-[var(--border)] rounded-lg text-sm hover:bg-[var(--muted)]"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  setFinalizing(true);
                  const planId = await finalizePlan();
                  setFinalizing(false);
                  setShowFinalizeDialog(false);
                  router.push(planId ? `/meal-plans/${planId}` : '/meal-plans');
                }}
                disabled={finalizing}
                className="px-4 py-2 bg-[var(--success)] text-white rounded-lg text-sm hover:bg-green-700 disabled:opacity-50"
              >
                {finalizing ? 'Finalizing...' : 'Confirm & Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
