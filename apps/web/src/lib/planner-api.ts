/**
 * Planner API client — the non-AI path.
 *
 * Kept separate from `api.ts` (which is chat/LLM-centric) so the planner UI
 * does not depend on chat concepts. Same base URL and dev auth header.
 */

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api';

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

export interface ApiResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

class PlannerClient {
  private baseUrl = API_URL;
  private userId = '00000000-0000-4000-a000-000000000001';

  private async request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': this.userId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err: any) {
      return { success: false, error: `Network error: ${err?.message ?? 'unreachable API'}` };
    }

    const json = await res.json().catch(() => null);
    if (!json) return { success: false, error: `API returned HTTP ${res.status}` };
    return json as ApiResult<T>;
  }

  // ── Recipes ──
  listRecipes() {
    return this.request<PlannerRecipe[]>('GET', '/planner/recipes');
  }

  getRecipe(id: string) {
    return this.request<PlannerRecipe>('GET', `/planner/recipes/${id}`);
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

  getPlan(id: string) {
    return this.request<PlannerPlanWithItems>('GET', `/planner/plans/${id}`);
  }

  createPlan(data: { title?: string | null; startDate: string; endDate: string }) {
    return this.request<PlannerPlan>('POST', '/planner/plans', data);
  }

  updatePlan(
    id: string,
    data: { title?: string | null; startDate?: string; endDate?: string; status?: string },
  ) {
    return this.request<PlannerPlan>('PATCH', `/planner/plans/${id}`, data);
  }

  deletePlan(id: string) {
    return this.request<{ id: string }>('DELETE', `/planner/plans/${id}`);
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

  addShoppingItem(
    planId: string,
    data: { name: string; quantity?: number | null; unit?: string | null; category?: string },
  ) {
    return this.request<ShoppingItem>('POST', `/planner/plans/${planId}/shopping-list/items`, data);
  }

  deleteShoppingItem(planId: string, itemId: string) {
    return this.request<{ id: string }>(
      'DELETE',
      `/planner/plans/${planId}/shopping-list/items/${itemId}`,
    );
  }
}

export const plannerApi = new PlannerClient();
