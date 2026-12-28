# System Architecture — Rationo

## 1. High-Level Architecture

```
                           Client (Web)
  ┌────────────────────────────────────────────────────────────────────────────┐
  │  ┌──────────────────────────────────────────────────────────────┐         │
  │  │   Planner workspace                                         │         │
  │  │   ┌──────────────────┐ ┌──────────────────┐ ┌────────────┐  │         │
  │  │   │  Plan Grid       │ │  Recipes         │ │ Plan Detail│  │         │
  │  │   │  - date x slot   │ │  - list + form   │ │ - shopping │  │         │
  │  │   └──────────────────┘ └──────────────────┘ └────────────┘  │         │
  │  └──────────────────────────────────────────────────────────────┘         │
  │  ┌───────────────┐  ┌────────────────┐  ┌──────────────────────────┐     │
  │  │  Profile UI   │  │  Plan List     │  │  Auth pages (stub)       │     │
  │  └───────┬───────┘  └────────────────┘  └──────────────────────────┘     │
  └──────────┼───────────────────────────────────────────────────────────────┘
             │                  │                          │
             ▼                  ▼                          ▼
  ┌────────────────────────────────────────────────────────────────────────────┐
  │                         Application Layer (Hono.js)                        │
  │                                                                           │
  │  ┌─────────────────┐  ┌─────────────────┐  ┌──────────────────────────┐  │
  │  │  Planner Service│  │  Recipe Search  │  │   Validation Pipeline   │  │
  │  └────────┬────────┘  └────────┬─────────┘  └───────────┬──────────────┘  │
  │           │                    │                        │                 │
  │  ┌────────▼────────┐  ┌───────▼──────────┐  ┌──────────▼───────────────┐  │
  │  │ User Profile    │  │ User Profile     │  │  BullMQ validation queue │  │
  │  │ Service         │  │ Service          │  └──────────────────────────┘  │
  │  └─────────────────┘  └──────────────────┘                                │
  └───────────────────────────────┬───────────────────────────────────────────┘
                                  │
                        ┌─────────▼──────────┐        ┌──────────────────┐
                        │   PostgreSQL       │        │  Spoonacular /   │
                        │   (source of truth)│        │  Spoonacular /   │
                        └────────────────────┘        │  USDA / Edamam   │
                                                      └──────────────────┘
```

Agents are **not** a layer of this app. They connect later through
`rationo-mcp` (`docs/mcp-strategy.md`), which speaks MCP to the agent and REST to
this API. No LLM SDK, no chat endpoint, and no model key exists inside Rationo.

## 2. Component Responsibilities

### 2.1 Planner Service (`apps/api/src/planner/`)
Owns the write path for the whole app:
- Recipe CRUD (create by hand, update, soft delete) scoped by `userId`
- Plan CRUD over a date range
- Plan items: place a recipe into a `(date, mealSlot)` cell; one live meal per cell
  enforced by a partial unique index
- Shopping list generation: merges ingredients across plan items, scales by
  servings, preserves `checked` state across regeneration
- Optimistic concurrency (`version`) and `Idempotency-Key` replay on mutations

### 2.2 Recipe Search (`apps/api/src/routes/recipes.ts`)
Handles recipe sourcing and caching:
- Queries Spoonacular when `SPOONACULAR_API_KEY` is set; without a key search answers an explicit 400
- No secondary source (TheMealDB removed in R-8.4)
- Extracts recipes from URLs via Spoonacular
- Caches responses in Redis to reduce API calls

### 2.3 Validation Pipeline (`apps/api/src/services/validation-service.ts`)
Validates recipes against real nutritional data:
- Takes a recipe's ingredients and servings
- Normalizes quantities to standard measures
- Primary: USDA FoodData Central per-ingredient lookup + aggregation
- Fallback: Edamam Nutrition Analysis API
- Returns structured result with claimed vs actual comparison
- Batch variant runs through BullMQ (`validation-queue.ts`); single validation runs inline

### 2.4 Meal Plan Read/Write Service (`apps/api/src/planner/service.ts`)
Single plan API under `/api/planner` (the legacy `/api/meal-plans` read route was removed):
- List plans (live and recently deleted)
- Fetch a plan with its items and the recipes behind them
- Create/update/delete/restore plans and their items

### 2.5 User Profile Service
- CRUD for dietary preferences (restrictions, allergies, dislikes, cuisines, targets)
- Auto-provisions a dev user row so `X-User-Id` never violates a foreign key

## 3. Data Flow

### 3.1 Recipes

1. User creates a recipe by hand in `/planner/recipes` (or searches one)
2. Optional: run nutrition validation; `nutritionValidated` replaces claimed values
3. Recipe is owned by the user and visible in the planner

### 3.2 Plans

1. User creates a plan with a title and date range
2. User places recipes into `(date, slot)` cells on the plan grid
3. One live meal per cell: placing another either replaces (explicit) or conflicts (409)
4. Moving/removing items is a normal update/delete with `version` checks

