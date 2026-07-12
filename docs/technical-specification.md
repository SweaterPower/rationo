# Technical Specification — Rationo

## 1. Technology Stack

### Backend
- **Runtime**: Node.js 22 (Hono.js or Fastify)
- **AI SDK**: Vercel AI SDK (streaming, tool calling, multi-provider)
- **LLM Router**: Native OpenAI-compatible support via `@ai-sdk/openai` with custom `baseURL`; LiteLLM considered for future multi-provider expansion
- **Database**: PostgreSQL 16
- **Cache**: Redis 7
- **ORM**: Drizzle ORM (type-safe, SQL-like)
- **Auth**: Clerk or Auth0 (or self-hosted)
- **Encryption**: `crypto` module (AES-256-GCM) for LLM API keys at rest
- **Background Jobs**: BullMQ (Redis-backed)
- **Validation**: Zod (runtime type checking)

### Frontend
- **Framework**: Next.js 15 (App Router)
- **UI Component Library**: shadcn/ui + Tailwind CSS
- **Chat**: `@ai-sdk/react` (streaming chat component)
- **State Management**: Zustand
- **Forms**: React Hook Form + Zod

## 2. Data Model

### PostgreSQL Tables

**users**
- `id` UUID PK
- `email` VARCHAR UNIQUE
- `name` VARCHAR
- `clerk_id` VARCHAR UNIQUE
- `created_at` TIMESTAMPTZ
- `updated_at` TIMESTAMPTZ

**user_profiles**
- `id` UUID PK
- `user_id` UUID FK -> users
- `dietary_restrictions` TEXT[]
- `allergies` TEXT[]
- `disliked_ingredients` TEXT[]
- `preferred_cuisines` TEXT[]
- `daily_calorie_target` INTEGER
- `protein_pct` DECIMAL
- `fat_pct` DECIMAL
- `carb_pct` DECIMAL
- `meals_per_day` INTEGER DEFAULT 3
- `created_at` TIMESTAMPTZ
- `updated_at` TIMESTAMPTZ

