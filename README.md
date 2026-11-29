# Rationo — AI-Powered Meal Planning App

**Open-source · Self-hosted · Bring-your-own LLM**

Rationo is an AI meal planning assistant. You bring your own LLM (OpenAI, Ollama, Groq, etc.),
and Rationo handles recipe discovery, nutrition validation, and meal plan organization.

---

## Architecture

```
┌──────────────────────────────────────────────────────┐
│                   Web (Next.js 15)                    │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────┐   │
│  │ Chat Tab │  │ Recipes  │  │ Meal Plan Tab    │   │
│  │ (SSE)    │  │ Tab      │  │ (Timeline + DnD) │   │
│  └────┬─────┘  └────┬─────┘  └────────┬─────────┘   │
└───────┼──────────────┼────────────────┼───────────────┘
        │              │                │
┌───────▼──────────────▼────────────────▼───────────────┐
│                   API (Hono.js)                        │
│  ┌─────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ │
│  │ Chat    │ │ Recipe   │ │Validation│ │ Meal     │ │
│  │ Service │ │ Service  │ │ Pipeline │ │ Plan     │ │
│  └────┬────┘ └────┬─────┘ └─────┬────┘ └────┬─────┘ │
│       │           │             │           │        │
│  ┌────▼───────────▼─────────────▼───────────▼──────┐ │
│  │            LLM Provider Service                   │ │
│  │         (OpenAI-compatible router)                │ │
│  └───────────────────┬──────────────────────────────┘ │
└──────────────────────┼────────────────────────────────┘
                       │
               ┌───────▼────────┐
               │   User's LLM   │
               │  (OpenAI API,  │
               │   Ollama, etc) │
               └────────────────┘
```

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Next.js 15 (App Router), React 19, Zustand, Tailwind CSS 4 |
| Backend | Hono.js (Node.js), Vercel AI SDK |
| Database | PostgreSQL 16 + Drizzle ORM |
| Cache | Redis 7 (optional — app degrades gracefully) |
| Queue | BullMQ (optional — for batch validation) |
| Auth | Dev mode: `X-User-Id` header / Production: Clerk-ready |
| Runtime | Node.js >= 22, npm 11 |

---

## Prerequisites

- **Docker** and **Docker Compose** (v2, included with Docker Desktop)
- **An LLM API key** — OpenAI, Groq, Together AI, Ollama (local), or any OpenAI-compatible endpoint

> No Node.js, npm, or any other runtime is needed on your host. Everything runs in containers.

---

## Local Development Setup

### Quick start (one-shot script)

```bash
bash scripts/setup-dev.sh
```

This single command builds the Docker image, starts PostgreSQL and Redis, runs
migrations, seeds a dev user, and starts the API (port 3001) and Web (port 3000) servers.

Open **http://localhost:3000** in your browser and you're ready.

---

### Manual step-by-step

#### 1. Clone and configure

```bash
git clone https://github.com/your-org/rationo.git
cd rationo
cp .env.example .env
```

Edit `.env` with your settings. At minimum:

```
ENCRYPTION_KEY=<run: openssl rand -hex 32>
LLM_DEFAULT_API_KEY=sk-your-openai-key
LLM_DEFAULT_MODEL=gpt-4o
```

Full env reference:

| Variable | Required | Purpose |
|----------|----------|---------|
| `ENCRYPTION_KEY` | Yes | AES-256-GCM key (64 hex chars) for encrypting user API keys |
| `LLM_DEFAULT_API_KEY` | No | Default LLM key if user hasn't configured their own |
| `LLM_DEFAULT_BASE_URL` | No | Default LLM base URL |
| `LLM_DEFAULT_MODEL` | No | Default model name |
| `SPOONACULAR_API_KEY` | No | Recipe database search |
| `USDA_FDC_API_KEY` | No | Nutrition validation (primary source) |
| `EDAMAM_APP_ID` | No | Nutrition validation fallback |
| `EDAMAM_APP_KEY` | No | Nutrition validation fallback |

