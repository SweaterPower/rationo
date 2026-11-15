'use client';

import { useState } from 'react';
import type { ParsedRecipe } from '@rationo/shared';

interface RecipeCardProps {
  recipe: ParsedRecipe;
  onAddToPlan?: (id: string) => void;
  onRemove?: (id: string) => void;
  onValidate?: (id: string) => void;
  onReject?: (id: string, reason?: string) => void;
}

export function RecipeCard({
  recipe,
  onAddToPlan,
  onRemove,
  onValidate,
  onReject,
}: RecipeCardProps) {
  const [showRejectInput, setShowRejectInput] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const statusColor =
    recipe.status === 'validated'
      ? 'text-[var(--success)]'
      : recipe.status === 'failed'
        ? 'text-[var(--error)]'
        : 'text-[var(--warning)]';

  const statusLabel =
    recipe.status === 'validated'
      ? '✅ Validated'
      : recipe.status === 'failed'
        ? '❌ Failed'
        : '⏳ Pending';

  return (
    <div className="border border-[var(--card-border)] rounded-lg p-4 bg-[var(--card)] shadow-sm">
      <div className="flex justify-between items-start mb-2">
        <h3 className="font-semibold text-base">{recipe.title}</h3>
        <span className={`text-xs font-medium ${statusColor}`}>{statusLabel}</span>
      </div>

      <div className="flex gap-3 text-xs text-[var(--muted-foreground)] mb-3">
        <span>Source: {recipe.source}</span>
        <span>{recipe.servings} servings</span>
        <span>{recipe.calories} kcal</span>
      </div>

      <div className="flex gap-2 text-xs text-[var(--muted-foreground)] mb-3">
        {recipe.tags?.slice(0, 3).map((tag) => (
          <span key={tag} className="bg-[var(--muted)] px-2 py-0.5 rounded-full">
            {tag}
          </span>
        ))}
      </div>

      {/* Nutrition comparison */}
      {recipe.nutritionValidated && (
        <div className="bg-[var(--muted)] rounded p-2 mb-3 text-xs">
          <p className="font-medium mb-1">Nutrition (per serving)</p>
          <div className="grid grid-cols-4 gap-2">
            <div>
              <span className="text-[var(--muted-foreground)]">Cal</span>
              <br />
              {recipe.nutritionValidated.calories}
            </div>
            <div>
              <span className="text-[var(--muted-foreground)]">Protein</span>
              <br />
              {recipe.nutritionValidated.protein}g
            </div>
            <div>
              <span className="text-[var(--muted-foreground)]">Fat</span>
              <br />
              {recipe.nutritionValidated.fat}g
            </div>
            <div>
              <span className="text-[var(--muted-foreground)]">Carbs</span>
              <br />
              {recipe.nutritionValidated.carbs}g
            </div>
          </div>
        </div>
      )}

      {/* Ingredients (collapsed) */}
      <details className="text-xs mb-3">
        <summary className="cursor-pointer text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
          Ingredients ({recipe.ingredients.length})
        </summary>
        <ul className="mt-1 pl-4 list-disc space-y-0.5 text-[var(--muted-foreground)]">
          {recipe.ingredients.map((ing, i) => (
            <li key={i}>{ing}</li>
          ))}
        </ul>
      </details>

      {/* Actions */}
      <div className="flex gap-2 mt-2 flex-wrap">
        {recipe.status === 'pending' && onValidate && (
          <button
            onClick={() => onValidate(recipe.id)}
            className="text-xs px-3 py-1 rounded bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)]"
          >
            Validate
          </button>
        )}
        {onAddToPlan && (
          <button
            onClick={() => onAddToPlan(recipe.id)}
            className="text-xs px-3 py-1 rounded border border-[var(--border)] hover:bg-[var(--muted)]"
          >
            + Add to Plan
          </button>
        )}
        {onReject && (
          <>
            {showRejectInput ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onReject(recipe.id, rejectReason || undefined);
                  setShowRejectInput(false);
                  setRejectReason('');
                }}
                className="flex gap-1 items-center"
              >
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Why? (optional)"
                  className="text-xs px-2 py-1 border border-[var(--border)] rounded w-36 focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                  autoFocus
                />
                <button
                  type="submit"
                  className="text-xs px-2 py-1 rounded bg-red-100 text-red-700 hover:bg-red-200"
                >
                  Send
                </button>
                <button
                  type="button"
                  onClick={() => setShowRejectInput(false)}
                  className="text-xs px-2 py-1 rounded text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                onClick={() => setShowRejectInput(true)}
                className="text-xs px-3 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50"
              >
                Reject &amp; Ask AI
              </button>
            )}
          </>
        )}
        {onRemove && (
          <button
            onClick={() => onRemove(recipe.id)}
            className="text-xs px-3 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50"
          >
            Remove
          </button>
        )}
      </div>
    </div>
  );
}
