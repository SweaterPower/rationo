'use client';

import { useCallback, useEffect, useState } from 'react';
import { plannerApi, type PlannerRecipe } from '@/lib/planner-api';
import { ErrorState } from '@/components/feedback/ErrorState';
import { EmptyState } from '@/components/feedback/EmptyState';
import { RecipesSkeleton } from '@/components/feedback/Skeleton';

interface RecipeFormState {
  id: string | null;
  title: string;
  servings: string;
  prep: string;
  cook: string;
  ingredients: string;
  instructions: string;
}

const EMPTY_FORM: RecipeFormState = {
  id: null,
  title: '',
  servings: '2',
  prep: '',
  cook: '',
  ingredients: '',
  instructions: '',
};

function linesToArray(value: string): string[] {
  return value
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
}

function arrayToLines(value: string[] | null): string {
  return (value ?? []).join('\n');
}

export default function RecipesPage() {
  const [recipes, setRecipes] = useState<PlannerRecipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<RecipeFormState>(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const res = await plannerApi.listRecipes();
    if (res.success && res.data) setRecipes(res.data);
    else setLoadError(res.error ?? 'Failed to load recipes');
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function startCreate() {
    setForm(EMPTY_FORM);
    setShowForm(true);
    setError(null);
  }

  function startEdit(recipe: PlannerRecipe) {
    setForm({
      id: recipe.id,
      title: recipe.title,
      servings: recipe.servings ? String(recipe.servings) : '',
      prep: recipe.prepTimeMinutes != null ? String(recipe.prepTimeMinutes) : '',
      cook: recipe.cookTimeMinutes != null ? String(recipe.cookTimeMinutes) : '',
      ingredients: arrayToLines(recipe.ingredients),
      instructions: arrayToLines(recipe.instructions),
    });
    setShowForm(true);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) {
      setError('Title is required');
      return;
    }
    setSaving(true);
    setError(null);

    const payload = {
      title: form.title.trim(),
      servings: form.servings ? Number(form.servings) : null,
      prepTimeMinutes: form.prep ? Number(form.prep) : null,
      cookTimeMinutes: form.cook ? Number(form.cook) : null,
      ingredients: linesToArray(form.ingredients),
      instructions: linesToArray(form.instructions),
    };

    const res = form.id
      ? await plannerApi.updateRecipe(form.id, payload)
      : await plannerApi.createRecipe(payload);

    setSaving(false);
    if (res.success) {
      setShowForm(false);
      setForm(EMPTY_FORM);
      load();
    } else {
      setError(res.error ?? 'Failed to save recipe');
    }
  }

  async function handleDelete(recipe: PlannerRecipe) {
    if (!confirm(`Delete "${recipe.title}"?`)) return;
    const res = await plannerApi.deleteRecipe(recipe.id);
    if (res.success) setRecipes((prev) => prev.filter((r) => r.id !== recipe.id));
    else setError(res.error ?? 'Failed to delete recipe');
  }

  return (
    <div className="max-w-5xl mx-auto p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">Recipes</h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            Your own recipe library, used to fill meal plans.
          </p>
        </div>
        <button
          onClick={startCreate}
          className="px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)]"
        >
          <span aria-hidden="true">+</span> New recipe
        </button>
      </div>

      {error && (
        <ErrorState
          variant="inline"
          title="That didn't work"
          error={error}
          onDismiss={() => setError(null)}
        />
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="border border-[var(--border)] rounded-xl p-5 mb-8 bg-[var(--card)]"
          aria-label={form.id ? 'Edit recipe' : 'New recipe'}
        >
          <h2 className="font-semibold mb-3">{form.id ? 'Edit recipe' : 'New recipe'}</h2>

          <div className="grid gap-3 sm:grid-cols-2 mb-3">
            <label className="text-sm sm:col-span-2">
              <span className="block text-[var(--muted-foreground)] mb-1">Title</span>
              <input
                autoFocus
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
                placeholder="Chicken curry"
              />
            </label>
            <label className="text-sm">
              <span className="block text-[var(--muted-foreground)] mb-1">Servings</span>
              <input
                type="number"
                min={1}
                value={form.servings}
                onChange={(e) => setForm({ ...form, servings: e.target.value })}
                className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm">
                <span className="block text-[var(--muted-foreground)] mb-1">Prep (min)</span>
                <input
                  type="number"
                  min={0}
                  value={form.prep}
                  onChange={(e) => setForm({ ...form, prep: e.target.value })}
                  className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="block text-[var(--muted-foreground)] mb-1">Cook (min)</span>
                <input
                  type="number"
                  min={0}
                  value={form.cook}
                  onChange={(e) => setForm({ ...form, cook: e.target.value })}
                  className="w-full border border-[var(--border)] rounded-lg px-3 py-2"
                />
              </label>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="block text-[var(--muted-foreground)] mb-1">
                Ingredients (one per line)
              </span>
              <textarea
                rows={8}
                value={form.ingredients}
                onChange={(e) => setForm({ ...form, ingredients: e.target.value })}
                className="w-full border border-[var(--border)] rounded-lg px-3 py-2 font-mono text-xs"
                placeholder={'1 cup rice\n200 g chicken\n1 tbsp olive oil'}
              />
            </label>
            <label className="text-sm">
              <span className="block text-[var(--muted-foreground)] mb-1">
                Instructions (one per line)
              </span>
              <textarea
                rows={8}
                value={form.instructions}
                onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                className="w-full border border-[var(--border)] rounded-lg px-3 py-2 font-mono text-xs"
                placeholder={'Cook the rice\nFry the chicken\nCombine'}
              />
            </label>
          </div>

          <div className="flex gap-2 mt-4">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)] disabled:opacity-50"
            >
              {saving ? 'Saving…' : form.id ? 'Save changes' : 'Add recipe'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 border border-[var(--border)] rounded-lg text-sm hover:bg-[var(--muted)]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <RecipesSkeleton />
      ) : loadError ? (
        <ErrorState
          title="We couldn't load your recipes"
          error={loadError}
          onRetry={load}
          hint="Your recipes are safe — this is only the library on screen."
        />
      ) : recipes.length === 0 ? (
        <EmptyState
          icon="🍲"
          title="Your recipe library is empty"
          description="Recipes are the building blocks of a plan: add the ones you cook, then drop them into breakfast, lunch and dinner slots."
          action={{ label: '+ Add your first recipe', onClick: startCreate }}
        />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {recipes.map((recipe) => (
            <li
              key={recipe.id}
              className="border border-[var(--border)] rounded-lg p-4 bg-[var(--card)]"
            >
              <div className="flex justify-between items-start gap-2">
                <h2 className="font-semibold">{recipe.title}</h2>
                <span className="text-xs text-[var(--muted-foreground)] whitespace-nowrap">
                  {recipe.servings ? `${recipe.servings} servings` : 'servings n/a'}
                </span>
              </div>

              <p className="text-xs text-[var(--muted-foreground)] mt-1">
                {recipe.ingredients?.length ?? 0} ingredients · {recipe.instructions?.length ?? 0}{' '}
                steps
              </p>

              {recipe.ingredients && recipe.ingredients.length > 0 && (
                <ul className="mt-2 text-xs text-[var(--muted-foreground)] list-disc pl-4 space-y-0.5 max-h-24 overflow-y-auto">
                  {recipe.ingredients.slice(0, 8).map((ing, i) => (
                    <li key={i}>{ing}</li>
                  ))}
                </ul>
              )}

              <div className="flex gap-3 mt-3 text-xs">
                <button
                  onClick={() => startEdit(recipe)}
                  aria-label={`Edit ${recipe.title}`}
                  className="text-[var(--primary)]"
                >
                  Edit
                </button>
                <button
                  onClick={() => handleDelete(recipe)}
                  aria-label={`Delete ${recipe.title}`}
                  className="text-[var(--error-text)]"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
