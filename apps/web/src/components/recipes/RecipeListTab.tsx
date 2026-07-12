'use client';

import { RecipeCard } from '@/components/recipes/RecipeCard';
import { useAppStore } from '@/stores/app-store';
import { api } from '@/lib/api';
import type { ParsedRecipe } from '@rationo/shared';

interface RecipeListTabProps {
  session: {
    id: string;
    context: any;
  };
}

export function RecipeListTab({ session }: RecipeListTabProps) {
  const { removeRecipe, addRecipe, rejectRecipeFeedback } = useAppStore();
  const context = session.context;
  const recipes: ParsedRecipe[] = Object.values(context?.recipes ?? {});

  const handleValidate = async (id: string) => {
    const recipe = recipes.find((r) => r.id === id);
    if (!recipe) return;

    const res = await api.validateRecipe({
      recipeId: id,
      ingredients: recipe.ingredients,
      servings: recipe.servings,
      claimedNutrition: {
        calories: recipe.calories,
        protein: parseFloat(recipe.protein),
        fat: parseFloat(recipe.fat),
        carbs: parseFloat(recipe.carbs),
      },
    });

    if (res.success && res.data) {
      const result = res.data as any;
      addRecipe({
        ...recipe,
        nutritionValidated: {
          calories: result.nutrition?.calories?.actual ?? 0,
          protein: result.nutrition?.protein?.actual ?? 0,
          fat: result.nutrition?.fat?.actual ?? 0,
          carbs: result.nutrition?.carbs?.actual ?? 0,
          fiber: result.nutrition?.fiber?.actual ?? 0,
          sugar: result.nutrition?.sugar?.actual ?? 0,
          sodium: result.nutrition?.sodium?.actual ?? 0,
          source: result.source ?? 'usda',
          confidence: result.confidence ?? 'low',
        },
        status: result.status === 'success' ? 'validated' as const : 'failed' as const,
      });
    }
  };

  const handleAddToPlan = (_id: string) => {
    // Triggers the planning phase — user will ask AI to build a plan
    useAppStore.getState().startPlanning();
  };

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold">Recipes</h2>
        <p className="text-sm text-[var(--muted-foreground)]">
          {recipes.length} recipe{recipes.length !== 1 ? 's' : ''} in this session
        </p>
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