> `DATABASE_URL` and `REDIS_URL` are set automatically by the compose file
> using Docker-internal hostnames (`postgres` / `redis`). The `.env` values are
> ignored by the Docker services (they're only used if you run outside Docker).

#### 2. Build the Docker image

```bash
docker compose -f docker/docker-compose.yml build app
```

This installs all npm dependencies inside the image. Source code is mounted
as a volume at runtime, so you don't need to rebuild after edits.

#### 3. Start infrastructure (PostgreSQL + Redis)

```bash
docker compose -f docker/docker-compose.yml up -d postgres redis
```

#### 4. Run database migrations

```bash
docker compose -f docker/docker-compose.yml run --rm app sh -c "cd packages/database && npx drizzle-kit push"
```

This creates 11 tables: `users`, `user_profiles`, `user_llm_configs`,
`chat_sessions`, `chat_messages`, `recipes`, `meal_plans`, `meal_plan_items`,
`shopping_list_items`, `nutrition_cache`, `recipe_cache`.

#### 5. Seed a dev user

```bash
docker compose -f docker/docker-compose.yml exec postgres psql -U rationo -d rationo -c "
INSERT INTO users (id, email, name)
VALUES ('00000000-0000-4000-a000-000000000001', 'dev@example.com', 'Dev User')
ON CONFLICT DO NOTHING;
"
```

The app uses dev auth mode: the web client sends `X-User-Id: 00000000-0000-4000-a000-000000000001`
on every request, and the API trusts it in development.

#### 6. Start the dev servers

```bash
docker compose -f docker/docker-compose.yml up -d api web
```

The API runs on **port 3001** and the Web UI on **port 3000**.

#### 7. Open the app

1. Open **http://localhost:3000** in your browser
2. Enter your LLM provider details (e.g., `https://api.openai.com/v1`, `sk-...`, `gpt-4o`)
3. Click "Test Connection" to verify, then "Save & Continue"

> **Ollama users**: Use `http://host.docker.internal:11434/v1` as the base URL
> (Docker can't reach `localhost` on the host by default).

---

## Testing the Full Flow

Once the app loads, the end-to-end workflow is:

1. **Chat** — Describe your meal preferences ("I want high-protein meals for 5 days")
2. **Recipe suggestions** — The AI uses `search_recipes` tool to find real recipes
3. **Recipe review** — Switch to "Recipes" tab to see collected recipes
4. **Validate** — Click "Validate" on each recipe to check nutrition against USDA/Edamam
5. **Plan** — Click "Start Planning" when ready, ask the AI to create a schedule
6. **Preview** — The proposed plan appears as a card in Chat; click "Apply Plan"
7. **Edit** — Switch to "Meal Plan" tab to drag-drop, right-click for context menu
8. **Finalize** — Click "Finalize Plan", confirm, and you're redirected to the saved plan

---

## External APIs (all optional)

The app degrades gracefully if APIs are missing:

| API | Purpose | Without it |
|-----|---------|-----------|
| User's LLM | AI conversation engine | App won't start |
| Spoonacular | Recipe database search | Falls back to TheMealDB |
| TheMealDB | Recipe database fallback | AI generates recipes (marked as AI) |
| USDA FDC | Nutrition validation primary | Falls back to Edamam |
| Edamam | Nutrition validation fallback | Validation shows "no source" |
| Redis | Caching + BullMQ queue | Cache disabled, sync validation only |

---

## Project Structure

```
rationo/
├── apps/
│   ├── api/                # Hono.js API server
│   │   └── src/
│   │       ├── llm/        # LLM provider, tools, system prompt
│   │       ├── routes/     # HTTP route handlers
│   │       ├── services/   # Business logic (chat, validation, queue)
│   │       ├── utils/      # Cache, encryption, parsers, API clients
│   │       ├── middleware/  # Auth, logging, error handling
│   │       ├── types/      # Zod validation schemas
│   │       └── index.ts    # Entry point (migrations + server start)
│   └── web/                # Next.js 15 frontend
│       └── src/
│           ├── app/        # Pages (profile, settings, meal-plans)
│           ├── components/ # UI components (chat, recipes, meal-plan)
│           ├── stores/     # Zustand state management
│           └── lib/        # API client
├── packages/
│   ├── database/           # Drizzle schema + migration runner
│   │   ├── src/
│   │   └── drizzle/        # Generated SQL migrations
│   └── shared/             # TypeScript types shared between packages
├── docker/                 # Single Dockerfile + unified Docker Compose
└── docs/                   # Architecture, PRD, UX flow docs
```

---

## Common Commands

All commands run inside Docker containers — no host Node.js required.

```bash
# Run one-off commands via the "app" service
docker compose -f docker/docker-compose.yml run --rm app <command>

# Examples:
docker compose -f docker/docker-compose.yml run --rm app npm run test
docker compose -f docker/docker-compose.yml run --rm app npm run typecheck
docker compose -f docker/docker-compose.yml run --rm app npm run lint
docker compose -f docker/docker-compose.yml run --rm app sh

# Database
docker compose -f docker/docker-compose.yml run --rm app sh -c "cd packages/database && npx drizzle-kit generate"
docker compose -f docker/docker-compose.yml run --rm app sh -c "cd packages/database && npx drizzle-kit push"
docker compose -f docker/docker-compose.yml run --rm app sh -c "cd packages/database && npx drizzle-kit migrate"
docker compose -f docker/docker-compose.yml run --rm app sh -c "cd packages/database && npx drizzle-kit studio"

# View logs
docker compose -f docker/docker-compose.yml logs -f api
docker compose -f docker/docker-compose.yml logs -f web
```

---

## Troubleshooting

### "ECONNREFUSED :5432" or Redis connection errors

Make sure PostgreSQL and Redis are running:
```bash
docker compose -f docker/docker-compose.yml ps
```

### Migration fails on startup

The API runs migrations automatically on startup. If they fail, run them manually
via the `app` service:

```bash
docker compose -f docker/docker-compose.yml run --rm app sh -c "cd packages/database && npx drizzle-kit push"
```

### "Recipe not found in context during finalization"

This warning is logged when a meal plan references a recipe ID that isn't in the session
context. Occurs if recipes were removed from context before finalizing. The system
skips those meal slots.

### LLM connection test fails

Verify your API key and base URL. For Ollama locally, use:
- Base URL: `http://host.docker.internal:11434/v1` (Docker) or `http://localhost:11434/v1`
- Model: `llama3` or whatever model you have pulled

---

## License

MIT — see [LICENSE](LICENSE).