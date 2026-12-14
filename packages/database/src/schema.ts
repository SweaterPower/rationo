import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  timestamp,
  jsonb,
  boolean,
  date,
  numeric,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// ── Users ──────────────────────────────────────────────────────────────────
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  name: varchar('name', { length: 255 }),
  clerkId: varchar('clerk_id', { length: 255 }).unique(),
  /**
   * scrypt password hash for the self-hosted login mode (R-7.2).
   * Null means "no password set" — such a user cannot log in by password.
   * Format: `scrypt$N$r$p$salt$hash` (see `apps/api/src/services/password.ts`).
   */
  passwordHash: text('password_hash'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// ── User Profiles ──────────────────────────────────────────────────────────
export const userProfiles = pgTable('user_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' })
    .unique(),
  dietaryRestrictions: text('dietary_restrictions')
    .array()
    .default(sql`'{}'::text[]`),
  allergies: text('allergies')
    .array()
    .default(sql`'{}'::text[]`),
  dislikedIngredients: text('disliked_ingredients')
    .array()
    .default(sql`'{}'::text[]`),
  preferredCuisines: text('preferred_cuisines')
    .array()
    .default(sql`'{}'::text[]`),
  dailyCalorieTarget: integer('daily_calorie_target'),
  proteinPct: numeric('protein_pct', { precision: 5, scale: 2 }),
  fatPct: numeric('fat_pct', { precision: 5, scale: 2 }),
  carbPct: numeric('carb_pct', { precision: 5, scale: 2 }),
  mealsPerDay: integer('meals_per_day').default(3),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// ── Recipes ────────────────────────────────────────────────────────────────
// A recipe belongs to a user; it is created by hand or imported. Owner-scoped
// recipes keep the planner self-contained, with no external service involved.
export const recipes = pgTable(
  'recipes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    sourceId: varchar('source_id', { length: 255 }),
    sourceType: varchar('source_type', { length: 50 }).notNull(),
    sourceUrl: text('source_url'),
    title: varchar('title', { length: 500 }).notNull(),
    imageUrl: text('image_url'),
    servings: integer('servings'),
    prepTimeMinutes: integer('prep_time_minutes'),
    cookTimeMinutes: integer('cook_time_minutes'),
    ingredients: jsonb('ingredients').default([]),
    instructions: text('instructions')
      .array()
      .default(sql`'{}'::text[]`),
    cuisine: text('cuisine')
      .array()
      .default(sql`'{}'::text[]`),
    dietLabels: text('diet_labels')
      .array()
      .default(sql`'{}'::text[]`),
    nutritionClaimed: jsonb('nutrition_claimed'),
    nutritionValidated: jsonb('nutrition_validated'),
    version: integer('version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    userIdIdx: index('idx_recipes_user_id').on(table.userId),
  }),
);

// ── Meal Plans ─────────────────────────────────────────────────────────────
export const mealPlans = pgTable(
  'meal_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    status: varchar('status', { length: 20 }).default('active'),
    dailyNutritionTotals: jsonb('daily_nutrition_totals'),
    totalNutrition: jsonb('total_nutrition'),
    version: integer('version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    userIdIdx: index('idx_meal_plans_user_id').on(table.userId),
  }),
);

// ── Meal Plan Items ────────────────────────────────────────────────────────
export const mealPlanItems = pgTable(
  'meal_plan_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    mealPlanId: uuid('meal_plan_id')
      .notNull()
      .references(() => mealPlans.id, { onDelete: 'cascade' }),
    recipeId: uuid('recipe_id')
      .notNull()
      .references(() => recipes.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    mealSlot: varchar('meal_slot', { length: 20 }).notNull(),
    servingsPlanned: integer('servings_planned').default(1),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    mealPlanIdIdx: index('idx_meal_plan_items_meal_plan_id').on(table.mealPlanId),
    recipeIdIdx: index('idx_meal_plan_items_recipe_id').on(table.recipeId),
    // One live meal per (plan, day, slot). Partial index so a soft-deleted item
    // frees its cell for a replacement without resurrecting history.
    cellUnique: uniqueIndex('uq_meal_plan_items_cell')
      .on(table.mealPlanId, table.date, table.mealSlot)
      .where(sql`deleted_at IS NULL`),
  }),
);

// ── Shopping List Items ────────────────────────────────────────────────────
// Derived from a meal plan's ingredients. Regenerating a list preserves the
// `checked` state of items whose (normalized name, unit) key is unchanged.
export const shoppingListItems = pgTable(
  'shopping_list_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    mealPlanId: uuid('meal_plan_id')
      .notNull()
      .references(() => mealPlans.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    quantity: numeric('quantity', { precision: 10, scale: 2 }),
    unit: varchar('unit', { length: 50 }),
    category: varchar('category', { length: 50 }).default('other').notNull(),
    checked: boolean('checked').default(false).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    mealPlanIdIdx: index('idx_shopping_list_items_meal_plan_id').on(table.mealPlanId),
  }),
);

// ── Nutrition Cache ────────────────────────────────────────────────────────
export const nutritionCache = pgTable('nutrition_cache', {
  id: uuid('id').defaultRandom().primaryKey(),
  cacheKey: varchar('cache_key', { length: 255 }).notNull().unique(),
  ingredientName: varchar('ingredient_name', { length: 255 }).notNull(),
  quantity: numeric('quantity', { precision: 10, scale: 2 }),
  unit: varchar('unit', { length: 50 }),
  nutritionData: jsonb('nutrition_data'),
  source: varchar('source', { length: 20 }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ── Recipe Cache ───────────────────────────────────────────────────────────
export const recipeCache = pgTable('recipe_cache', {
  id: uuid('id').defaultRandom().primaryKey(),
  cacheKey: varchar('cache_key', { length: 255 }).notNull().unique(),
  cacheType: varchar('cache_type', { length: 20 }).notNull(),
  responseData: jsonb('response_data'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ── Entity Changes (audit trail) ───────────────────────────────────────────
// One row per planner mutation, written by an API middleware (not a DB
// trigger) so the actor context is preserved (docs/llm-agent-contract.md §8).
// `before` is NULL for creates, `after` is NULL for deletes.
export const entityChanges = pgTable(
  'entity_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    entityType: varchar('entity_type', { length: 50 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    action: varchar('action', { length: 20 }).notNull(),
    actor: varchar('actor', { length: 100 }).notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    entityIdx: index('idx_entity_changes_entity').on(table.entityType, table.entityId),
  }),
);
