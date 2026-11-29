# AGENTS.md — Rationo Project Overview

AI coding agent instructions. This file provides compact but dense project context.
See `docs/` for deeper details on specific topics.

---

## Project Identity

**rationo** — AI-powered meal planning app. Open-source, self-hosted, BYO LLM.

- **License:** MIT
- **Package:** `rationo@0.1.0` — private npm workspace (npm workspaces + Turborepo)
- **Node:** >= 22.0.0, npm 11
- **Runtime:** Node.js (API via Hono.js), Next.js 15 (web), PostgreSQL 16, Redis 7 (optional)
- **Language:** TypeScript 5.8 (strict mode, ESNext modules, bundler resolution)

---

## Tech Stack (precise versions)

| Layer | Technology | Version | Purpose |
|-------|-----------|---------|---------|
| API framework | Hono.js | ^4.7 | Routes, middleware, SSE streaming |
| AI SDK | Vercel AI SDK (`ai`) | ^4.3 | StreamText, tool calling, provider abstraction |
| OpenAI provider | `@ai-sdk/openai` | ^2.0 | Any OpenAI-compatible endpoint via custom baseURL |
| Web framework | Next.js | ^15.3 | App Router, RSC, standalone output |
| React | — | ^19.1 | UI rendering |
| State | Zustand | ^5.0 | Client-side state management |
| ORM | Drizzle ORM | ^0.43 | PostgreSQL schema & queries |
| DB driver | `postgres` | ^3.4 | Postgres.js — lightweight, prepared statements |
| DB toolkit | Drizzle Kit | ^0.30 | Migrations, push, generate, studio |
| Cache/Queue | Redis via ioredis | ^5.6 | Cache + BullMQ for async validation |
| Queue | BullMQ | ^5.48 | Batch recipe validation jobs |
| Validation | Zod | ^3.24 | Runtime schema validation |
| Forms | react-hook-form | ^7.55 | Profile/LLM config forms |
| DnD | `@dnd-kit/core` | ^6.3 | Meal plan drag-and-drop (pointer/keyboard, touch) |
| CSS | Tailwind CSS | ^4.1 | Styling |
| Logging | pino | ^9.6 | Structured JSON logging |
| Auth (dev) | `X-User-Id` header | — | Dev auth via middleware |
| Auth (prod) | Clerk/Auth0 | — | Not yet implemented (stub in middleware) |
| Testing | Vitest | ^3.2 | Unit tests across all packages |
| Task runner | Turborepo | ^2.5 | Build orchestration |

---

## Monorepo Structure (`npm workspaces`)

```
rationo/
├── apps/
│   ├── api/          @rationo/api     — Hono.js server (port 3001)
│   └── web/          @rationo/web     — Next.js 15 frontend (port 3000)
├── packages/
│   ├── database/     @rationo/database — Drizzle schema + migrations + client
│   └── shared/       @rationo/shared  — TypeScript types & shared interfaces
├── docker/
│   ├── Dockerfile                     — Multi-stage build (all workspaces)
│   └── docker-compose.yml             — postgres + redis + api + web
├── scripts/
│   └── setup-dev.sh                   — One-shot dev environment setup
└── docs/
    ├── README.md                      — Full local dev & Docker setup guide
    ├── architecture.md                — System architecture & component design
    ├── PRD.md                         — Product requirements & user stories
    ├── glossary.md                    — All domain terms defined
    ├── api-integration-strategy.md    — External API details & fallback chains
    ├── technical-specification.md     — Full tech stack & data model spec
    ├── ux-flow.md                     — End-to-end user flow
    └── implementation-roadmap.md      — Development phases & milestones
```

**Key path conventions:**
- `docs/README.md` = comprehensive local dev & Docker setup guide (read for setup questions)
- `docs/architecture.md` = system architecture diagrams & component responsibilities
- `docs/glossary.md` = domain terms (read before making assumptions about terminology)

---

## API Entry Point (`apps/api/src/index.ts`)

