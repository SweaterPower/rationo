# Technical Specification — Rationo

## 1. Technology Stack

### Backend
- **Runtime**: Node.js 22 (Hono.js)
- **Database**: PostgreSQL 16
- **Cache**: Redis 7
- **ORM**: Drizzle ORM (type-safe, SQL-like)
- **Auth**: Clerk or Auth0 (or self-hosted)
- **Background Jobs**: BullMQ (Redis-backed)
- **Validation**: Zod (runtime type checking)

### Frontend
- **Framework**: Next.js 15 (App Router)
- **UI Component Library**: shadcn/ui + Tailwind CSS
- **Forms**: plain controlled inputs + Zod on the API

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

**recipes**
- `id` UUID PK
- `source_id` VARCHAR
- `source_type` VARCHAR ('spoonacular' | 'themealdb' | 'url_extracted' | 'manual')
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
- `created_at` TIMESTAMPTZ

**meal_plans**
- `id` UUID PK
- `user_id` UUID FK -> users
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

# --- Redis (optional) ---
REDIS_URL=redis://localhost:6379

# --- Auth ---
AUTH_SECRET=your-secret-key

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

### Recipes
| Method | Path | Description |
|--------|------------------------------|----------------------------------------|
| POST | /api/recipes/search | Search recipes (Spoonacular → TheMealDB) |
| GET | /api/recipes/:id | Get recipe detail |
| POST | /api/recipes/extract | Extract from URL |

### Planner
| Method | Path | Description |
|--------|---------------------------------------------------|---------------------------------------|
| GET/POST | /api/planner/recipes | List / create recipes |
| PATCH/DELETE | /api/planner/recipes/:id | Update / soft-delete a recipe |
| GET/POST | /api/planner/plans | List / create plans |
| PATCH/DELETE | /api/planner/plans/:id | Update / soft-delete a plan |
| POST | /api/planner/plans/:id/items | Place a recipe in a (date, slot) cell |
| PATCH/DELETE | /api/planner/plans/:id/items/:itemId | Move / remove a meal |
| GET | /api/planner/plans/:id/shopping-list | Read the derived shopping list |
| POST | /api/planner/plans/:id/shopping-list/regenerate | Rebuild it, preserving `checked` |
| PATCH/DELETE | /api/planner/plans/:id/shopping-list/items/:itemId | Toggle/rename/remove a line |

Planner mutations accept `Idempotency-Key` and an optional `version` for
optimistic concurrency; a stale `version` yields `409 Conflict`.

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

### Profile
| Method | Path | Description |
|--------|-----------------|------------------------|
| GET | /api/profile | Get user profile |
| PATCH | /api/profile | Update user profile |

## 5. Agent Integration

There is no LLM provider abstraction, no chat endpoint and no system prompt in
this codebase. Agents integrate over MCP:

- `docs/mcp-strategy.md` — server design and tool catalog (not implemented yet)
- `docs/llm-agent-contract.md` — auth, confirmation, idempotency, error mapping
- `agent-skills/rationo/` — agent playbook

## 6. Validation Pipeline Response Schema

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

## 7. What was removed

The built-in chat feature and everything that existed only to feed it is gone:

- `apps/api/src/routes/chat.ts`, `routes/llm-config.ts`
- `apps/api/src/llm/` (provider, tools, system prompt)
- `apps/api/src/utils/structured-data.ts`, `utils/encryption.ts`
- `user_llm_configs`, `chat_sessions`, `chat_messages` tables and
  `meal_plans.chat_session_id`, `recipes.is_llm_generated` columns
- `/assistant` and `/settings` pages, chat components, Zustand store
- `ai`, `@ai-sdk/openai`, and the LLM/Turbo env variables

The migration that drops the columns and tables is
`packages/database/drizzle/0007_drop_llm_chat.sql`.
