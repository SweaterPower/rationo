import { getDb } from '@rationo/database';
import { userProfiles, mealPlans, mealPlanItems, users } from '@rationo/database';
import { eq, desc, and, isNull } from 'drizzle-orm';
import type { UserProfile } from '@rationo/shared';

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

export class MealPlanService {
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
}
