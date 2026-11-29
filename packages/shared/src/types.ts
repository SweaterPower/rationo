export type SourceType = 'spoonacular' | 'themealdb' | 'url_extracted' | 'manual';
export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack_1' | 'snack_2';
export type ValidationSource = 'usda' | 'edamam';
export type ConfidenceLevel = 'high' | 'medium' | 'low';
export type RecipeStatus = 'pending' | 'validated' | 'failed';
export type CacheType = 'search' | 'detail' | 'extracted';
export type MealPlanStatus = 'active' | 'archived';

export interface MealSlotEntry {
  date: string;
  slot: MealSlot;
  recipe_id: string;
  servings: number;
}

export interface MealPlanDay {
  date: string;
  meals: MealSlotEntry[];
}

export interface TentativeMealPlan {
  start_date: string;
  end_date: string;
  days: MealPlanDay[];
}

export interface NutritionComparison {
  claimed: number;
  actual: number;
  diff: number;
  unit: string;
}

export interface ValidationResult {
  recipeId: string;
  status: 'success' | 'partial' | 'failed';
  nutrition: {
    calories: NutritionComparison & { unit: 'kcal' };
    protein: NutritionComparison & { unit: 'g' };
    fat: NutritionComparison & { unit: 'g' };
    carbs: NutritionComparison & { unit: 'g' };
    fiber: { claimed: number | null; actual: number; unit: 'g' };
    sugar: { actual: number; unit: 'g' };
    sodium: { actual: number; unit: 'mg' };
  };
  warnings: Array<{
    type: string;
    message: string;
    severity: 'info' | 'warning' | 'error';
  }>;
  source: ValidationSource;
  confidence: ConfidenceLevel;
  validatedAt: string;
}

export interface SearchRecipesParams {
  query: string;
  cuisine?: string;
  diet?: string;
  intolerances?: string;
  maxCalories?: number;
  maxResults?: number;
}

export interface RecipeDetail {
  id: string;
  source: SourceType;
  source_id?: string;
  source_url?: string;
  title: string;
  image_url?: string;
  servings: number;
  prep_time_minutes: number;
  cook_time_minutes: number;
  ingredients: string[];
  instructions: string[];
  cuisine: string[];
  diet_labels: string[];
  nutrition_claimed: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
  };
}

export interface UserProfile {
  dietaryRestrictions: string[];
  allergies: string[];
  dislikedIngredients: string[];
  preferredCuisines: string[];
  dailyCalorieTarget: number | null;
  proteinPct: number | null;
  fatPct: number | null;
  carbPct: number | null;
  mealsPerDay: number;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}
