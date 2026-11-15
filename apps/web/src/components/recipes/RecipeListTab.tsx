'use client';

import { RecipeCard } from '@/components/recipes/RecipeCard';
import { useAppStore, toValidatedRecipe } from '@/stores/app-store';
import { api } from '@/lib/api';
import type { ParsedRecipe } from '@rationo/shared';

interface RecipeListTabProps {
  session: {
    id: string;
    context: any;
  };
}

export function RecipeListTab({ session }: RecipeListTabProps) {
  const { removeRecipe, addRecipe, rejectRecipeFeedback, validateAllRecipes, validating } =
    useAppStore();
  const context = session.context;
  const recipes: ParsedRecipe[] = Object.values(context?.recipes ?? {});
  const pendingCount = recipes.filter(
    (r) => r.status !== 'validated' && r.status !== 'failed',
  ).length;

  const handleValidate = async (id: string) => {
    const recipe = recipes.find((r) => r.id === id);
    if (!recipe) return;

    const res = await api.validateRecipe({
      recipeId: id,
      ingredients: recipe.ingredients,
      servings: recipe.servings,
      claimedNutrition: {
        calories: recipe.calories,
        protein: parseFloat(recipe.protein) || 0,
        fat: parseFloat(recipe.fat) || 0,
        carbs: parseFloat(recipe.carbs) || 0,
      },
    });

    if (res.success && res.data) {
      addRecipe(toValidatedRecipe(recipe, res.data));
    }
  };

  const handleAddToPlan = (_id: string) => {
    // Triggers the planning phase — user will ask AI to build a plan
    useAppStore.getState().startPlanning();
  };

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Recipes</h2>
          <p className="text-sm text-[var(--muted-foreground)]">
            {recipes.length} recipe{recipes.length !== 1 ? 's' : ''} in this session
          </p>
        </div>
        {pendingCount > 0 && (
          <button
            onClick={() => validateAllRecipes()}
            disabled={validating}
            className="text-xs px-3 py-1.5 rounded bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap"
          >
            {validating ? 'Validating…' : `Validate All (${pendingCount})`}
          </button>
        )}
      </div>

      {recipes.length === 0 ? (
        <div className="text-center text-[var(--muted-foreground)] mt-20">
          <p>No recipes yet</p>
          <p className="text-sm mt-1">Chat with the AI to discover recipes</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {recipes.map((recipe) => (
            <RecipeCard
              key={recipe.id}
              recipe={recipe}
              onValidate={recipe.status === 'pending' ? handleValidate : undefined}
              onAddToPlan={handleAddToPlan}
              onRemove={() => removeRecipe(recipe.id)}
              onReject={(id, reason) => rejectRecipeFeedback(id, reason)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
