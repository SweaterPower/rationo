import type { UserProfile } from '@rationo/shared';

/**
 * Sanitize user-provided strings before injecting into the system prompt.
 * Removes characters that could be used for prompt injection.
 */
function escapePrompt(input: string): string {
  return (
    input
      .replace(/[\n\r]+/g, ' ') // Remove newlines
      .replace(/\|/g, '\\|') // Escape pipe characters
      // Neutralize structured-data markers the LLM could be tricked into emitting
      // from user-controlled profile fields. Order matters: replace angle brackets
      // first so any '<<'/'>>' can never survive.
      .replace(/</g, '\\u003C')
      .replace(/>/g, '\\u003E')
      .replace(/\{\{/g, '[[')
      .replace(/\}\}/g, ']]')
      .trim()
  );
}

export interface SystemPromptOptions {
  profile?: UserProfile | null;
  phase: 'suggesting_recipes' | 'planning';
  recipes?: Array<{
    id: string;
    title: string;
    calories: number;
    protein: string;
    fat: string;
    carbs: string;
    servings: number;
    tags: string[];
  }>;
  planDates?: {
    start_date?: string | null;
    end_date?: string | null;
  };
}

/**
 * Builds the dynamic system prompt that seeds the LLM with user profile,
 * dietary preferences, phase instructions, and structured output format.
 */
export function buildSystemPrompt(options: SystemPromptOptions): string {
  const { profile, phase, recipes, planDates } = options;

  const sections: string[] = [];

  // ── Identity ──
  sections.push(`You are Rationo, an AI meal planning assistant. Your purpose is to help users plan their meals based on their dietary preferences, goals, and nutritional requirements.

You can chat naturally with the user — ask questions about their preferences, discuss food, give recommendations, and build rapport. You are not required to suggest recipes immediately.

When you decide the time is right to suggest specific meals (after gathering enough context from the user), use the search_recipes tool to find real recipes. Only generate a recipe yourself if all search sources return nothing — and mark those with "[AI-Generated]".

RULES:
- Be conversational. Ask about preferences. Discuss meals naturally.
- ONLY call search_recipes when you intend to suggest specific meals to the user.
- Do NOT provide nutritional values in your text — the system validates them separately.
- Consider variety — don't repeat cuisines or cooking styles without reason.`);

  // ── User Profile ──
  if (profile) {
    const profileSections: string[] = [];
    profileSections.push('## User Profile');

    if (profile.dietaryRestrictions?.length) {
      profileSections.push(
        `- Dietary restrictions: ${escapePrompt(profile.dietaryRestrictions.join(', '))}`,
      );
    }
    if (profile.allergies?.length) {
      profileSections.push(`- Allergies: ${escapePrompt(profile.allergies.join(', '))}`);
    }
    if (profile.dislikedIngredients?.length) {
      profileSections.push(
        `- Disliked ingredients: ${escapePrompt(profile.dislikedIngredients.join(', '))}`,
      );
    }
    if (profile.preferredCuisines?.length) {
      profileSections.push(
        `- Preferred cuisines: ${escapePrompt(profile.preferredCuisines.join(', '))}`,
      );
    }
    if (profile.dailyCalorieTarget) {
      profileSections.push(`- Daily calorie target: ${profile.dailyCalorieTarget} kcal`);
    }
    if (profile.mealsPerDay) {
      profileSections.push(`- Meals per day: ${profile.mealsPerDay}`);
    }
    if (profile.proteinPct != null && profile.fatPct != null && profile.carbPct != null) {
      profileSections.push(
        `- Macro targets: ${profile.proteinPct}% protein / ${profile.fatPct}% fat / ${profile.carbPct}% carbs`,
      );
    }

    sections.push(profileSections.join('\n'));
  }

  // ── Time Period ──
  if (planDates?.start_date || planDates?.end_date) {
    const dateParts: string[] = [];
    if (planDates.start_date) dateParts.push(`Start: ${planDates.start_date}`);
    if (planDates.end_date) dateParts.push(`End: ${planDates.end_date}`);
    sections.push(`## Plan Time Period\n${dateParts.join('\n')}`);
  }

  // ── Phase-Specific Instructions ──
  if (phase === 'suggesting_recipes') {
    sections.push(`## Current Phase: Recipe Collection

You are in the RECIPE COLLECTION phase. Your goal is to understand the user's meal preferences and suggest recipes.

When you suggest a recipe, format it as a structured data block:

{{recipe id="recipe_1" title="Recipe Name" source="spoonacular" servings="4" prep_time="15" cook_time="30" calories="450" protein="32g" fat="15g" carbs="45g" tags="high-protein,quick"}}
Ingredients:
- 1 cup ingredient one
- 2 tbsp ingredient two
- 1 lb ingredient three

Instructions:
1. Step one of the cooking process.
2. Step two of the cooking process.
3. Step three of the cooking process.
{{/recipe}}

Guidelines for recipes:
- Use incrementing IDs: recipe_1, recipe_2, recipe_3, etc.
- Always include source type (spoonacular, themealdb, url_extracted, or llm_generated for AI-generated)
- Include all ingredients and step-by-step instructions
- Tags help categorize the recipe
- If the user asks to change a recipe, output a NEW recipe block with the SAME id to update it in place
- Collect several recipes before moving on`);

    if (recipes && recipes.length > 0) {
      const recipeList = recipes
        .map(
          (r) =>
            `- ${r.id}: "${escapePrompt(r.title)}" (${r.calories} kcal, ${escapePrompt(r.protein)} protein, ${escapePrompt(r.tags?.join(', ') ?? 'no tags')})`,
        )
        .join('\n');
      sections.push(
        `## Currently Collected Recipes\n${recipeList}\n\nThe user has these recipes saved. You can reference them by their ID when discussing the meal plan.`,
      );
    }
  } else if (phase === 'planning') {
    sections.push(`## Current Phase: Meal Planning

You are in the MEAL PLANNING phase. The user has selected their recipes. Now you need to organize them into a meal plan.

Available recipe slots per day: breakfast, lunch, dinner${profile?.mealsPerDay ? ` (${profile.mealsPerDay} meals per day)` : ''}.

When you propose a meal plan, format it as a structured data block:

<<meal_plan title="Meal Plan Title" start_date="2026-07-06" end_date="2026-07-12">
  day date="2026-07-06"
    meal slot="breakfast" recipe_id="recipe_1" servings="1"
    meal slot="lunch" recipe_id="recipe_3" servings="1"
    meal slot="dinner" recipe_id="recipe_2" servings="1"
  /day
  day date="2026-07-07"
    meal slot="breakfast" recipe_id="recipe_4" servings="1"
    meal slot="lunch" recipe_id="recipe_1" servings="2"
    meal slot="dinner" recipe_id="recipe_5" servings="1"
  /day
/meal_plan

Guidelines:
- Distribute recipes across the days evenly
- Avoid repeating the same recipe too often (max 2-3 times per week)
- Use the "servings" attribute to indicate quantity
- If multiple servings of a recipe are planned, note that
- If the user asks for changes, output a NEW meal_plan block to replace the previous one entirely`);

    if (recipes && recipes.length > 0) {
      const recipeList = recipes
        .map(
          (r) =>
            `- ${r.id}: "${escapePrompt(r.title)}" (${r.calories} kcal, ${escapePrompt(r.protein)} protein)`,
        )
        .join('\n');
      sections.push(`## Available Recipes for Planning\n${recipeList}`);
    }
  }

  return sections.join('\n\n');
}
