import { getDb } from '@rationo/database';
import { users, userProfiles, userLlmConfigs, chatSessions, recipes, mealPlans, mealPlanItems, chatMessages } from '@rationo/database';
import { eq, and, desc } from 'drizzle-orm';
import type { UserProfile } from '@rationo/shared';

export class UserProfileService {
  async getProfile(userId: string) {
    const db = getDb();
    const [profile] = await db
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId));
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
      .set({ ...data, updatedAt: new Date() })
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
      .where(eq(userLlmConfigs.userId, userId));
    return config ?? null;
  }

  async upsertConfig(userId: string, data: {
    provider: string;
    baseUrl: string;
    apiKeyEncrypted: string;
    apiKeyNonce: string;
    apiKeyTag: string;
    modelName: string;
    maxTokens?: number;
    temperature?: number;
  }) {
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
      .set({ ...data, updatedAt: new Date() })
      .where(eq(userLlmConfigs.userId, userId))
      .returning();
    return config;
  }

  async deleteConfig(userId: string) {
    const db = getDb();
    await db
      .delete(userLlmConfigs)
      .where(eq(userLlmConfigs.userId, userId));
  }
}

export class ChatSessionService {
  async createSession(userId: string, data: {
    llmConfigId?: string;
    planStartDate?: string;
    planEndDate?: string;
  }) {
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
    const [session] = await db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, sessionId));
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

  async addMessage(sessionId: string, data: {
    role: string;
    content?: string;
    toolCalls?: any;
  }) {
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
  async createMealPlan(userId: string, sessionId: string, data: {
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
  }) {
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
        data.items.map(item => ({
          mealPlanId: plan.id,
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
      .where(eq(mealPlans.id, planId));
    return plan ?? null;
  }

  async getMealPlanWithItems(planId: string) {
    const db = getDb();
    const plan = await this.getMealPlan(planId);
    if (!plan) return null;

    const items = await db
      .select()
      .from(mealPlanItems)
      .where(eq(mealPlanItems.mealPlanId, planId))
      .orderBy(mealPlanItems.date, mealPlanItems.mealSlot);

    return { ...plan, items };
  }

  async listMealPlans(userId: string) {
    const db = getDb();
    return db
      .select()
      .from(mealPlans)
      .where(eq(mealPlans.userId, userId))
      .orderBy(desc(mealPlans.createdAt));
  }
}