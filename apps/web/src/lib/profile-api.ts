/**
 * Profile API client.
 *
 * The profile is the one user-scoped resource the planner UI edits directly,
 * so it gets its own tiny client instead of living in the planner client.
 * Shares request plumbing via `http.ts`.
 */

import { requestJson, type ApiResult } from './http';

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
  // Session mode: the cookie identifies the user, no X-User-Id header (R-7.2).
  private userId = '';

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
