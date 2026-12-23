# Rationo — Meal Planning App

**Open-source · Self-hosted · Agent-ready**

Rationo is a meal planner. You create recipes by hand or import them, place them
into a date/slot grid, and get a shopping list with nutrition rolled up from the
plan. Recipe search and nutrition validation use optional external APIs.

There is no built-in LLM and no chat UI: an agent (OpenClaw, Claude Desktop,
Cursor, …) drives Rationo over MCP instead. That layer exists: `packages/mcp/`
ships `rationo-mcp`, a stdio MCP server with 20 tools mapped onto the REST API
(planner CRUD plus external recipe search, import and nutrition validation),
and `agent-skills/rationo/` is the playbook that teaches an agent to use them.
See `docs/mcp-strategy.md` and `docs/llm-agent-contract.md` for the design.

The web UI and the REST API are the only things you need to run the app; MCP is
an opt-in extra for agents.

---

## Architecture

```
┌──────────────────────────────────────────────────────┐
│                   Web (Next.js 15)                    │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────┐   │
│  │ Planner  │  │ Recipes  │  │ Plan Detail      │   │
│  │ (grid)   │  │ (CRUD)   │  │ (+ shopping)     │   │
│  └────┬─────┘  └────┬─────┘  └────────┬─────────┘   │
└───────┼──────────────┼────────────────┼───────────────┘
        │              │                │
┌───────▼──────────────▼────────────────▼───────────────┐
│                   API (Hono.js)                        │
│  ┌─────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ │
│  │ Planner │ │ Recipe   │ │Validation│ │ Meal     │ │
│  │ Service │ │ Search   │ │ Pipeline │ │ Plan     │ │
│  └────┬────┘ └────┬─────┘ └─────┬────┘ └────┬─────┘ │
└───────┼───────────┼─────────────┼───────────┼─────────┘
        │           │             │           │
        │     ┌─────▼──────┐  ┌───▼──────┐    │
        │     │ Spoonacular│  │ USDA /   │    │
        │     │ /TheMealDB │  │ Edamam   │    │
        │     └────────────┘  └──────────┘    │
        └──────────────► PostgreSQL ◄─────────┘
```

Agents: `Agent (MCP client) → rationo-mcp (packages/mcp) → this REST API`.

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Next.js 15 (App Router), React 19, Tailwind CSS 4 |
| Backend | Hono.js (Node.js) |
| Database | PostgreSQL 16 + Drizzle ORM |
| Cache | Redis 7 (optional — app degrades gracefully) |
| Queue | BullMQ (optional — for batch validation) |
| Auth | Dev mode: `X-User-Id` header / Production: Clerk-ready |
| Runtime | Node.js >= 22, npm 11 |

---

## Prerequisites

- **Docker** and **Docker Compose** (v2, included with Docker Desktop)

Nothing else. No LLM key, no Node.js on the host.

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

Every variable in `.env` is optional — the app starts with an empty config and
degrades gracefully.

Full env reference:

| Variable | Required | Purpose |
|----------|----------|---------|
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

This creates 8 tables: `users`, `user_profiles`, `recipes`, `meal_plans`,
`meal_plan_items`, `shopping_list_items`, `nutrition_cache`, `recipe_cache`.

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

Open **http://localhost:3000** — it redirects to the planner. No setup wizard,
no API key prompt.

---

## Running it on your own machine (personal self-hosted)

For everyday use on one machine — your own server or a home box — there is a
separate stack that needs Docker and Node.js ≥ 22 (the launcher below is a Node
script; everything else runs in containers) and prints the URL when it is up.
No editor and no secrets to invent:

```bash
git clone <repo> rationo && cd rationo
node scripts/selfhost-up.mjs
```

What that one command does:

- creates `docker/.env.selfhost` (mode `600`, git-ignored) with a random
  Postgres password and a random `AUTH_SECRET` — once: an existing file is
  never rewritten, because the database volume already holds that password;
- builds and starts the stack in the background (`docker/docker-compose.selfhost.yml`,
  which reuses `docker/Dockerfile.prod`);
- waits until every service reports *healthy* and prints `http://127.0.0.1:3000/`.

