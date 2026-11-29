import { getDb } from '@rationo/database';
import {
  userProfiles,
  userLlmConfigs,
  chatSessions,
  recipes,
  mealPlans,
  mealPlanItems,
  chatMessages,
  users,
} from '@rationo/database';
import { eq, desc, and, isNull } from 'drizzle-orm';
import type { UserProfile, ParsedRecipe } from '@rationo/shared';
import { logger } from '../middleware/logger.js';

/**
 * Thrown when a meal plan cannot be finalized because none of its meals
 * reference a recipe that exists in the session context.
 */
export class FinalizePlanError extends Error {
  constructor(
    message: string,
    public readonly skipped: string[] = [],
  ) {
    super(message);
    this.name = 'FinalizePlanError';
  }
}

export class UserService {
  /**
   * Ensure a user row exists for the given id. Dev mode trusts the X-User-Id
   * header and users are not created through sign-up, so a first request from
   * an unknown id would otherwise violate the FK on every write.
   */
  async ensureUser(userId: string, email?: string): Promise<void> {
    const db = getDb();
    await db
      .insert(users)
      .values({
        id: userId,
        email: email ?? `user-${userId}@local.rationo`,
        name: 'Local User',
      })
      .onConflictDoNothing();
  }
}

export class UserProfileService {
  async getProfile(userId: string) {
    const db = getDb();
    const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId));
    return profile ?? null;
  }

  async updateProfile(userId: string, data: Partial<UserProfile>) {
    const db = getDb();
    const existing = await this.getProfile(userId);

    if (!existing) {
      const [profile] = await db
        .insert(userProfiles)
        .values({ userId, ...data } as any)
        .returning();
      return profile;
    }

    const [profile] = await db
      .update(userProfiles)
      .set({ ...data, updatedAt: new Date() } as any)
      .where(eq(userProfiles.userId, userId))
      .returning();
    return profile;
  }
}

export class LlmConfigService {
  async getConfig(userId: string) {
    const db = getDb();
    const [config] = await db
      .select()
      .from(userLlmConfigs)
      .where(and(eq(userLlmConfigs.userId, userId), isNull(userLlmConfigs.deletedAt)));
    return config ?? null;
  }

  async upsertConfig(
    userId: string,
    data: {
      provider: string;
      baseUrl: string;
      apiKeyEncrypted: string;
      apiKeyNonce: string;
      apiKeyTag: string;
      modelName: string;
      maxTokens?: number;
      temperature?: number;
    },
  ) {
    const db = getDb();
    const existing = await this.getConfig(userId);

    if (!existing) {
      const [config] = await db
        .insert(userLlmConfigs)
        .values({ userId, ...data } as any)
        .returning();
      return config;
    }

    const [config] = await db
      .update(userLlmConfigs)
      .set({ ...data, updatedAt: new Date(), deletedAt: null } as any)
      .where(and(eq(userLlmConfigs.userId, userId), isNull(userLlmConfigs.deletedAt)))
      .returning();
    return config;
  }

  async deleteConfig(userId: string) {
    const db = getDb();
    await db
      .update(userLlmConfigs)
      .set({ deletedAt: new Date() })
      .where(and(eq(userLlmConfigs.userId, userId), isNull(userLlmConfigs.deletedAt)));
  }
}

export class ChatSessionService {
  async createSession(
    userId: string,
    data: {
      llmConfigId?: string;
      planStartDate?: string;
      planEndDate?: string;
    },
  ) {
    const db = getDb();
    const [session] = await db
      .insert(chatSessions)
      .values({
        userId,
        llmConfigId: data.llmConfigId ?? null,
        planStartDate: data.planStartDate ?? null,
        planEndDate: data.planEndDate ?? null,
        context: {
          phase: 'suggesting_recipes',
          recipeCounter: 0,
          recipes: {},
          tentativePlan: null,
          appliedPlan: null,
        },
        status: 'suggesting_recipes',
      } as any)
      .returning();
    return session;
  }

  async getSession(sessionId: string) {
    const db = getDb();
    const [session] = await db.select().from(chatSessions).where(eq(chatSessions.id, sessionId));
    return session ?? null;
  }

  async listSessions(userId: string) {
    const db = getDb();
    return db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.userId, userId))
      .orderBy(desc(chatSessions.createdAt));
  }

  async updateSession(sessionId: string, data: any) {
    const db = getDb();
    const [session] = await db
      .update(chatSessions)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(chatSessions.id, sessionId))
      .returning();
    return session;
  }

  async getMessages(sessionId: string) {
    const db = getDb();
    return db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.sessionId, sessionId))
      .orderBy(chatMessages.createdAt);
  }

  async addMessage(
    sessionId: string,
    data: {
      role: string;
      content?: string;
      toolCalls?: any;
    },
  ) {
    const db = getDb();
    const [message] = await db
      .insert(chatMessages)
      .values({
        sessionId,
        role: data.role,
        content: data.content ?? null,
        toolCalls: data.toolCalls ?? null,
      } as any)
      .returning();
    return message;
  }
}