### 3.3 Shopping List

1. Generated from plan items × servings
2. Ingredient lines merge when normalized name and compatible unit match
3. Regenerating preserves `checked` on lines whose key is unchanged
4. Users can toggle, add-remove lines manually

## 4. Recipe Grounding Strategy (tiered, search only)

```
Recipe search request
  │
  └→ Spoonacular complexSearch (if key configured)
      ├─ Results OK -> return normalized results (cached 7 days)
      └─ Failure -> explicit 502 error (never invent a recipe; TheMealDB removed)
```

Rationo never fabricates a recipe. If no source has one, the answer is an empty
list. Recipe creation without a source is explicit: `sourceType = 'manual'`.

## 5. Validation Pipeline

```
Input: {title, ingredients[], servings, claimedNutrition}

  1. Parse & normalize ingredients (standardize quantities and units)
  2. Check Nutrition Cache (Redis) for hits
  3. For uncached ingredients: query USDA FDC
  4. Aggregate nutrition data per serving
  5. If insufficient USDA coverage (>30% ingredients missing):
     Fallback to Edamam Nutrition Analysis API
  6. Cache results in Redis (24h TTL)
  7. Return: {
       recipeId,
       nutrition: { calories, protein, fat, carbs: { claimed, actual, diff } },
       source,
       confidence,
       warnings
     }
```

## 6. External API Summary

| API | Service | Cost | Rate Limit | Primary Use | Required? |
|-------------|-------------------|-----------------------|-------------------------|------------------------|-----------|
| Spoonacular | Recipe Database | Paid (freemium) | 150 pts/day free | Tier 1 recipe search | No |
| USDA FDC | Nutrition | Free | 1,000 req/hr | Primary nutrition | No |
| Edamam | Nutrition | Paid (freemium) | 5 req/min (free tier) | Fallback nutrition | No |
| Web Scraper | Recipe Extract | Infrastructure cost | n/a | Last-resort extraction | No |

All external APIs are **optional**. With none configured the app still runs: you
can create recipes by hand, build plans, and get shopping lists. You lose
external recipe search and nutrition validation.

## 7. Caching Strategy

| Cache Key | TTL | Storage | Purpose |
|------------------------|-----------|---------|----------------------------------|
| `recipe:{source}:{id}` | 7 days | Redis | Full recipe details |
| `recipe:search:{hash}` | 1 hour | Redis | Search results (dedup) |
| `nutrition:{hash}` | 24 hours | Redis | Per-ingredient nutrition |
| `nutrition:recipe:{id}` | 24 hours | Redis | Full recipe aggregate nutrition |
| `ratelimit:{api}:{key}` | sliding | Redis | Rate limit tracking |

---

## 8. Agent Integration Layer

Rationo's REST API is the source of truth. Agents (MCP clients, IDE assistants) do **not** talk to the REST API directly — they talk to the **MCP server**, which holds their bearer token and translates REST endpoints into typed tool calls.

That server is built: `packages/mcp/` (`@rationo/mcp`) is a stdio process that
exposes 20 tools — 5 planner read, 6 external discovery (search, details, URL
extraction, import, local search, validation), 5 planner write, and 4 gated
behind an explicit confirmation preview — mapped onto the real `/api/planner/*`, `/api/recipes/*`
and `/api/validation/*` routes. The playbook that teaches a model to use them
lives in `agent-skills/rationo/`.

Status: **implemented** (stdio transport only; an HTTP+SSE transport is not built).

```
   Agent (OpenClaw / Claude Desktop / Cursor)
       │
       │  MCP protocol (stdio)
       ▼
   MCP server (packages/mcp/)
       │  holds: agent bearer, read from its own env — never from tool arguments
       ▼
   Rationo REST API (apps/api/, /api/*)
       │
       ▼
   PostgreSQL (source of truth)
```

### 8.1 Why MCP, not a plugin

A plugin would tie the agent layer to OpenClaw. MCP is the cross-agent standard: the same MCP server works from Claude Desktop, Cursor, OpenClaw, or any MCP-compatible client. Adding an MCP layer costs us a thin adapter; it buys us every future agent for free.

### 8.2 Division of labor

| Concern | Where it lives |
|---|---|
| Domain rules and workflows (when to confirm, how to phrase suggestions) | `agent-skills/rationo/SKILL.md` (skill markdown) |
| Tool surface and validation | MCP server (`packages/mcp/`) |
| Authentication and secret holding | MCP server |
| Business rules, validation, mutations, derived data | REST API |
| Long-term storage | PostgreSQL |

### 8.3 What this enables

- **One canonical playbook.** The skill lives in `agent-skills/rationo/` in the repo, versioned with the API. Every agent that wants to talk to Rationo reads it.
- **Multi-agent from day one.** Tomorrow's Claude Desktop user installs the same MCP server, writes their own skill/prompt, and is up and running. No Rationo-side change.
- **Safe retries.** Idempotency keys + soft delete + audit log + version checks mean agents can be aggressive without permanent damage.

