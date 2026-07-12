# Implementation Roadmap — Rationo

## Phase 0: Foundation (Week 1-2)

| # | Task | Dependencies |
|------|----------------------------------------------|-------------|
| 0.1 | Initialize monorepo (Turborepo) | - |
| 0.2 | Configure TypeScript, ESLint, Prettier | 0.1 |
| 0.3 | Set up PostgreSQL + Drizzle ORM + initial schema + migration | 0.2 |
| 0.4 | Set up Redis | 0.2 |
| 0.5 | Auth setup (Clerk/Auth0) + sign-in/sign-up pages | 0.3 |
| 0.6 | Basic app layout (sidebar, header, main area) | 0.5 |
| 0.7 | GitHub Actions CI/CD | 0.2 |
| 0.8 | Docker Compose for local dev (PostgreSQL + Redis + app) | 0.3-0.4 |
| 0.9 | Open-source license (MIT/AGPL) + CONTRIBUTING.md | 0.1 |

**Exit criteria:** App boots locally with auth, PostgreSQL, Redis, and CI passing. Open-source repo ready.

## Phase 1: User Profile & Settings + LLM Config (Week 3-4)

| # | Task | Dependencies |
|------|-------------------------------------------------|-------------|
| 1.1 | `user_profiles` CRUD service | 0.3 |
| 1.2 | GET/PATCH /api/profile endpoints | 1.1 |
| 1.3 | Profile settings page UI | 1.2 |
| 1.4 | Dietary restrictions multi-select | 1.3 |
| 1.5 | Allergies/disliked ingredients input | 1.4 |
| 1.6 | Cuisine preferences selector | 1.5 |
| 1.7 | Calorie and macro target inputs | 1.5 |
| 1.8 | `user_llm_configs` table + encryption service (AES-256-GCM) | 0.3 |
| 1.9 | LLM Provider Service (config storage, decrypt, provider resolution) | 1.8 |
| 1.10 | GET/PUT/DELETE /api/llm/config endpoints | 1.9 |
| 1.11 | POST /api/llm/test connection endpoint | 1.9 |
| 1.12 | LLM settings UI (base URL, API key, model name, test button) | 1.10 |
| 1.13 | No-LLM-configured prompt/welcome screen | 1.12 |

**Exit criteria:** User can set profile fields AND configure + test their own LLM provider.

## Phase 2: Chat Service Core (Week 5-6)

| # | Task | Dependencies |
|------|-------------------------------------------------|-------------|
| 2.1 | `chat_sessions` CRUD service (with llm_config_id FK) | 1.9 |
| 2.2 | `chat_messages` service | 2.1 |
| 2.3 | Vercel AI SDK integration with dynamic LLM provider | 1.9 |
| 2.4 | SSE streaming endpoint for chat messages | 2.3 |
| 2.5 | Chat UI component (message list, input, streaming) | 2.4 |
| 2.6 | System prompt constructor (profile + LLM config -> prompt) | 2.3 |
| 2.7 | Wire frontend chat to backend endpoint | 2.5 |
| 2.8 | Conversation history loading on session reconnect | 2.2 |
| 2.9 | Error handling for LLM connection failures | 2.3 |

**Exit criteria:** User can start a chat session, send messages through their own LLM, and receive streaming responses seeded with their profile.

## Phase 3: Recipe Tools & Grounding + Structured Data (Week 6-8)

| # | Task | Dependencies |
|------|-------------------------------------------------|-------------|
| 3.1 | Spoonacular API client (complexSearch, detail, extract) | 0.3 |
| 3.2 | TheMealDB API client | 0.3 |
| 3.3 | Recipe Service with caching | 3.1 |
| 3.4 | `recipe_cache` table and Redis integration | 3.3 |
| 3.5 | LLM tool schema definitions (search_recipes, etc.) | 3.3 |
| 3.6 | Tool call execution handlers in Chat Service | 3.5 |
| 3.7 | Wire tool results back to LLM context | 3.6 |
| 3.8 | Structured data parser ({{recipe}}, {{meal_plan}} blocks) | 2.3 |
| 3.9 | Session context schema + management (recipes, plans, phase) | 2.1 |
| 3.10 | Recipe Card UI component (expand/collapse, source badge, stats) | 2.5 |
| 3.11 | Recipe selection mechanism (+Add to Meal Plan, Remove) | 3.10 |
| 3.12 | Recipe reference system (@recipe_N in chat input) | 3.10 |
| 3.13 | In-place card updates (same ID = update, new ID = append) | 3.10 |
| 3.14 | Recipe List tab with status badges (validated/pending/failed) | 3.11 |
| 3.15 | User confirmation flow ("Start Planning" button) | 3.14 |

**Exit criteria:** AI searches real databases for recipes, user can select them, flow proceeds to validation.

## Phase 4: Nutrition Validation Pipeline (Week 9-11)

