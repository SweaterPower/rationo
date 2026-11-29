/**
 * Profile API client.
 *
 * The profile is the one user-scoped resource the planner UI edits directly,
 * so it gets its own tiny client instead of living in the planner client.
 * Shares request plumbing via `http.ts`.
 */

import { requestJson, DEFAULT_DEV_USER_ID, type ApiResult } from './http';

export interface UserProfilePayload {
  dietaryRestrictions?: string[];
  allergies?: string[];
  dislikedIngredients?: string[];
  preferredCuisines?: string[];
  dailyCalorieTarget?: number | null;
  proteinPct?: number | null;
  fatPct?: number | null;
  carbPct?: number | null;
  mealsPerDay?: number;
}

export type { ApiResult };

class ProfileClient {
  private userId = DEFAULT_DEV_USER_ID;

  private request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    return requestJson<T>({ method, path, body, userId: this.userId });
  }

  getProfile() {
    return this.request<UserProfilePayload>('GET', '/profile');
  }

  updateProfile(data: UserProfilePayload) {
    return this.request<UserProfilePayload>('PATCH', '/profile', data);
  }
}

export const profileApi = new ProfileClient();
