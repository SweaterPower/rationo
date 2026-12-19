# AGENTS.md — Rationo Project Overview

AI coding agent instructions. This file provides compact but dense project context.
See `docs/` for deeper details on specific topics.

---

## Project Identity

**rationo** — Meal planning app. Open-source, self-hosted, agent-ready via MCP.

- **License:** MIT
- **Package:** `rationo@0.1.0` — private npm workspace (npm workspaces + Turborepo)
- **Node:** >= 22.0.0, npm 11
- **Runtime:** Node.js (API via Hono.js), Next.js 15 (web), PostgreSQL 16, Redis 7 (optional)
- **Language:** TypeScript 5.8 (strict mode, ESNext modules, bundler resolution)

---

## Tech Stack (precise versions)

| Layer | Technology | Version | Purpose |
|-------|-----------|---------|---------|
| API framework | Hono.js | ^4.7 | Routes, middleware, validation |
| Web framework | Next.js | ^15.3 | App Router, RSC, standalone output |
| React | — | ^19.1 | UI rendering |
| ORM | Drizzle ORM | ^0.43 | PostgreSQL schema & queries |
| DB driver | `postgres` | ^3.4 | Postgres.js — lightweight, prepared statements |
| DB toolkit | Drizzle Kit | ^0.30 | Migrations, push, generate, studio |
| Cache/Queue | Redis via ioredis | ^5.6 | Cache + BullMQ for async validation |
| Queue | BullMQ | ^5.48 | Batch recipe validation jobs |
| Validation | Zod | ^3.24 | Runtime schema validation |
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

8 tables via Drizzle ORM + PostgreSQL 16:

| Table | Key Columns | Notes |
|-------|------------|-------|
| `users` | id, email, name, clerkId | Users |
| `user_profiles` | userId (FK, unique), dietaryRestrictions[], allergies[], dislikedIngredients[], preferredCuisines[], dailyCalorieTarget, proteinPct, fatPct, carbPct, mealsPerDay | 1:1 with users |
| `recipes` | userId (FK), sourceId, sourceType, sourceUrl, title, ingredients (JSONB), instructions[], nutritionClaimed (JSONB), nutritionValidated (JSONB), version, deletedAt | Canonical recipe store, owner-scoped |
| `meal_plans` | userId, title, startDate, endDate, status, dailyNutritionTotals (JSONB), totalNutrition (JSONB), version, deletedAt | Date range + aggregate nutrition |
| `meal_plan_items` | mealPlanId, recipeId, date, mealSlot, servingsPlanned, notes, deletedAt | Unique per (plan, date, slot) while live |
| `shopping_list_items` | mealPlanId (FK), name, quantity, unit, category, checked, sortOrder, deletedAt | Derived from plan ingredients; regenerating preserves checked state |
| `nutrition_cache` | cacheKey (unique), ingredientName, nutritionData (JSONB), source, expiresAt | USDA/Edamam results cache |
| `recipe_cache` | cacheKey (unique), cacheType, responseData (JSONB), expiresAt | Spoonacular/MealDB search cache |

**Database client singleton** (`packages/database/src/client.ts`): lazy-init drizzle instance via `getDb()`, reused across the app.

---

## Agent Layer (planned, not implemented)

There is **no LLM in this repo**. Everything an agent will do goes through MCP:

- `docs/mcp-strategy.md` — MCP server design (`rationo-mcp`), tool catalog, secret isolation
- `docs/llm-agent-contract.md` — auth, conflicts, confirmation, idempotency, error mapping
- `agent-skills/rationo/` — the agent playbook (markdown, OpenClaw-installable)

The MCP server itself does not exist yet: no dependency, no package, no code. Until
it does, the only clients are the REST API and the web UI.

---

## API Routes & Services

### Routes (`apps/api/src/routes/`)

