import { describe, it, expect } from 'vitest';

describe('structured-data parser', () => {
  it('parses a single recipe block', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `Here's a great recipe:

{{recipe id="recipe_1" title="Chicken Pasta" source="spoonacular" servings="4" prep_time="15" cook_time="25" calories="450" protein="32g" fat="15g" carbs="45g" tags="high-protein,quick"}}
Ingredients:
- 2 cups pasta
- 1 lb chicken breast
- 1 tbsp olive oil

Instructions:
1. Boil pasta according to package directions.
2. Season and cook chicken in olive oil.
3. Combine and serve.
{{/recipe}}`;

    const result = parseStructuredData(text);
    expect(result.recipes).toHaveLength(1);
    const recipe = result.recipes[0]!;
    expect(recipe.id).toBe('recipe_1');
    expect(recipe.title).toBe('Chicken Pasta');
    expect(recipe.source).toBe('spoonacular');
    expect(recipe.servings).toBe(4);
    expect(recipe.calories).toBe(450);
    expect(recipe.protein).toBe('32g');
    expect(recipe.ingredients).toHaveLength(3);
    expect(recipe.ingredients[0]).toBe('2 cups pasta');
    expect(recipe.instructions).toHaveLength(3);
    expect(recipe.tags).toContain('high-protein');
    expect(recipe.tags).toContain('quick');
  });

  it('parses multiple recipe blocks', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `First recipe:
{{recipe id="recipe_1" title="Recipe 1" source="spoonacular" servings="2" prep_time="5" cook_time="10" calories="200" protein="10g" fat="5g" carbs="30g" tags=""}}
Ingredients:
- 1 cup rice
{{/recipe}}

Second recipe:
{{recipe id="recipe_2" title="Recipe 2" source="themealdb" servings="4" prep_time="10" cook_time="20" calories="350" protein="25g" fat="10g" carbs="40g" tags="hearty"}}
Ingredients:
- 2 cups beans
{{/recipe}}`;

    const result = parseStructuredData(text);
    expect(result.recipes).toHaveLength(2);
    expect(result.recipes[0]!.id).toBe('recipe_1');
    expect(result.recipes[1]!.id).toBe('recipe_2');
    expect(result.recipes[0]!.source).toBe('spoonacular');
    expect(result.recipes[1]!.source).toBe('themealdb');
  });

  it('parses a meal plan block', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `Here's your plan:

<<meal_plan title="Weekly Plan" start_date="2026-07-06" end_date="2026-07-12">
  day date="2026-07-06"
    meal slot="breakfast" recipe_id="recipe_1" servings="1"
    meal slot="lunch" recipe_id="recipe_2" servings="1"
    meal slot="dinner" recipe_id="recipe_3" servings="1"
  /day
  day date="2026-07-07"
    meal slot="breakfast" recipe_id="recipe_4" servings="2"
    meal slot="lunch" recipe_id="recipe_1" servings="1"
  /day
/meal_plan>`;

    const result = parseStructuredData(text);
    expect(result.mealPlans).toHaveLength(1);
    const plan = result.mealPlans[0]!;
    expect(plan.title).toBe('Weekly Plan');
    expect(plan.start_date).toBe('2026-07-06');
    expect(plan.end_date).toBe('2026-07-12');
    expect(plan.days).toHaveLength(2);
    expect(plan.days[0]!.meals).toHaveLength(3);
    expect(plan.days[1]!.meals).toHaveLength(2);
    expect(plan.days[0]!.meals[0]!.slot).toBe('breakfast');
    expect(plan.days[0]!.meals[0]!.recipe_id).toBe('recipe_1');
  });

  it('strips structured data blocks from text', async () => {
    const { stripStructuredData } = await import('../utils/structured-data');
    const text = `Some intro text.

{{recipe id="recipe_1" title="Test" source="spoonacular" servings="2" prep_time="5" cook_time="10" calories="200" protein="10g" fat="5g" carbs="30g" tags=""}}
Ingredients:
- 1 cup rice
{{/recipe}}

Some more text.`;

    const stripped = stripStructuredData(text);
    expect(stripped).toContain('Some intro text');
    expect(stripped).toContain('Some more text');
    expect(stripped).not.toContain('{{recipe');
    expect(stripped).not.toContain('{{/recipe}}');
    expect(stripped).not.toContain('1 cup rice');
  });

  it('strips meal plan blocks from text', async () => {
    const { stripStructuredData } = await import('../utils/structured-data');
    const text = `Here is your plan.

<<meal_plan title="Plan" start_date="2026-07-06" end_date="2026-07-06">
  day date="2026-07-06"
    meal slot="breakfast" recipe_id="recipe_1" servings="1"
  /day
/meal_plan>

Let me know if you'd like changes.`;

    const stripped = stripStructuredData(text);
    expect(stripped).toContain('Here is your plan');
    expect(stripped).toContain('Let me know');
    expect(stripped).not.toContain('meal_plan');
    expect(stripped).not.toContain('breakfast');
  });

  it('returns empty arrays for text with no structured data', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const result = parseStructuredData('Just a plain text message with no blocks.');
    expect(result.recipes).toHaveLength(0);
    expect(result.mealPlans).toHaveLength(0);
  });

  it('handles llm_generated source type', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `{{recipe id="recipe_1" title="AI Recipe" source="llm_generated" servings="2" prep_time="10" cook_time="20" calories="300" protein="15g" fat="8g" carbs="35g" tags=""}}
Ingredients:
- 1 cup oats
{{/recipe}}`;
    const result = parseStructuredData(text);
    expect(result.recipes[0]!.source).toBe('llm_generated');
  });

  it('supports source_id and source_url attributes', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `{{recipe id="recipe_1" title="Test" source="spoonacular" source_id="12345" source_url="https://example.com/recipe" servings="4" prep_time="10" cook_time="20" calories="300" protein="20g" fat="10g" carbs="30g" tags=""}}
Ingredients:
- 1 cup rice
{{/recipe}}`;
    const result = parseStructuredData(text);
    expect(result.recipes[0]!.source_id).toBe('12345');
    expect(result.recipes[0]!.source_url).toBe('https://example.com/recipe');
  });

  it('tolerates single quotes and irregular whitespace', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `{{ recipe id='recipe_1'  title='Tolerant Dish' source='themealdb' servings='2'
      prep_time='5' cook_time='10' calories='210' protein='9g' fat='6g' carbs='28g' tags='quick, easy' }}
Ingredients:
- 1 cup rice
Instructions:
1. Cook it
{{ / recipe }}`;

    const result = parseStructuredData(text);
    expect(result.recipes).toHaveLength(1);
    expect(result.recipes[0]!.id).toBe('recipe_1');
    expect(result.recipes[0]!.title).toBe('Tolerant Dish');
    expect(result.recipes[0]!.tags).toEqual(['quick', 'easy']);
  });

  it('parses reordered meal attributes and angle-bracket day tags', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `<<meal_plan title="Plan" start_date="2026-07-06" end_date="2026-07-06">
  <day date="2026-07-06">
    <meal recipe_id="recipe_2" slot="lunch" servings="2" />
    meal slot="dinner" recipe_id="recipe_3"
  </day>
/meal_plan>`;

    const result = parseStructuredData(text);
    expect(result.mealPlans).toHaveLength(1);
    const day = result.mealPlans[0]!.days[0]!;
    expect(day.meals).toHaveLength(2);
    expect(day.meals[0]).toMatchObject({ slot: 'lunch', recipe_id: 'recipe_2', servings: 2 });
    expect(day.meals[1]).toMatchObject({ slot: 'dinner', recipe_id: 'recipe_3', servings: 1 });
  });

  it('salvages an unterminated recipe block', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `Sure, here you go:

{{recipe id="recipe_1" title="Truncated" source="llm_generated" servings="2" calories="300"}}
Ingredients:
- 1 cup oats
Instructions:
1. Mix`;

    const result = parseStructuredData(text);
    expect(result.recipes).toHaveLength(1);
    expect(result.recipes[0]!.title).toBe('Truncated');
  });

  it('parses star bullets and 1) style instructions', async () => {
    const { parseStructuredData } = await import('../utils/structured-data');
    const text = `{{recipe id="recipe_1" title="Bullets" source="llm_generated" servings="2" calories="200"}}
Ingredients:
* 1 cup flour
* 2 eggs
Instructions:
1) Mix
2) Bake
{{/recipe}}`;

    const result = parseStructuredData(text);
    expect(result.recipes[0]!.ingredients).toEqual(['1 cup flour', '2 eggs']);
    expect(result.recipes[0]!.instructions).toEqual(['Mix', 'Bake']);
  });

  it('strips an unterminated recipe block tail', async () => {
    const { stripStructuredData } = await import('../utils/structured-data');
    const text = `Intro text.

{{recipe id="recipe_1" title="X"
Ingredients:
- 1 cup oats`;
    const stripped = stripStructuredData(text);
    expect(stripped).toContain('Intro text');
    expect(stripped).not.toContain('{{recipe');
  });
});