export class MealPlanService {
  async createMealPlan(
    userId: string,
    sessionId: string,
    data: {
      title?: string;
      startDate: string;
      endDate: string;
      items?: Array<{
        recipeId: string;
        date: string;
        mealSlot: string;
        servingsPlanned?: number;
        notes?: string;
      }>;
    },
  ) {
    const db = getDb();
    const [plan] = await db
      .insert(mealPlans)
      .values({
        userId,
        chatSessionId: sessionId,
        title: data.title ?? null,
        startDate: data.startDate,
        endDate: data.endDate,
        status: 'active',
      } as any)
      .returning();

    if (data.items && data.items.length > 0) {
      await db.insert(mealPlanItems).values(
        data.items.map((item) => ({
          mealPlanId: plan!.id,
          recipeId: item.recipeId,
          date: item.date,
          mealSlot: item.mealSlot,
          servingsPlanned: item.servingsPlanned ?? 1,
          notes: item.notes ?? null,
        })) as any,
      );
    }

    return plan;
  }

  async getMealPlan(planId: string) {
    const db = getDb();
    const [plan] = await db
      .select()
      .from(mealPlans)
      .where(and(eq(mealPlans.id, planId), isNull(mealPlans.deletedAt)));
    return plan ?? null;
  }

  async getMealPlanWithItems(planId: string) {
    const db = getDb();
    const plan = await this.getMealPlan(planId);
    if (!plan) return null;

    const items = await db
      .select()
      .from(mealPlanItems)
      .where(and(eq(mealPlanItems.mealPlanId, planId), isNull(mealPlanItems.deletedAt)))
      .orderBy(mealPlanItems.date, mealPlanItems.mealSlot);

    return { ...plan, items };
  }

  async listMealPlans(userId: string) {
    const db = getDb();
    return db
      .select()
      .from(mealPlans)
      .where(and(eq(mealPlans.userId, userId), isNull(mealPlans.deletedAt)))
      .orderBy(desc(mealPlans.createdAt));
  }

