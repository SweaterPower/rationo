/**
 * Planner API client — the non-AI path.
 *
 * Kept separate from `api.ts` (which is chat/LLM-centric) so the planner UI
 * does not depend on chat concepts. Shares request plumbing via `http.ts`.
 */

import { requestJson, type ApiResult } from './http';

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack_1' | 'snack_2';

export interface PlannerRecipe {
  id: string;
  title: string;
  sourceType: string;
  servings: number | null;
  prepTimeMinutes: number | null;
  cookTimeMinutes: number | null;
  ingredients: string[] | null;
  instructions: string[] | null;
  cuisine: string[] | null;
  dietLabels: string[] | null;
  nutritionClaimed: Record<string, unknown> | null;
  sourceUrl: string | null;
  imageUrl: string | null;
}

export interface PlannerPlan {
  id: string;
  title: string | null;
  startDate: string;
  endDate: string;
  status: string;
  itemCount?: number;
  /** Set only on plans returned by `listDeletedPlans()`. */
  deletedAt?: string | null;
}

export interface PlannerPlanItem {
  id: string;
  mealPlanId: string;
  recipeId: string;
  date: string;
  mealSlot: MealSlot;
  servingsPlanned: number;
  notes: string | null;
}

export interface PlannerPlanWithItems extends PlannerPlan {
  items: PlannerPlanItem[];
}

export interface ShoppingItem {
  id: string;
  name: string;
  quantity: string | null;
  unit: string | null;
  category: string;
  checked: boolean;
  sortOrder: number;
}

export type { ApiResult };

class PlannerClient {
  // Empty = password/session mode: the browser sends the HttpOnly session
  // cookie (same-origin) and no X-User-Id header. A real user id is only set
  // explicitly by dev tooling/tests (R-7.2).
  private userId = '';

  private request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    return requestJson<T>({ method, path, body, userId: this.userId });
  }

  // ── Recipes ──
  listRecipes() {
    return this.request<PlannerRecipe[]>('GET', '/planner/recipes');
  }

  createRecipe(data: Partial<PlannerRecipe>) {
    return this.request<PlannerRecipe>('POST', '/planner/recipes', data);
  }

  updateRecipe(id: string, data: Partial<PlannerRecipe>) {
    return this.request<PlannerRecipe>('PATCH', `/planner/recipes/${id}`, data);
  }

  deleteRecipe(id: string) {
    return this.request<{ id: string }>('DELETE', `/planner/recipes/${id}`);
  }

  // ── Plans ──
  listPlans() {
    return this.request<PlannerPlan[]>('GET', '/planner/plans');
  }

  /** Soft-deleted plans, newest deletion first — the "Recently deleted" view. */
  async listDeletedPlans(): Promise<ApiResult<PlannerPlan[]>> {
    const res = await this.request<PlannerPlan[]>('GET', '/planner/plans?includeDeleted=1');
    if (!res.success || !res.data) return res;
    return {
      success: true,
      data: res.data
        .filter((plan) => Boolean(plan.deletedAt))
        .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? '')),
    };
  }

  getPlan(id: string) {
    return this.request<PlannerPlanWithItems>('GET', `/planner/plans/${id}`);
  }

  createPlan(data: { title?: string | null; startDate: string; endDate: string }) {
    return this.request<PlannerPlan>('POST', '/planner/plans', data);
  }

  deletePlan(id: string) {
    return this.request<{ id: string }>('DELETE', `/planner/plans/${id}`);
  }

  /** Undo a soft delete. The API answers `{ id }` only, so re-read after it. */
  restorePlan(id: string) {
    return this.request<{ id: string }>('POST', `/planner/plans/${id}/restore`);
  }

  // ── Plan items ──
  addItem(
    planId: string,
    data: { recipeId: string; date: string; mealSlot: MealSlot; servingsPlanned?: number },
  ) {
    return this.request<PlannerPlanItem>('POST', `/planner/plans/${planId}/items`, data);
  }

  updateItem(
    planId: string,
    itemId: string,
    data: { date?: string; mealSlot?: MealSlot; servingsPlanned?: number; notes?: string | null },
  ) {
    return this.request<PlannerPlanItem>('PATCH', `/planner/plans/${planId}/items/${itemId}`, data);
  }

  deleteItem(planId: string, itemId: string) {
    return this.request<{ id: string }>('DELETE', `/planner/plans/${planId}/items/${itemId}`);
  }

  // ── Shopping list ──
  getShoppingList(planId: string) {
    return this.request<{ planId: string; items: ShoppingItem[] }>(
      'GET',
      `/planner/plans/${planId}/shopping-list`,
    );
  }

  regenerateShoppingList(planId: string) {
    return this.request<{ planId: string; items: ShoppingItem[] }>(
      'POST',
      `/planner/plans/${planId}/shopping-list/regenerate`,
    );
  }

  setShoppingItemChecked(planId: string, itemId: string, checked: boolean) {
    return this.request<ShoppingItem>(
      'PATCH',
      `/planner/plans/${planId}/shopping-list/items/${itemId}`,
      { checked },
    );
  }

  deleteShoppingItem(planId: string, itemId: string) {
    return this.request<{ id: string }>(
      'DELETE',
      `/planner/plans/${planId}/shopping-list/items/${itemId}`,
    );
  }
}

export const plannerApi = new PlannerClient();