| # | Task |
|------|-------------------------------------------------|
| 4.1 | USDA FDC API client (search + detail) |
| 4.2 | Edamam API client (nutrition analysis) |
| 4.3 | Ingredient parser (quantity/unit normalization) |
| 4.4 | Nutrition aggregation engine (sum + per-serving) |
| 4.5 | `nutrition_cache` table |
| 4.6 | Batch validation with BullMQ |
| 4.7 | Validation result formatting (claimed vs actual) |
| 4.8 | Nutrition Comparison UI component (side by side) |
| 4.9 | Accept/reject per recipe after validation |
| 4.10 | Warning display for low-confidence results |
| 4.11 | Return-to-conversation flow for rejected recipes |

**Exit criteria:** Full validation pipeline runs, results displayed, user can accept/reject.

## Phase 5: Meal Plan Timeline & Preview (Week 12-13)

| # | Task | Dependencies |
|------|-------------------------------------------------|-------------|
| 5.1 | Meal Plan Service (create, read, list) | 2.1 |
| 5.2 | Meal Plan Item creation (date, meal slot, recipe) | 5.1 |
| 5.3 | MealPlanPreviewCard component (summary, Apply/Modify buttons) | 3.8 |
| 5.4 | "Apply Plan" button logic (populates timeline context) | 3.9 |
| 5.5 | Meal Plan Timeline tab UI (day x slot grid) | 5.2 |
| 5.6 | Drag-and-drop (Available -> slot, slot -> slot) | 5.5 |
| 5.7 | Right-click context menu (Remove, Duplicate, Replace) | 5.6 |
| 5.8 | Recipe Picker for empty cell clicks | 5.7 |
| 5.9 | Date range picker for timeline | 5.5 |
| 5.10 | Daily total nutrition bar on timeline | 5.2 |
| 5.11 | Non-chat "Manual" meal plan creation path | 5.5 |
| 5.12 | Phase transition endpoint (POST /api/chat/:id/apply-plan) | 5.4 |

**Exit criteria:** User can see, apply, and manually edit the meal plan timeline with drag-and-drop.

## Phase 6: Meal Plan Finalization (Week 14)

| # | Task | Dependencies |
|------|-------------------------------------------------|-------------|
| 6.1 | Aggregate nutrition calculations (daily + total) | 5.1 |
| 6.2 | Finalization confirmation dialog | 5.5 |
| 6.3 | Wire finalization endpoint | 5.1 |
| 6.4 | Archive chat session on finalization | 4.7 |
| 6.5 | Meal Plan Detail page (day-by-day, recipes, nutrition) | 6.3 |
| 6.6 | Redirect on completion to plan detail | 6.5 |

**Exit criteria:** End-to-end flow works: chat -> recipes -> validate -> finalize -> persistent meal plan.

## Phase 7: Polish & Edge Cases (Week 15-16)

| # | Task |
|------|-------------------------------------------------|
| 7.1 | Error boundaries + toast notifications |
| 7.2 | Rate limit indicators (API availability warning) |
| 7.3 | Retry/fallback UX for failed validations |
| 7.4 | Graceful degradation when APIs are down |
| 7.5 | Admin monitoring dashboard (API usage, errors) |
| 7.6 | Structured logging (Pino/Sentry) |
| 7.7 | Loading states + skeleton components |
| 7.8 | Accessibility audit (keyboard nav, ARIA labels) |

## Phase 8: Testing & Launch (Week 17-18)

| # | Task |
|------|-------------------------------------------------|
| 8.1 | Unit tests (Vitest) -- services, pipelines |
| 8.2 | Integration tests -- API endpoints |
| 8.3 | E2E tests (Playwright) -- full user journey |
| 8.4 | Security audit (API key exposure, auth, injection) |
| 8.5 | Production Docker Compose |
| 8.6 | Deployment config (Fly.io / Railway) |
| 8.7 | User documentation + in-app onboarding |
| 8.8 | Beta launch (invite-only) |

**Exit criteria:** All tests passing, deployed to staging, beta users invited.

## Risk Register

| Risk | Likelihood | Impact | Mitigation |
|-------------------------------------|-----------|--------|-----------------------------------------------|
| Spoonacular cost increases | Medium | High | TheMealDB + caching as primary fallback |
| USDA unreliable for branded foods | Medium | Medium | Edamam fallback; confidence labels |
| LLM hallucinates recipes | High | High | System prompt enforcement; tool call validation; source badges |
| Slow validation (>10s per recipe) | Medium | Medium | Async processing with status updates |
| Rate limits hit during peak | Medium | Medium | Redis limiter; BullMQ queue; backup keys |
| Recipe data inconsistency | Low | Medium | Normalize per-serving; show diff; user adjust |
| User provides invalid LLM endpoint | Medium | High | Connection test; graceful error; fallback chain |
| LLM doesn't support tool calling | Medium | High | Tool calling check in test endpoint; warn user |
| User exposes API key via config UI | Low | High | Mask key in UI; encrypt at rest; no client-side access |
| Self-hosted infra maintenance burden | Low | Medium | Docker Compose single command; minimal deps |
| LLM outputs malformed structured data | Medium | High | Graceful fallback to raw text; validation in parser; retry prompt |
| Drag-and-drop complexity in browser | Low | Medium | Use proven library (dnd-kit); test across browsers |
| Recipe card parsing fails on edge cases | Medium | Medium | Strict regex; fallback to text display; user can edit inline |