| Route | File | Purpose |
|-------|------|---------|
| `/api/profile/*` | `profile.ts` | GET/PATCH user dietary preferences |
| `/api/recipes/*` | `recipes.ts` | POST /search (Spoonacular→TheMealDB fallback), GET /:id, POST /extract (URL) |
| `/api/planner/*` | `planner.ts` | Recipes CRUD, plan CRUD, plan items, shopping list; `Idempotency-Key` replay and optimistic concurrency |
| `/api/validation/*` | `validation.ts` | POST /validate-recipe (sync), POST /validate-batch (async via BullMQ), GET /status/:jobId |
| `/api/meal-plans/*` | `meal-plans.ts` | GET list, GET /:id with recipe data, GET /:id/nutrition |

### Services (`apps/api/src/services/`)

| Service | File | Purpose |
|---------|------|---------|
| `UserProfileService` | `index.ts` | CRUD for user dietary preferences |
| `MealPlanService` | `index.ts` | Read-side meal plan access for `/api/meal-plans` |
| `PlannerService` | `planner/service.ts` | Owns the write path: recipes, plans, plan items, shopping lists |
| `ValidationService` | `validation-service.ts` | Validates recipes against USDA FDC (primary) → Edamam (fallback), aggregating per-serving nutrition |
| `ValidationQueue` | `validation-queue.ts` | BullMQ worker for async batch validation (concurrency: 5) |

---

## Core Flow (planner, no LLM)

1. **Recipes** — created by hand via `/api/planner/recipes` or imported; owned by a user
2. **Plans** — a date range via `/api/planner/plans`
3. **Plan items** — a recipe placed in a (date, slot) cell; one live meal per cell
4. **Shopping list** — derived from plan items × servings; regenerating keeps `checked`
5. **Validation** — optional nutrition check against USDA → Edamam

There is no session state machine and no streaming endpoint.

---

## Frontend Structure (`apps/web/src/`)

| Path | Purpose |
|------|---------|
| `app/page.tsx` | Redirects to `/planner` |
| `app/planner/layout.tsx` | Sidebar shell (Plans, Recipes, Profile) |
| `app/planner/page.tsx` | Plan list + create plan |
| `app/planner/plans/[id]/page.tsx` | Plan detail: grid, items, shopping list |
| `app/planner/recipes/page.tsx` | Recipe list + create/edit form |
| `app/profile/page.tsx` | User dietary preferences form |
| `app/auth/sign-in/` | Auth pages (placeholder) |
| `app/auth/sign-up/` | Auth pages (placeholder) |
| `app/meal-plans/`, `app/meal-plans/[id]/` | Legacy redirects to `/planner` |
| `components/ErrorBoundary.tsx` | Root error boundary |
| `lib/planner-api.ts` | `PlannerClient` — recipes, plans, items, shopping list |
| `lib/profile-api.ts` | `ProfileClient` — profile read/update |
| `lib/http.ts` | Shared request plumbing (`requestJson`) |

---

## External API Dependencies (all optional)

| API | Config Env Var | Used By | Fallback if Missing |
|-----|---------------|---------|-------------------|
| Spoonacular | `SPOONACULAR_API_KEY` | Recipe search | TheMealDB fallback |
| TheMealDB | `THEMEALDB_API_KEY` | Recipe search (free, no key needed) | Search returns empty |
| USDA FDC | `USDA_FDC_API_KEY` | Nutrition validation | Edamam fallback |
| Edamam | `EDAMAM_APP_ID`, `EDAMAM_APP_KEY` | Nutrition validation | Validation unavailable |

---

## Key Patterns & Gotchas