  /**
   * Finalize a meal plan: persist recipes from session context, create the meal plan,
   * and archive the session — all in a single transaction.
   */
  async finalizePlan(
    userId: string,
    sessionId: string,
    plan: {
      start_date: string;
      end_date: string;
      days: Array<{
        date: string;
        meals: Array<{ recipe_id: string; slot: string; servings: number }>;
      }>;
    },
    sessionRecipes: Record<string, ParsedRecipe>,
  ) {
    const db = getDb();

    return db.transaction(async (tx) => {
      // ── Idempotency: if this session already produced a plan, don't create a second one. ──
      const [existingPlan] = await tx
        .select()
        .from(mealPlans)
        .where(and(eq(mealPlans.chatSessionId, sessionId), isNull(mealPlans.deletedAt)));
      if (existingPlan) {
        return { mealPlan: existingPlan, items: [], duplicate: true, skipped: [] as string[] };
      }

      // Build a mapping from session recipe IDs (e.g. "recipe_1") to DB UUIDs
      const recipeIdMap: Record<string, string> = {};

      for (const [sessionRecipeId, recipe] of Object.entries(sessionRecipes)) {
        const [inserted] = await tx
          .insert(recipes)
          .values({
            sourceId: recipe.source_id ?? sessionRecipeId,
            sourceType: recipe.source,
            sourceUrl: recipe.source_url ?? null,
            title: recipe.title,
            servings: recipe.servings,
            prepTimeMinutes: recipe.prep_time,
            cookTimeMinutes: recipe.cook_time,
            ingredients: recipe.ingredients,
            instructions: recipe.instructions,
            nutritionClaimed: {
              calories: recipe.calories,
              protein: recipe.protein,
              fat: recipe.fat,
              carbs: recipe.carbs,
            },
            nutritionValidated: recipe.nutritionValidated ?? null,
            isLlmGenerated: recipe.source === 'llm_generated',
          } as any)
          .returning({ id: recipes.id });

        recipeIdMap[sessionRecipeId] = inserted!.id;
      }

      // Choose per-recipe nutrition: validated (ground truth) > claimed
      // These are per-serving values stored on the recipe.
      const recipeNutrition: Record<
        string,
        {
          calories: number;
          protein: number;
          fat: number;
          carbs: number;
        } | null
      > = {};
      for (const [id, recipe] of Object.entries(sessionRecipes)) {
        if (recipe.nutritionValidated) {
          recipeNutrition[id] = {
            calories: recipe.nutritionValidated.calories,
            protein: recipe.nutritionValidated.protein,
            fat: recipe.nutritionValidated.fat,
            carbs: recipe.nutritionValidated.carbs,
          };
        } else {
          recipeNutrition[id] = {
            calories: recipe.calories,
            protein: parseFloat(recipe.protein ?? '0'),
            fat: parseFloat(recipe.fat ?? '0'),
            carbs: parseFloat(recipe.carbs ?? '0'),
          };
        }
      }

      // Build meal plan items with mapped recipe IDs
      const skipped: string[] = [];
      const mealPlanItemsData = (plan.days ?? [])
        .flatMap((day) =>
          day.meals
            .map((meal) => {
              const dbRecipeId = recipeIdMap[meal.recipe_id];
              if (!dbRecipeId) {
                logger.warn(
                  { sessionRecipeId: meal.recipe_id },
                  'Recipe not found in context during finalization — skipping',
                );
                skipped.push(meal.recipe_id);
                return null;
              }
              return {
                recipeId: dbRecipeId,
                sessionRecipeId: meal.recipe_id,
                date: day.date,
                mealSlot: meal.slot,
                servingsPlanned: meal.servings,
              };
            })
            .flat(),
        )
        .filter(Boolean) as Array<{
        recipeId: string;
        sessionRecipeId: string;
        date: string;
        mealSlot: string;
        servingsPlanned: number;
      }>;

      // Refuse to create an empty plan when the LLM referenced unknown recipes.
      const plannedMealCount = (plan.days ?? []).reduce((n, d) => n + (d.meals?.length ?? 0), 0);
      if (plannedMealCount > 0 && mealPlanItemsData.length === 0) {
        throw new FinalizePlanError(
          `Could not finalize: none of the ${plannedMealCount} planned meals reference a known recipe. Ask the assistant to rebuild the plan.`,
          skipped,
        );
      }

      // Aggregate nutrition: per-day and total, scaled by servings planned.
      const dayTotals: Record<
        string,
        { calories: number; protein: number; fat: number; carbs: number }
      > = {};
      const total = { calories: 0, protein: 0, fat: 0, carbs: 0 };
      for (const item of mealPlanItemsData) {
        const perServing = recipeNutrition[item.sessionRecipeId];
        if (!perServing) continue;
        const acc = (dayTotals[item.date] ??= { calories: 0, protein: 0, fat: 0, carbs: 0 });
        const mult = item.servingsPlanned;
        acc.calories += perServing.calories * mult;
        acc.protein += perServing.protein * mult;
        acc.fat += perServing.fat * mult;
        acc.carbs += perServing.carbs * mult;
        total.calories += perServing.calories * mult;
        total.protein += perServing.protein * mult;
        total.fat += perServing.fat * mult;
        total.carbs += perServing.carbs * mult;
      }
      const round2 = (n: number) => Math.round(n * 100) / 100;
      const roundedDays: Record<string, typeof total> = {};
      for (const [date, d] of Object.entries(dayTotals)) {
        roundedDays[date] = {
          calories: round2(d.calories),
          protein: round2(d.protein),
          fat: round2(d.fat),
          carbs: round2(d.carbs),
        };
      }
      const roundedTotal = {
        calories: round2(total.calories),
        protein: round2(total.protein),
        fat: round2(total.fat),
        carbs: round2(total.carbs),
      };

      // Create the meal plan with aggregated nutrition totals
      const [mealPlan] = await tx
        .insert(mealPlans)
        .values({
          userId,
          chatSessionId: sessionId,
          title: `Meal Plan (${plan.start_date} - ${plan.end_date})`,
          startDate: plan.start_date,
          endDate: plan.end_date,
          status: 'active',
          dailyNutritionTotals: roundedDays,
          totalNutrition: roundedTotal,
        } as any)
        .returning();

      if (mealPlanItemsData.length > 0) {
        await tx.insert(mealPlanItems).values(
          mealPlanItemsData.map(({ sessionRecipeId: _sr, ...item }) => ({
            mealPlanId: mealPlan!.id,
            recipeId: item.recipeId,
            date: item.date,
            mealSlot: item.mealSlot,
            servingsPlanned: item.servingsPlanned,
          })) as any,
        );
      }

      // Archive the session
      await tx
        .update(chatSessions)
        .set({ status: 'completed', updatedAt: new Date() })
        .where(eq(chatSessions.id, sessionId));

      return { mealPlan, items: [], skipped };
    });
  }
}
