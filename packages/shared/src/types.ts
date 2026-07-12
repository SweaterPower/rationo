export type SessionStatus = 'suggesting_recipes' | 'planning' | 'completed' | 'archived';
export type SourceType = 'spoonacular' | 'themealdb' | 'url_extracted' | 'llm_generated';
export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack_1' | 'snack_2';
export type ValidationSource = 'usda' | 'edamam';
export type ConfidenceLevel = 'high' | 'medium' | 'low';
export type RecipeStatus = 'pending' | 'validated' | 'failed';
export type CacheType = 'search' | 'detail' | 'extracted';
export type MealPlanStatus = 'active' | 'archived';
export type MessageRole = 'user' | 'assistant' | 'tool_call' | 'tool_result' | 'system';
export type ProviderType = 'openai-compatible';

export interface ParsedRecipe {
  id: string;
  title: string;
  source: SourceType;
  source_id?: string;
  source_url?: string;
  servings: number;
  prep_time: number;
  cook_time: number;
  calories: number;
  protein: string;
  fat: string;
  carbs: string;
  tags: string[];
  ingredients: string[];
  instructions: string[];
  nutritionValidated?: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
    fiber: number;
    sugar: number;
    sodium: number;
    source: ValidationSource;
    confidence: ConfidenceLevel;
  };
  status: RecipeStatus;
}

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

export interface SessionContext {
  phase: 'suggesting_recipes' | 'planning';
  recipeCounter: number;
  recipes: Record<string, ParsedRecipe>;
  tentativePlan: TentativeMealPlan | null;
  appliedPlan: TentativeMealPlan | null;
}

export interface TabState {
  activeTab: 'chat' | 'recipes' | 'meal-plan';
  recipesEnabled: boolean;
  mealPlanEnabled: boolean;
}

export interface SessionResponse {
  id: string;
  status: SessionStatus;
  context: SessionContext;
  tabState: TabState;
}

export interface LlmConfig {
  id?: string;
  provider: ProviderType;
  base_url: string;
  model_name: string;
  max_tokens: number;
  temperature: number;
}

export interface LlmConfigWithKey extends LlmConfig {
  api_key: string;
}

export interface LlmTestResult {
  success: boolean;
  model?: string;
  latency_ms?: number;
  supports_tool_calling?: boolean;
  error?: string;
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
  is_llm_generated: boolean;
}

export interface UserProfile {
  dietary_restrictions: string[];
  allergies: string[];
  disliked_ingredients: string[];
  preferred_cuisines: string[];
  daily_calorie_target: number | null;
  protein_pct: number | null;
  fat_pct: number | null;
  carb_pct: number | null;
  meals_per_day: number;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface RecipeBlock {
  id: string;
  title: string;
  source: SourceType;
  source_id?: string;
  source_url?: string;
  servings: number;
  prep_time: number;
  cook_time: number;
  calories: number;
  protein: string;
  fat: string;
  carbs: string;
  tags: string[];
  ingredients: string[];
  instructions: string[];
}

export interface MealPlanBlock {
  title: string;
  start_date: string;
  end_date: string;
  days: Array<{
    date: string;
    meals: Array<{
      slot: MealSlot;
      recipe_id: string;
      servings: number;
    }>;
  }>;
}