- Framework: Hono.js served via `@hono/node-server` on port 3001 (env `PORT`)
- Startup sequence:
  1. Run Drizzle migrations (`@rationo/database` — `runMigration()`)
  2. Connect Redis (optional, degrades gracefully)
  3. Start BullMQ validation worker (if Redis available)
  4. Start HTTP server
- Global middleware: CORS, pino logger, per-route auth
- Health check: `GET /api/health` (no auth)
- Auth: Dev mode uses `X-User-Id` header; production mode stubbed for Clerk/Auth0

---

## Database Schema (`packages/database/src/schema.ts`)

11 tables via Drizzle ORM + PostgreSQL 16:

| Table | Key Columns | Notes |
|-------|------------|-------|
| `users` | id, email, name, clerkId | Users |
| `user_profiles` | userId (FK, unique), dietaryRestrictions[], allergies[], dislikedIngredients[], preferredCuisines[], dailyCalorieTarget, proteinPct, fatPct, carbPct, mealsPerDay | 1:1 with users |
| `user_llm_configs` | userId (FK), provider, baseUrl, apiKeyEncrypted, apiKeyNonce, apiKeyTag, modelName, maxTokens, temperature, deletedAt | Encrypted API key at rest (AES-256-GCM); one live config per user (partial unique) |
| `chat_sessions` | userId, llmConfigId, status, planStartDate, planEndDate, context (JSONB) | Session lifecycle tracked via context JSONB |
| `chat_messages` | sessionId (FK), role, content, toolCalls (JSONB) | Message history for LLM context |
| `recipes` | userId (nullable), sourceId, sourceType, sourceUrl, title, ingredients (JSONB), instructions[], nutritionClaimed (JSONB), nutritionValidated (JSONB), isLlmGenerated, version, deletedAt | Canonical recipe store |
| `meal_plans` | userId, chatSessionId, title, startDate, endDate, status, dailyNutritionTotals (JSONB), totalNutrition (JSONB), version, deletedAt | One plan per finalized session |
| `meal_plan_items` | mealPlanId, recipeId, date, mealSlot, servingsPlanned, notes, deletedAt | Unique per (plan, date, slot) while live |
| `shopping_list_items` | mealPlanId (FK), name, quantity, unit, category, checked, sortOrder, deletedAt | Derived from plan ingredients; regenerating preserves checked state |
| `nutrition_cache` | cacheKey (unique), ingredientName, nutritionData (JSONB), source, expiresAt | USDA/Edamam results cache |
| `recipe_cache` | cacheKey (unique), cacheType, responseData (JSONB), expiresAt | Spoonacular/MealDB search cache |

**Database client singleton** (`packages/database/src/client.ts`): lazy-init drizzle instance via `getDb()`, reused across the app.

---

## LLM Integration

Located in `apps/api/src/llm/`:

| File | Purpose |
|------|---------|
| `provider.ts` | `LlmProviderService` — resolves user LLM config (DB first, env fallback), creates OpenAI-compatible provider, streams chat, tests connections |
| `system-prompt.ts` | `buildSystemPrompt()` — constructs phase-aware system prompt with user profile, dietary preferences, recipes, and structured output format (`{{recipe}}` / `<<meal_plan>>` blocks) |
| `tools.ts` | AI tools: `search_recipes` (Spoonacular→TheMealDB chain), `get_recipe_detail`, `extract_recipe_url`, `web_search_recipes` (stub) |

**Key pattern:** LLM outputs structured `{{recipe ...}}...{{/recipe}}` and `<<meal_plan ...>/meal_plan>` blocks parsed by `utils/structured-data.ts`. This is how the app extracts machine-readable data from freeform LLM output.

---

## API Routes & Services

### Routes (`apps/api/src/routes/`)

