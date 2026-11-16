import { describe, it, expect } from 'vitest';

describe('@rationo/database schema', () => {
  it('exports all expected tables', async () => {
    const mod = await import('../schema');
    expect(mod.users).toBeDefined();
    expect(mod.userProfiles).toBeDefined();
    expect(mod.userLlmConfigs).toBeDefined();
    expect(mod.chatSessions).toBeDefined();
    expect(mod.chatMessages).toBeDefined();
    expect(mod.recipes).toBeDefined();
    expect(mod.mealPlans).toBeDefined();
    expect(mod.mealPlanItems).toBeDefined();
    expect(mod.nutritionCache).toBeDefined();
    expect(mod.recipeCache).toBeDefined();
    expect(mod.shoppingListItems).toBeDefined();
    const tableNames = Object.keys(mod).filter(
      (k) => k !== 'getDb' && k !== 'closeDb' && k !== 'runMigration',
    );
    expect(tableNames).toHaveLength(11);
  });

  it('recipes table is owned by a user', async () => {
    const { recipes } = await import('../schema');
    expect(Object.keys(recipes)).toContain('userId');
  });

  it('shopping list items belong to a meal plan', async () => {
    const { shoppingListItems } = await import('../schema');
    const columns = Object.keys(shoppingListItems);
    expect(columns).toContain('mealPlanId');
    expect(columns).toContain('checked');
    expect(columns).toContain('category');
  });

  it('users table has expected columns', async () => {
    const { users } = await import('../schema');
    const columns = Object.keys(users);
    expect(columns).toContain('id');
    expect(columns).toContain('email');
    expect(columns).toContain('name');
    expect(columns).toContain('clerkId');
    expect(columns).toContain('createdAt');
    expect(columns).toContain('updatedAt');
  });

  it('userProfiles table has dietary columns', async () => {
    const { userProfiles } = await import('../schema');
    const columns = Object.keys(userProfiles);
    expect(columns).toContain('dietaryRestrictions');
    expect(columns).toContain('allergies');
    expect(columns).toContain('dislikedIngredients');
    expect(columns).toContain('preferredCuisines');
    expect(columns).toContain('dailyCalorieTarget');
    expect(columns).toContain('proteinPct');
    expect(columns).toContain('fatPct');
    expect(columns).toContain('carbPct');
    expect(columns).toContain('mealsPerDay');
  });

  it('userLlmConfigs table has encryption columns', async () => {
    const { userLlmConfigs } = await import('../schema');
    const columns = Object.keys(userLlmConfigs);
    expect(columns).toContain('apiKeyEncrypted');
    expect(columns).toContain('apiKeyNonce');
    expect(columns).toContain('apiKeyTag');
    expect(columns).toContain('baseUrl');
    expect(columns).toContain('modelName');
  });

  it('chatSessions table has context column', async () => {
    const { chatSessions } = await import('../schema');
    const columns = Object.keys(chatSessions);
    expect(columns).toContain('context');
    expect(columns).toContain('status');
    expect(columns).toContain('llmConfigId');
    expect(columns).toContain('planStartDate');
    expect(columns).toContain('planEndDate');
    expect(columns).toContain('metadata');
  });

  it('mealPlanItems table has slot and serving columns', async () => {
    const { mealPlanItems } = await import('../schema');
    const columns = Object.keys(mealPlanItems);
    expect(columns).toContain('mealSlot');
    expect(columns).toContain('servingsPlanned');
    expect(columns).toContain('recipeId');
    expect(columns).toContain('date');
    expect(columns).toContain('notes');
  });

  it('exports functions from index', async () => {
    const index = await import('../index');
    expect(index.getDb).toBeDefined();
    expect(index.runMigration).toBeDefined();
    expect(index.closeDb).toBeDefined();

    // Schema re-exports
    expect(index.users).toBeDefined();
    expect(index.recipes).toBeDefined();
    expect(index.mealPlans).toBeDefined();
  });

  it('recipes table has nutrition columns', async () => {
    const { recipes } = await import('../schema');
    const columns = Object.keys(recipes);
    expect(columns).toContain('nutritionClaimed');
    expect(columns).toContain('nutritionValidated');
    expect(columns).toContain('sourceType');
    expect(columns).toContain('isLlmGenerated');
    expect(columns).toContain('ingredients');
    expect(columns).toContain('instructions');
  });

  it('cache tables have expiry logic', async () => {
    const { nutritionCache, recipeCache } = await import('../schema');
    expect(Object.keys(nutritionCache)).toContain('expiresAt');
    expect(Object.keys(nutritionCache)).toContain('cacheKey');
    expect(Object.keys(recipeCache)).toContain('expiresAt');
    expect(Object.keys(recipeCache)).toContain('cacheType');
  });
});