### 8.4 Detailed documents

- `docs/llm-agent-contract.md` — the formal contract an agent operates under (auth, error handling, confirmation flow, idempotency, bulk shape, source of truth).
- `docs/mcp-strategy.md` — the MCP server's design, tool catalog, error mapping, implementation choices.
- `agent-skills/rationo/` — the agent's playbook (skill markdown, OpenClaw-installable, also usable by any other agent).

---

## 9. Data Integrity Rules

These rules apply to every mutable entity (recipe, meal plan, shopping list item,
consumption log entry, inventory item).

### 9.1 Multi-tenancy

Already implemented: every mutable table carries `user_id uuid NOT NULL REFERENCES users(id)`, indexed. All reads/writes in `apps/api/src/routes/*` filter by `c.get('userId')`. Per-row ownership is enforced before mutations.

Status: **implemented**.

### 9.2 Optimistic concurrency

`version INT NOT NULL DEFAULT 1` on mutable tables. Planner mutations accept a
`version` field in the body (or an `If-Match` header); a mismatch returns
`409 Conflict` carrying `current` / `your_version` and the machine tag
`details.reason = "version_conflict"` (contract §4, §12).

Status: **implemented** for recipes and meal plans.

### 9.3 Soft delete

`deleted_at TIMESTAMPTZ NULL` on mutable tables; every read filters
`deleted_at IS NULL`. Partial unique indexes let a deleted row free its slot.

Status: **implemented** for plans (`POST /api/planner/plans/{id}/restore`, enforcing
the 30-day recovery window);
recipes and plan items are soft-deleted but have no restore route yet, so their
MCP previews say so in `warning`. `meal_plan_items.recipe_id` is ON DELETE
RESTRICT, so even a manual hard delete of a recipe fails instead of cascading
into planned meals. Rows older than 30 days are hard-deleted by the
purge scheduler (`apps/api/src/services/purge.ts`, runs at startup and every 6h,
`PURGE_INTERVAL_MS` overrides the interval); soft-deleted recipes are left in
the database — recipes are never hard-deleted automatically.

### 9.4 Audit trail

`entity_changes` table records `(user_id, entity_type, entity_id, action, actor, before, after, created_at)` for every planner mutation. Populated by an API middleware (not a DB trigger) so the actor context is preserved; `actor` is `user` or `agent:<id>`. Only successful (2xx) mutations are written — a 409 or 400 changed nothing. The write is best-effort: a failed audit insert is logged and never turns a 2xx into a 500.

Status: **implemented** (schema + middleware). The per-entity "History" panel and
the global "last 100 changes" feed in the web UI are **not built yet**.

### 9.5 Idempotency keys

Planner mutations accept `Idempotency-Key: <uuid>`; duplicate keys replay the
stored response.

Status: **implemented** (`middleware/idempotency.ts`).

### 9.6 Rate limiting

Per-user sliding-window limiter on three route groups, 60 s each:
`/api/validation/*` 30 calls, `/api/recipes/*` 60, `/api/planner/*` 120. Every
response carries `X-RateLimit-Limit` and `X-RateLimit-Remaining`; a rejection is
`429` with `Retry-After`. With Redis the window is shared by all API instances
(atomic Lua script); when Redis is unreachable the limiter falls back to an
in-process window and keeps enforcing the same limits.

Status: **implemented** (`middleware/rate-limit.ts`).

---

## 10. Authentication Layers

Two auth methods on the same API surface, not interchangeable:

| Method | Audience | Where the secret lives |
|---|---|---|
| Web session (signed cookie from /api/auth/login) | Browser UI | `AUTH_SECRET`; password hash in `users` (R-7.2) |
| Agent bearer (`Authorization: Bearer <jwt>`) | MCP clients, scripts | MCP server's environment (`RATIONO_AGENT_TOKEN`) |

The dev shortcut `X-User-Id: <uuid>` is permitted only when `NODE_ENV !== 'production'`. The MCP server injects the bearer on every call; the agent never sees it.

Session revocation (R-9.9): session cookies carry the user's `session_version`;
logout and password changes bump that column, invalidating every existing
cookie. Agent bearer tokens are stateless and stay valid until their expiry —
rotate `AUTH_SECRET` or reissue the token to revoke one early.

Full contract: `docs/llm-agent-contract.md` §2.

---

## 11. Open Architectural Questions

Tracked here so they don't get lost.

- **External MCP servers (USDA, Spoonacular):** separate packages or one combined server? Lean: separate packages, one per source. Cleaner contracts, easier to disable a source.
- **Bulk preview UX:** for >10 items, do we show all of them in the preview or just a summary + first 5? TBD when implementing the web UI.
- **Audit retention:** keep `entity_changes` forever, or prune after N months? Forever is fine at this scale; revisit if it ever bloats.