**user_llm_configs**
- `id` UUID PK
- `user_id` UUID FK -> users (UNIQUE — one config per user)
- `provider` VARCHAR DEFAULT 'openai-compatible'
- `base_url` TEXT NOT NULL (e.g., https://api.openai.com/v1)
- `api_key_encrypted` TEXT NOT NULL (AES-256-GCM encrypted)
- `api_key_nonce` TEXT NOT NULL (crypto nonce)
- `api_key_tag` TEXT NOT NULL (auth tag)
- `model_name` VARCHAR NOT NULL (e.g., gpt-4o, claude-3-opus, llama-3.1-70b)
- `max_tokens` INTEGER DEFAULT 4096
- `temperature` DECIMAL DEFAULT 0.7
- `created_at` TIMESTAMPTZ
- `updated_at` TIMESTAMPTZ

**chat_sessions**
- `id` UUID PK
- `user_id` UUID FK -> users
- `llm_config_id` UUID FK -> user_llm_configs (snapshot at creation time)
- `status` ENUM('suggesting_recipes', 'planning', 'completed', 'archived')
- `plan_start_date` DATE
- `plan_end_date` DATE
- `context` JSONB (see SessionContext interface below)
- `metadata` JSONB (token usage, model used, cost tracking)
- `created_at` TIMESTAMPTZ
- `updated_at` TIMESTAMPTZ

### Session Context Structure

```typescript
interface ParsedRecipe {
  id: string;            // "recipe_1", "recipe_2", ...
  title: string;
  source: 'spoonacular' | 'themealdb' | 'url_extracted' | 'llm_generated';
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
    source: 'usda' | 'edamam';
    confidence: 'high' | 'medium' | 'low';
  };
  status: 'pending' | 'validated' | 'failed';
}

interface MealSlot {
  date: string;           // "2026-07-06"
  slot: 'breakfast' | 'lunch' | 'dinner' | 'snack_1' | 'snack_2';
  recipe_id: string;
  servings: number;
}

interface TentativeMealPlan {
  start_date: string;
  end_date: string;
  days: { date: string; meals: MealSlot[] }[];
}

interface SessionContext {
  phase: 'suggesting_recipes' | 'planning';
  recipeCounter: number;           // Next recipe_N index
  recipes: Record<string, ParsedRecipe>;  // keyed by recipe_N
  tentativePlan: TentativeMealPlan | null;
  appliedPlan: TentativeMealPlan | null;  // User has clicked "Apply"
}
```

**chat_messages**
- `id` UUID PK
- `session_id` UUID FK -> chat_sessions
- `role` ENUM('user', 'assistant', 'tool_call', 'tool_result', 'system')
- `content` TEXT
- `tool_calls` JSONB
- `created_at` TIMESTAMPTZ

**recipes**
- `id` UUID PK
- `source_id` VARCHAR
- `source_type` ENUM('spoonacular', 'themealdb', 'url_extracted', 'llm_generated')
- `source_url` TEXT
- `title` VARCHAR
- `image_url` TEXT
- `servings` INTEGER
- `prep_time_minutes` INTEGER
- `cook_time_minutes` INTEGER
- `ingredients` JSONB
- `instructions` TEXT[]
- `cuisine` TEXT[]
- `diet_labels` TEXT[]
- `nutrition_claimed` JSONB
- `nutrition_validated` JSONB
- `is_llm_generated` BOOLEAN DEFAULT FALSE
- `created_at` TIMESTAMPTZ

**meal_plans**
- `id` UUID PK
- `user_id` UUID FK -> users
- `chat_session_id` UUID FK -> chat_sessions
- `title` VARCHAR
- `start_date` DATE
- `end_date` DATE
- `status` ENUM('active', 'archived')
- `daily_nutrition_totals` JSONB
- `total_nutrition` JSONB
- `created_at` TIMESTAMPTZ
- `updated_at` TIMESTAMPTZ

**meal_plan_items**
- `id` UUID PK
- `meal_plan_id` UUID FK -> meal_plans
- `recipe_id` UUID FK -> recipes
- `date` DATE
- `meal_slot` ENUM('breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2')
- `servings_planned` INTEGER DEFAULT 1
- `notes` TEXT
- `created_at` TIMESTAMPTZ

**nutrition_cache**
- `id` UUID PK
- `cache_key` VARCHAR UNIQUE
- `ingredient_name` VARCHAR
- `quantity` DECIMAL
- `unit` VARCHAR
- `nutrition_data` JSONB
- `source` ENUM('usda', 'edamam')
- `expires_at` TIMESTAMPTZ
- `created_at` TIMESTAMPTZ

**recipe_cache**
- `id` UUID PK
- `cache_key` VARCHAR UNIQUE
- `cache_type` ENUM('search', 'detail', 'extracted')
- `response_data` JSONB
- `expires_at` TIMESTAMPTZ
- `created_at` TIMESTAMPTZ

## 3. Environment Configuration (.env)

```bash
# --- Database ---
DATABASE_URL=postgres://user:pass@localhost:5432/rationo

# --- Redis ---
REDIS_URL=redis://localhost:6379

# --- Auth ---
AUTH_SECRET=your-secret-key

# --- Encryption ---
# Used for encrypting LLM API keys at rest (AES-256-GCM)
ENCRYPTION_KEY=32-byte-hex-string

# --- LLM Defaults (optional, used if user hasn't configured their own) ---
LLM_DEFAULT_BASE_URL=https://api.openai.com/v1
LLM_DEFAULT_API_KEY=sk-...
LLM_DEFAULT_MODEL=gpt-4o

# --- Optional External APIs ---
# Recipe sources (optional — app degrades gracefully)
SPOONACULAR_API_KEY=
THEMEALDB_API_KEY=

# Nutrition validation (optional — validation step skips if missing)
USDA_FDC_API_KEY=
EDAMAM_APP_ID=
EDAMAM_APP_KEY=
```

## 4. API Endpoints

### Chat
| Method | Path | Description |
|--------|---------------------------------------------|----------------------------------------|
| POST | /api/chat/sessions | Create session (seeds profile + LLM config) |
| GET | /api/chat/sessions | List user's sessions |
| GET | /api/chat/sessions/:id | Get session + messages + context |
| PATCH | /api/chat/sessions/:id | Update session (dates, phase) |
| POST | /api/chat/sessions/:id/messages | Send message, stream response (SSE) |
| POST | /api/chat/sessions/:id/start-planning | Transition to planning phase |
| POST | /api/chat/sessions/:id/apply-plan | Apply the tentative meal plan to timeline |
| POST | /api/chat/sessions/:id/validate | Trigger validation |
| POST | /api/chat/sessions/:id/finalize | Finalize plan |

### Session Context (part of session response)
```typescript
// GET /api/chat/sessions/:id also returns:
interface SessionResponse {
  // ... session fields
  context: SessionContext;  // Full context with recipes and plans
  tabState: {
    activeTab: 'chat' | 'recipes' | 'meal-plan';
    recipesEnabled: boolean;    // true if >=1 recipe exists
    mealPlanEnabled: boolean;   // true if phase === 'planning'
  };
}
```

### LLM Provider Config
| Method | Path | Description |
|--------|-----------------------|----------------------------------------|
| GET | /api/llm/config | Get user's LLM config (key masked) |
| PUT | /api/llm/config | Save/update LLM config |
| POST | /api/llm/test | Test LLM connection |
| DELETE | /api/llm/config | Remove LLM config (fallback to env defaults) |

### Recipes
| Method | Path | Description |
|--------|------------------------------|----------------------------------------|
| POST | /api/recipes/search | Search recipes (LLM tool) |
| GET | /api/recipes/:id | Get recipe detail |
| POST | /api/recipes/extract | Extract from URL |

### Validation
| Method | Path | Description |
|--------|--------------------------------------|-----------------------------------|
| POST | /api/validation/validate-recipe | Validate single recipe |
| POST | /api/validation/validate-batch | Validate batch (BullMQ) |
| GET | /api/validation/status/:jobId | Poll batch status |

### Meal Plans
| Method | Path | Description |
|--------|------------------------------------|---------------------------------|
| GET | /api/meal-plans | List meal plans |
| GET | /api/meal-plans/:id | Get plan with items |
| GET | /api/meal-plans/:id/nutrition | Nutrition breakdown |

### Profile
| Method | Path | Description |
|--------|-----------------|------------------------|
| GET | /api/profile | Get user profile |
| PATCH | /api/profile | Update user profile |

## 5. LLM Provider Abstraction

### How It Works

The Vercel AI SDK's `@ai-sdk/openai` provider accepts a custom `baseURL`, making any OpenAI-compatible endpoint work transparently:

```typescript
import { createOpenAI } from '@ai-sdk/openai';
import { streamText } from 'ai';

// Resolve user's LLM config
const llmConfig = await getLlmConfig(userId);

// Create provider with user's base URL
const provider = createOpenAI({
  baseURL: llmConfig.base_url,   // e.g., https://api.openai.com/v1
  apiKey: llmConfig.api_key,     // user's decrypted key
});

// Use in streamText — tool calling, streaming, everything works
const result = streamText({
  model: provider(llmConfig.model_name),  // e.g., gpt-4o, llama-3.1-70b
  messages,
  tools,
  temperature: llmConfig.temperature,
  maxTokens: llmConfig.max_tokens,
});
```

### Supported Endpoints (OpenAI-compatible)

Any service that implements the OpenAI Chat Completions API format:
- OpenAI (api.openai.com)
- Azure OpenAI
- Ollama (localhost:11434/v1)
- vLLM
- Groq
- Together AI
- Fireworks AI
- Perplexity
- DeepSeek
- Any custom proxy/self-hosted inference server

### Future Provider Expansion

When Anthropic, Google, or other non-OpenAI-compatible providers are added:
1. Add a new field to `user_llm_configs.provider` enum
2. Add a provider factory in the LLM Provider Service
3. Vercel AI SDK already has `@ai-sdk/anthropic`, `@ai-sdk/google`, etc.

## 6. LLM Tool Definitions

```typescript
const tools = {
  search_recipes: {
    description:
      "Search for real recipes from our database. ALWAYS use this first " +
      "before suggesting any recipe. Do NOT invent recipe data.",
    parameters: z.object({
      query: z.string().describe("Natural language recipe search query"),
      cuisine: z.string().optional().describe("Cuisine filter"),
      diet: z.string().optional().describe("Diet filter (vegetarian, vegan, etc.)"),
      intolerances: z.string().optional().describe("Comma-separated intolerances"),
      maxCalories: z.number().optional().describe("Max calories per serving"),
      maxResults: z.number().default(5),
    }),
  },
  get_recipe_detail: {
    description: "Get full recipe details including ingredients and instructions.",
    parameters: z.object({
      recipeId: z.string(),
      source: z.enum(["spoonacular", "themealdb"]),
    }),
  },
  extract_recipe_url: {
    description:
      "Extract a recipe from a known URL (blog, recipe site, etc.).",
    parameters: z.object({
      url: z.string().url(),
    }),
  },
  web_search_recipes: {
    description:
      "LAST RESORT. Search the web for a real recipe when database lookups " +
      "return no results. Use only after search_recipes fails.",
    parameters: z.object({
      query: z.string(),
    }),
  },
};
```

## 7. Chat Session Lifecycle (State Machine)

```
suggesting_recipes (Phase 1)
  │  User chats with AI, recipes are suggested and refined
  │  LLM outputs {{recipe ...}} blocks → parsed, rendered as RecipeCards
  │  Recipes tab populates, validation runs on request
  │  User clicks "Start Planning" or says "let's plan"
  ▼
planning (Phase 2)
  │  System prompt updated with meal plan format + recipes list
  │  AI proposes {{meal_plan ...}} block → MealPlanPreviewCard
  │  User clicks "Apply Plan" → Meal Plan timeline populated
  │  User drag-and-drop, AI refines on request
  │  User clicks "Finalize"
  ▼
completed
  │  Meal plan persisted (meal_plans + meal_plan_items rows)
  │  Chat archived (read-only)
  │  After 30 days:
  ▼
archived
```

## 8. Validation Pipeline Response Schema

```typescript
interface ValidationResult {
  recipeId: string;
  status: "success" | "partial" | "failed";
  nutrition: {
    calories: { claimed: number; actual: number; diff: number; unit: "kcal" };
    protein: { claimed: number; actual: number; diff: number; unit: "g" };
    fat: { claimed: number; actual: number; diff: number; unit: "g" };
    carbs: { claimed: number; actual: number; diff: number; unit: "g" };
    fiber: { claimed: number | null; actual: number; unit: "g" };
    sugar: { actual: number; unit: "g" };
    sodium: { actual: number; unit: "mg" };
  };
  warnings: Array<{
    type: string;
    message: string;
    severity: "info" | "warning" | "error";
  }>;
  source: "usda" | "edamam";
  confidence: "high" | "medium" | "low";
  validatedAt: string;
}
```

## 9. System Prompt Template (Dynamic)

```
You are Rationo, an AI meal planning assistant.

## User Profile
- Dietary restrictions: {restrictions}
- Allergies: {allergies}
- Disliked ingredients: {disliked}
- Preferred cuisines: {cuisines}
- Daily calorie target: {calories} kcal
- Macro targets: {protein}g protein / {fat}g fat / {carbs}g carbs
- Meals per day: {mealsPerDay}

## Rules
1. ALWAYS use the search_recipes tool before suggesting any meal. Do not invent recipes.
2. If search_recipes returns results, present them with their source badge.
3. Only generate a recipe yourself if ALL search methods return nothing.
4. Mark AI-generated recipes clearly as "AI-Generated Recipe".
5. Do not provide nutritional values -- validation will handle that.
6. Suggest meals distributed evenly across the requested time period.
7. Consider variety -- don't repeat cuisines or cooking styles without reason.
```

## 10. LLM Config API

### PUT /api/llm/config — Save provider settings
```json
{
  "provider": "openai-compatible",
  "base_url": "https://api.openai.com/v1",
  "api_key": "sk-...",
  "model_name": "gpt-4o",
  "max_tokens": 4096,
  "temperature": 0.7
}
```

### POST /api/llm/test — Validate connection
```json
{
  "base_url": "https://api.openai.com/v1",
  "api_key": "sk-...",
  "model_name": "gpt-4o"
}
```
```json
{
  "success": true,
  "model": "gpt-4o",
  "latency_ms": 450,
  "supports_tool_calling": true
}
```