| Route | File | Purpose |
|-------|------|---------|
| `/api/chat/*` | `chat.ts` | Session CRUD, context persistence (`PATCH /sessions/:id/context`), SSE message streaming, phase transitions, plan finalization |
| `/api/profile/*` | `profile.ts` | GET/PATCH user dietary preferences |
| `/api/llm/*` | `llm-config.ts` | GET/PUT/DELETE LLM config, GET /status (user + env availability), POST /test for connection testing |
| `/api/recipes/*` | `recipes.ts` | POST /search (Spoonacular→TheMealDB fallback), GET /:id, POST /extract (URL) |
| `/api/validation/*` | `validation.ts` | POST /validate-recipe (sync), POST /validate-batch (async via BullMQ), GET /status/:jobId |
| `/api/meal-plans/*` | `meal-plans.ts` | GET list, GET /:id with recipe data, GET /:id/nutrition |

### Services (`apps/api/src/services/`)

| Service | File | Purpose |
|---------|------|---------|
| `ChatSessionService` | `index.ts` | Creates sessions, manages context (JSONB), CRUD for messages |
| `LlmConfigService` | `index.ts` | CRUD for user LLM provider configs |
| `UserProfileService` | `index.ts` | CRUD for user dietary preferences |
| `MealPlanService` | `index.ts` | Creates meal plans with items, fetches with recipe data |
| `ValidationService` | `validation-service.ts` | Validates recipes against USDA FDC (primary) → Edamam (fallback), aggregating per-serving nutrition |
| `ValidationQueue` | `validation-queue.ts` | BullMQ worker for async batch validation (concurrency: 5) |

---

## Chat Session Lifecycle (core app flow)

The entire app revolves around this state machine in `chatSessions.context` (JSONB):

1. **`suggesting_recipes`** phase — User chats with AI, AI uses `search_recipes` tool to find real recipes, outputs `{{recipe}}` blocks parsed into `context.recipes`
2. **`planning`** phase — User says "make a plan", AI outputs `<<meal_plan>>` blocks parsed into `context.tentativePlan`
3. **User applies plan** — `context.appliedPlan` = `context.tentativePlan`
4. **User finalizes** — Recipes persisted to `recipes` table, `meal_plans` + `meal_plan_items` created, session marked `completed`

Frontend manages this via Zustand store (`apps/web/src/stores/app-store.ts`) with SSE streaming from the chat endpoint.

---

## Frontend Structure (`apps/web/src/`)

| Path | Purpose |
|------|---------|
| `app/page.tsx` | Main app shell: sidebar (session list, nav links) + tab bar (Chat/Recipes/Meal Plan) + content area |
| `app/auth/sign-in/` | Auth pages (placeholder) |
| `app/auth/sign-up/` | Auth pages (placeholder) |
| `app/profile/page.tsx` | User dietary preferences form |
| `app/settings/page.tsx` | LLM provider configuration |
| `app/meal-plans/page.tsx` | List of finalized meal plans |
| `app/meal-plans/[id]/page.tsx` | Meal plan detail view |
| `components/chat/ChatTab.tsx` | Chat message list + input |
| `components/chat/SessionList.tsx` | Sidebar session list |
| `components/recipes/RecipeListTab.tsx` | Collected recipes list |
| `components/recipes/RecipeCard.tsx` | Single recipe display |
| `components/meal-plan/MealPlanTab.tsx` | Meal plan timeline with DnD |
| `components/meal-plan/MealPlanPreviewCard.tsx` | Plan summary card |
| `components/settings/LlmConfigPrompt.tsx` | Initial LLM setup prompt |
| `lib/api.ts` | `ApiClient` class — all API calls including SSE streaming |
| `stores/app-store.ts` | Zustand store — sessions, streaming, recipes, plans |

---

## Structured Data Format (LLM ↔ App Contract)

The LLM outputs structured blocks that the app parses:

- **Recipe block**: `{{recipe id="recipe_1" title="..." source="spoonacular" ...}}Ingredients:\n- ...\n\nInstructions:\n1. ...{{/recipe}}`
- **Meal plan block**: `<<meal_plan title="..." start_date="..." end_date="...">\n  day date="2026-07-06"\n    meal slot="breakfast" recipe_id="recipe_1" servings="1"\n  /day\n/meal_plan>`