Your data lives in the named volumes `rationo-selfhost_pgdata` and
`rationo-selfhost_redisdata`, not in the checkout: `git pull` and a rebuild
(just run the same command again) keep everything. `down` keeps the volumes;
only `down -v` deletes the database.

By default only the UI and the API are published, and only on `127.0.0.1`;
Postgres and Redis publish nothing. That is on purpose: the supported way to
put it on the internet is an existing nginx in front of `127.0.0.1:3000` and
`/api` → `127.0.0.1:3001` (VPS, your own certificate) — step-by-step in
[docs/self-host.md](docs/self-host.md#public-server-vps-with-your-own-nginx).
The browser is told to call "/api" on whatever address it opened the app on, so
no domain is baked into the image. For another device on the same network, use
an SSH tunnel rather than publishing the ports. Ports already in use: change
`WEB_PORT` / `API_PORT` in `docker/.env.selfhost`.

There is no login screen in front of it yet (that is R-7.2) — behind nginx, put
it up only on a machine you are willing to have touched.

Updating, rolling back, where the data lives, changing `AUTH_SECRET`: the
runbook is [docs/self-host.md](docs/self-host.md).

**Backups.** Your data is one disk away from gone until you back it up:

```bash
scripts/backup.sh                         # one dump into ./backups
node docker/verify-backup-restore.mjs     # prove it restores, into a throwaway DB
```

Daily backups are a systemd timer (`docker/systemd/rationo-backup.*`) or a
cron line; restoring on the same machine or on a fresh one is
`scripts/restore.sh <dump> --restart-api`. Full instructions, retention and the
"new machine" walkthrough: [docs/backup-restore.md](docs/backup-restore.md).

For reference and for CI:

```bash
node docker/verify-selfhost-compose.mjs      # stack invariants, no containers started
node scripts/selfhost-env.mjs --force        # rotate AUTH_SECRET (+ prints the caveat)
docker compose -f docker/docker-compose.selfhost.yml --env-file docker/.env.selfhost down
```

---
## Testing the Full Flow

The end-to-end workflow is:

1. **Recipes** — Create a recipe by hand (title, ingredients, instructions) or search one
2. **Plan** — Create a plan for a date range, then place recipes into (date, slot) cells
3. **Adjust** — Move or remove meals; one meal per (plan, day, slot) is enforced
4. **Shopping list** — Regenerate it from the plan; checked items survive regeneration
5. **Nutrition** — Validate ingredients against USDA/Edamam to replace claimed values

---

## External APIs (all optional)

The app degrades gracefully if APIs are missing:

| API | Purpose | Without it |
|-----|---------|-----------|
| Spoonacular | Recipe database search | Falls back to TheMealDB |
| TheMealDB | Recipe database fallback | Search returns empty |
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
│   │       ├── planner/    # Planner service, shopping list, validation
│   │       ├── routes/     # HTTP route handlers
│   │       ├── services/   # Business logic (profile, plans, validation, queue)
│   │       ├── utils/      # Cache, parsers, API clients
│   │       ├── middleware/  # Auth, logging, error handling
│   │       ├── types/      # Zod validation schemas
│   │       └── index.ts    # Entry point (migrations + server start)
│   └── web/                # Next.js 15 frontend
│       └── src/
│           ├── app/        # Pages (planner, profile, auth)
│           ├── components/ # Shared UI components
│           └── lib/        # API clients (planner, profile, http)
├── packages/
│   ├── database/           # Drizzle schema + migration runner
│   │   ├── src/
│   │   └── drizzle/        # Generated SQL migrations
│   ├── mcp/                # rationo-mcp — stdio MCP server over the REST API
│   │   └── src/
│   └── shared/             # TypeScript types shared between packages
├── agent-skills/rationo/   # Agent playbook (skill markdown, install instructions)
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

### Search returns no recipes

`/api/recipes/search` needs `SPOONACULAR_API_KEY` for full search; without it the
TheMealDB fallback handles plain name lookups only.

### Validation shows "no source"

Neither `USDA_FDC_API_KEY` nor `EDAMAM_APP_ID`/`EDAMAM_APP_KEY` is configured.

---

## License

MIT — see [LICENSE](LICENSE).