- **Auth (dev mode):** Every API request requires `X-User-Id` header. Default dev user UUID: `00000000-0000-4000-a000-000000000001`. Set in `NODE_ENV=development` or when `AUTH_SECRET` is missing. Unknown dev user ids are auto-provisioned on first request (`provisionUserMiddleware` → `UserService.ensureUser`, non-production only), so no DB seed is required.
- **Idempotency & concurrency:** Planner mutations accept `Idempotency-Key` for safe retries (`middleware/idempotency.ts`) and `version` for optimistic concurrency. These exist for the future agent layer — keep them working.
- **Validation flow:** `POST /api/validation/validate-recipe` runs one synchronous nutrition pass; `/validate-batch` enqueues BullMQ jobs and `/status/:jobId` polls them.
- **Rate limiting:** In-process fixed-window limiter (`middleware/rate-limit.ts`), keyed by user id, applied to `/api/validation/*`, `/api/recipes/*`, `/api/planner/*`. 429 with `Retry-After`/`X-RateLimit-*` headers.
- **Lint/format:** Flat `eslint.config.mjs` at repo root (ESLint 9 + typescript-eslint), Prettier config `.prettierrc.json`. `npm run lint`, `npm run format`, `npm run format:check`.
- **TTL defaults:** Recipe cache = 7 days, Nutrition cache = 24 hours, General cache = 1 hour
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
`REDIS_URL`, `AUTH_SECRET`, `NODE_ENV` and `LOG_LEVEL` are
declared in `globalEnv` in `turbo.json` (they are forwarded *and* become part
of the cache key); the optional third-party API keys are declared in
`globalPassThroughEnv`. If you add a new environment variable that a task
reads, add it there — otherwise it will be missing at runtime even though it
is present in the shell.

The test suite is unit-level with mocked services — no database is needed.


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

---

## Standing Orders — автономные смены (RATIONO AUTONOMOUS PROGRAM)

Эти правила обязательны для каждого автоматического запуска (automation `rationo-shift`, `rationo-review`) и для любой сессии, работающей по бэклогу. Хозяин не читает код — качество обеспечивают гейты и ревью, а не глаза человека.

### Трекер

- Единственный источник «что делать» — Workboard OpenClaw, доска `rationo` (инструменты `workboard_*`; CLI `openclaw workboard list --board rationo`). `docs/backlog.md` — исторический архив (миграция 2026-12-19): не читать его для поиска задач и не обновлять.
- В начале смены: прочитай этот блок, затем карточки доски `rationo` в Workboard (`workboard_list` / `workboard_read`), и только релевантные задаче доки. Не читай весь репозиторий.
- Взял задачу → карточка в `running` (`workboard_claim`). Закончил → `review` (не `done`!). `done` ставит только ревьюер.
- Каждое событие — комментарий в карточке (`workboard_comment`), 1–2 строки.

### Роли и модели

- **Worker** (смены `rationo-shift`, `rationo-shift-mimo`): модель не выбирает и нигде не передаёт — смена идёт на модели по умолчанию из настроек OpenClaw (с 09.12.2026 провайдер DeepSeek Platform, `deepseek/deepseek-flash`). Колонка `model` в бэклоге — только имя лейна (`flash`/`solar`/`mimo`, историческое): она решает, какой триггер возьмёт задачу, а не какую модель звать. Вручную модель тоже не задавай.
- **Reviewer** (`rationo-review`): читает `git show` коммитов задачи, проверяет ровно три вещи: (1) нарушение контрактов из `docs/llm-agent-contract.md` и `docs/architecture.md`; (2) отсутствие тестов на новое поведение; (3) выход за scope задачи. Вердикт: `done` или возврат в `todo` с причиной в журнале. Не рефакторит и не правит код сам.
- **Manager** (`rationo-manager`): тимлид между заказчиком и командой. Следит, чтобы очередь не вставала: пустую очередь превращает в итоговый отчёт с вариантами дальнейшей работы, зависшие `blocked`/`failed` — в напоминание и предложение, ответ заказчика — в строки бэклога. Полный регламент — `docs/manager-playbook.md`. Код не пишет, `done` не ставит.
- Если смена нечего взять — это НЕ повод молчать всей системе: менеджер получает событие «очередь пуста» отдельной automation и отвечает за следующий шаг.
- Мелкие механические подзадачи (саммари, форматирование) делегируй субагенту — он унаследует модель по умолчанию из настроек OpenClaw.

### Можно без спроса

- Читать код и доки; править файлы в пределах scope задачи; писать тесты.
- Гонять гейты и dev-стенд (docker compose), ходить curl'ом в локальный API с dev-заголовком `X-User-Id: 00000000-0000-4000-a000-000000000001`.
- Коммитить локально: один коммит = одна задача, Conventional Commits, в теле `Task: R-x.y`.
- Обновлять статус и комментарии карточки в Workboard (доска `rationo`), дописывать `docs/decisions.md`.