Parsed by `apps/api/src/utils/structured-data.ts`. This is critical — if you change the LLM prompt or the parser, both must stay in sync.

---

## External API Dependencies (all optional except LLM)

| API | Config Env Var | Used By | Fallback if Missing |
|-----|---------------|---------|-------------------|
| User's LLM | User-configured (encrypted in DB) | Chat, planning | App won't start |
| Spoonacular | `SPOONACULAR_API_KEY` | Recipe search | TheMealDB fallback |
| TheMealDB | `THEMEALDB_API_KEY` | Recipe search (free, no key needed) | LLM generates recipes |
| USDA FDC | `USDA_FDC_API_KEY` | Nutrition validation | Edamam fallback |
| Edamam | `EDAMAM_APP_ID`, `EDAMAM_APP_KEY` | Nutrition validation | Validation unavailable |

---

## Key Patterns & Gotchas

- **Auth (dev mode):** Every API request requires `X-User-Id` header. Default dev user UUID: `00000000-0000-4000-a000-000000000001`. Set in `NODE_ENV=development` or when `AUTH_SECRET` is missing. Unknown dev user ids are auto-provisioned on first request (`provisionUserMiddleware` → `UserService.ensureUser`, non-production only), so no DB seed is required.
- **LLM config resolution:** User DB config wins; if absent, `LLM_DEFAULT_*` env vars are used (session `llmConfigId` is then `null`). `GET /api/llm/status` reports `{ configured, source: 'user'|'env'|null }`.
- **Session context persistence:** Client edits (validated nutrition, drag-and-drop) are saved via `PATCH /api/chat/sessions/:id/context`; finalization reads this persisted context.
- **Validation flow:** `validateAllRecipes` in the web store runs before finalize. It prefers the BullMQ batch endpoint (`POST /api/validation/validate-batch` + `GET /status/:jobId` polling) and falls back to sequential sync validation when Redis is unavailable. Results are persisted to session context.
- **Rate limiting:** In-process fixed-window limiter (`middleware/rate-limit.ts`), keyed by user id, applied to `/api/chat/*`, `/api/validation/*`, `/api/recipes/*`. 429 with `Retry-After`/`X-RateLimit-*` headers.
- **Structured-data parser:** Tolerant to quote style, attribute order, whitespace, `-/*/•` bullets, and truncated blocks (salvage + strip). Keep prompt and parser in sync.
- **Lint/format:** Flat `eslint.config.mjs` at repo root (ESLint 9 + typescript-eslint), Prettier config `.prettierrc.json`. `npm run lint`, `npm run format`, `npm run format:check`.
- **TTL defaults:** Recipe cache = 7 days, Nutrition cache = 24 hours, General cache = 1 hour
- **Encryption keys:** `ENCRYPTION_KEY` must be 32 bytes as 64-char hex string. Generate with `openssl rand -hex 32`.
- **Redis is optional:** All cache/queue operations silently fail if Redis is unavailable.
- **Vitest workspace:** Config in root `vitest.workspace.ts` — runs tests across all packages.
- **ESM modules:** API package uses `"type": "module"`. All imports must include `.js` extension.
- **Docker dev:** Source code mounted as Docker volume — no rebuild needed on edit.

---

## Running the Dev Environment (Docker)

The entire dev environment runs in Docker. **Do not run `npm run dev` directly on the host.**

```bash
# Start everything (postgres + redis + api + web)
docker compose -f docker/docker-compose.yml up

# Start only specific services (e.g., if working on frontend only)
docker compose -f docker/docker-compose.yml up api web

# Restart a single service after editing configs
docker compose -f docker/docker-compose.yml restart web

# Run one-off commands (migrations, tests, etc.)
docker compose -f docker/docker-compose.yml run --rm app <command>

# Stop everything
docker compose -f docker/docker-compose.yml down
```

Source code is mounted as a volume — edits take effect immediately (Next.js HMR, tsx watch). No rebuild needed.

## Development Commands (inside Docker or one-off)

```bash
npm run dev          # turbo dev — starts all workspaces in dev mode
npm run build        # turbo build
npm run test         # turbo test
npm run lint         # turbo lint
npm run typecheck    # turbo typecheck
npm run format       # prettier --write over the whole repo
npm run format:check # prettier --check over the whole repo
npm run db:generate  # Drizzle Kit generate (migration SQL)
npm run db:push      # Drizzle Kit push (schema to DB)
npm run db:migrate   # Drizzle Kit migrate (apply migrations)
npm run db:studio    # Drizzle Kit studio (DB browser UI)
```

---

## Contribution Rules (enforced automatically)

| Guard | Where | What it does |
|-------|-------|--------------|
| Prettier | `pre-commit` hook (lint-staged) | Formats the staged files only |
| ESLint | `pre-commit` hook (lint-staged) | `eslint --fix` on the staged files |
| Commitlint | `commit-msg` hook | Requires a Conventional Commits message |

- Commit message format: `type(scope): subject`, where `type` is one of
  `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`,
  `chore`, `revert`. The scope is optional.
- The hooks are installed by `npm install` (the `prepare` script runs `husky`).
  If the hooks do not fire, run `npx husky` once.
- CI runs three jobs on every push and pull request: `quality` (lint +
  format check + typecheck), `test` (with Postgres and Redis services) and
  `build`. A green local `npm run lint && npm run format:check &&
  npm run typecheck && npm run test && npm run build` is the same bar.

### Environment variables and Turbo

Turbo filters the environment it hands to each task. `DATABASE_URL`,
`REDIS_URL`, `ENCRYPTION_KEY`, `AUTH_SECRET`, `NODE_ENV` and `LOG_LEVEL` are
declared in `globalEnv` in `turbo.json` (they are forwarded *and* become part
of the cache key); the optional third-party API keys are declared in
`globalPassThroughEnv`. If you add a new environment variable that a task
reads, add it there — otherwise it will be missing at runtime even though it
is present in the shell.

The Postgres integration test (`apps/api/src/__tests__/finalize-integration.test.ts`)
skips itself when `DATABASE_URL` is not set, so it silently never runs
unless that variable reaches the test task.


---

## For Deeper Context

See these docs for specific topics:
- `docs/README.md` — Full Docker setup, troubleshooting, env reference
- `docs/architecture.md` — Component responsibilities, data flow diagrams, agent layer, data integrity rules
- `docs/glossary.md` — All domain terms defined (Recipe Grounding, Validation Pipeline, etc.)
- `docs/PRD.md` — User stories, functional requirements, priorities
- `docs/technical-specification.md` — Data model, API contracts, security model
- `docs/api-integration-strategy.md` — External API fallback chains, key management
- `docs/ux-flow.md` — Complete end-to-end user flow diagrams
- `docs/implementation-roadmap.md` — Development phases and milestones
- `docs/llm-agent-contract.md` — Formal LLM ↔ backend contract: auth, conflicts, confirmation, idempotency, errors (read before touching agent-facing code)
- `docs/mcp-strategy.md` — MCP server design, tool catalog, error mapping

## Agent Skills

The repo ships **agent-facing skill markdown** under `agent-skills/rationo/` — the playbook any LLM agent reads to know how to use Rationo via MCP. Versioned with the API. OpenClaw users symlink it to `~/.openclaw/skills/rationo`; other agents point their skill loader at the directory.

Root file: `agent-skills/rationo/SKILL.md`. Topic files: `recipes.md`, `meal-plans.md`, `shopping-list.md`, `consumption-log.md`, `inventory.md`, `synthesis.md`, `reporting.md`. Rules: `principles.md`. Auth: `auth.md`.

When you change an API endpoint, update the matching skill topic in the same PR.