### Спросить хозяина (статус `blocked` + запись в журнале + вопрос в чат «Rationo: вопросы»)

Любой вопрос из этого списка отправляй ОБЯЗАТЕЛЬНО в чат вопросов инструментом `sessions_send`:

```
sessions_send(sessionKey="agent:main:dashboard:7fffffa8-1a75-4ce7-9011-81eba9909d69", mode="followup", message="<вопрос по форме ниже>")
```

Форма вопроса (чтобы хозяин мог ответить одной строкой):

```
⚠️ Вопрос по R-x.y: <одна строка — суть>
Почему встал: <1–2 строки>
Мой совет: <одна строка>
Варианты ответа: 1) … 2) … 3) …
```

После отправки поставь задаче `blocked`, запиши вопрос в журнал. В отчёте смены обязательно укажи строку «Вопрос отправлен в чат вопросов».

Поводы для вопроса:

- Новая npm-зависимость (кроме официально выбранного MCP SDK для R-3.1 — он согласован).
- Миграция, меняющая схему БД (кроме явно описанной в accept задачи).
- Удаление эндпоинтов, кода или данных; любые необратимые действия.
- Изменение docker-compose, `.env`, CI-конфигов, портов.
- Платные вызовы внешних API (Spoonacular/Edamam сверх бесплатных лимитов).
- Выход за scope задачи, изменение контрактов в `docs/`, архитектурная развилка.

### Нельзя

- `git push` (авторизация GitHub не подключена; появится отдельное разрешение).
- Трогать зафиксированные docker-фиксы (именованные volume'ы node_modules, `PORT: '3000'` для web).
- Попутный рефакторинг вне задачи.
- Ставить задаче `done` в обход ревью; брать `failed`-задачи; более 3 попыток на задачу.

### Definition of Done (для перевода в `review`)

1. Код + тесты на новое поведение в пределах scope.
2. Гейты зелёные, с обходом кеша:
   `docker compose -f docker/docker-compose.yml run --rm -T app sh -c "TURBO_FORCE=true npm run lint && npm run format:check && TURBO_FORCE=true npm run typecheck && TURBO_FORCE=true npm run test"`
   плюс `TURBO_FORCE=true npm run build`, если менялся код (не только доки).
3. Поведение проверено вживую (curl/браузер), а не только по логам — если задача про поведение API/UI.
4. Один коммит с `Task: R-x.y`; статус и журнал обновлены.

### Отчёт смены (читает хозяин — пиши по-человечески)

Отчёт приходит в чат «Rationo: отчёты». Хозяин не читает код и не знает сокращений — пиши как доклад коллеге:

```
✅ R-x.y — <заголовок: что сделано одной фразой>

Что было: <1–2 строки простым языком — какая была задача>
Что сделал: <2–4 строки — что именно получилось, зачем это нужно>
Проверки: тесты (N шт.), сборка, живая проверка <что проверил и как — по-человечески>

Дальше: <одна строка — что возьмёт следующая смена>
```

Правила:

- Заголовок — первая строка, с эмодзи-статусом: ✅ сделано / 🔎 на ревью / ⛔ заблокировано.
- Никаких списков файлов и имён функций без нужды. Файлы перечисляй, только если хозяину это что-то скажет.
- Гейты пиши одной строкой («все проверки зелёные»), детали — только при провале.
- Если отправлял вопрос в чат вопросов — строка «Вопрос отправлен в чат вопросов» обязательна.

Пиши только по завершении задачи или при `blocked`. Пустая смена (нечего брать) — молчи.

### Экономия

- Не читай файлы целиком, если нужен фрагмент. Не держи в контексте больше одной задачи.
- Не вызывай модель для проверки «есть ли работа» — смотри `openclaw workboard list --board rationo --status todo` (старый `scripts/backlog-check.mjs` и `docs/backlog.md` — архив, конвейер заморожен).
- Если задача не решается за 3 попытки — `failed`, запись в журнал, стоп.
