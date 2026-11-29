# System Architecture — Rationo

## 1. High-Level Architecture

```
                           Client (Web/App)
  ┌────────────────────────────────────────────────────────────────────────────┐
  │  ┌──────────────────────────────────────────────────────────────┐         │
  │  │   Workspace: Three-Tab Layout                               │         │
  │  │   ┌──────────────────┐ ┌──────────────────┐ ┌────────────┐  │         │
  │  │   │  Chat Tab        │ │  Recipes Tab     │ │ Meal Plan  │  │         │
  │  │   │  - AI messages   │ │  - Recipe list   │ │ Tab        │  │         │
  │  │   │  - Recipe Cards  │ │  - Status badges │ │ - Timeline  │  │         │
  │  │   │  - Plan Preview  │ │  - Drag to chat  │ │ - Drag/drop │  │         │
  │  │   └──────────────────┘ └──────────────────┘ └────────────┘  │         │
  │  └──────────────────────────────────────────────────────────────┘         │
  │  ┌───────────────┐  ┌────────────────┐  ┌──────────────────────────┐     │
  │  │   Settings UI │  │  Plan List     │  │  Plan Detail View       │     │
  │  └───────┬───────┘  └────────────────┘  └──────────────────────────┘     │
  └──────────┼───────────────────────────────────────────────────────────────┘
             │                  │                          │
             ▼                  ▼                          ▼
  ┌────────────────────────────────────────────────────────────────────────────┐
  │                           API Gateway / Load Balancer                      │
  └──────────────────┬─────────────────────────────────────────────────────────┘
                     │
            ┌────────▼────────┐
            │  Auth Service   │
            └────────┬────────┘
                     │
  ┌──────────────────▼─────────────────────────────────────────────────────────┐
  │                         Application Layer                                 │
  │                                                                           │
  │  ┌─────────────────┐  ┌─────────────────┐  ┌──────────────────────────┐  │
  │  │   Chat Service  │  │  Recipe Service  │  │   Validation Pipeline   │  │
  │  └────────┬────────┘  └────────┬─────────┘  └───────────┬──────────────┘  │
  │           │                    │                        │                 │
  │  ┌────────▼────────┐  ┌───────▼──────────┐  ┌──────────▼───────────────┐  │
  │  │ Meal Plan Service│  │ User Profile    │  │  LLM Provider Service   │  │
  │  └─────────────────┘  │ Service          │  └──────────┬───────────────┘  │
  │                       └──────────────────┘             │                  │
  └─────────────────────────────────────────────────────────┼──────────────────┘
                                                            │
                                       ┌────────────────────▼──────────────┐
                                       │      LLM Provider Abstraction     │
                                       │   (LiteLLM / OpenAI SDK router)   │
                                       └───────┬────────────┬──────────────┘
                                               │            │
                                               ▼            ▼
                                      ┌────────────┐  ┌──────────────┐
                                      │ OpenAI     │  │ Anthropic    │
                                      │ Compatible │  │ (future)     │
                                      │ API        │  │              │
                                      └────────────┘  └──────────────┘
                                      User's own endpoint
                                      (OpenAI, Ollama, vLLM,
                                       Groq, Together, etc.)
```

## 2. Component Responsibilities

### 2.1 Chat Service (AI Orchestrator)
Central orchestrator for the AI conversation. Manages lifecycle of a chat session:
- **Session Initiation**: Creates session, loads user profile + LLM config, constructs system prompt with phase-specific instructions
- **Message Routing**: Receives messages, sends to LLM (via provider abstraction), processes tool calls
- **Tool Execution**: Intercepts tool calls, dispatches to Recipe Service
- **Structured Data Parsing**: Parses `{{recipe}}` and `{{meal_plan}}` blocks from AI output, updates session context (recipe list, tentative plan)
- **Recipe Reference Resolution**: Resolves `@recipe_N` references and free-text recipe names in user messages to concrete recipe data, injects into LLM prompt
- **Session Context Management**: Maintains session context JSONB with parsed recipes, tentative meal plans, phase state
- **Phase Transitions**: Handles transition from `suggesting_recipes` to `planning` phase
- **Validation Integration**: Triggers Validation Pipeline on user selection
- **Plan Finalization**: Calls Meal Plan Service on confirmation
- **LLM Config Resolution**: Resolves which LLM config to use (user's custom config or system default)

### 2.2 LLM Provider Service
Abstracts the LLM backend so users can bring their own provider:
- **Config Storage**: Manages encrypted per-user LLM provider settings (base URL, API key, model name)
- **Provider Resolution**: Returns the appropriate OpenAI client instance for a given user/session
- **Connection Testing**: Validates a provider configuration with a minimal API call
- **Provider Router**: Currently supports OpenAI-compatible only; designed for future Anthropic, Google, etc.

### 2.3 Recipe Service
Handles all recipe sourcing and caching:
- Queries Spoonacular (primary: ~360,000+ recipes)
- Queries TheMealDB (secondary: free/open-source)
- Extracts recipes from URLs via Spoonacular
- Falls back to web scraping if needed
- Caches data to reduce API calls
- Normalizes all responses into an internal schema

### 2.4 Validation Pipeline
Validates recipes against real nutritional data:
- Takes a selected recipe's ingredients
- Normalizes quantities to standard measures
- Primary: USDA FoodData Central per-ingredient lookup + aggregation
- Fallback: Edamam Nutrition Analysis API
- Returns structured result with claimed vs actual comparison

### 2.5 Meal Plan Service
- CRUD for meal plans
- Calculates daily/total nutrition aggregates
- Associates recipes with days and meal types

### 2.6 User Profile Service
- CRUD for profile preferences
- Provides profile data to Chat Service on session creation
- CRUD for LLM provider configuration (encrypted storage)

## 3. Data Flow: Full User Journey

### Phase 1: Recipe Collection

1. User configures LLM provider and dietary profile
2. User clicks "New Meal Plan" -> Chat Service creates session with status `suggesting_recipes`
3. System prompt seeded with user profile + Phase 1 recipe format instructions
4. User chats with AI about meal goals -> LLM calls `search_recipes` tool -> results returned
5. LLM outputs `{{recipe ...}}` blocks -> Chat Service parses them, updates session context (recipes list), frontend renders RecipeCards
6. User refines recipes via chat (same ID = update in place, new ID = new card)
7. User confirms recipes (adds them to session recipe list via button or "use this")
8. Validation runs per recipe -> results appear as status badges on cards
9. User clicks "Start Planning" -> session transitions to `planning` phase

### Phase 2: Meal Planning

10. System prompt updated with Phase 2 meal plan format instructions + current recipe list
11. LLM outputs `{{meal_plan ...}}` block -> Chat Service parses it, frontend renders MealPlanPreviewCard
12. User clicks "Apply Plan" -> tentative plan populates Meal Plan timeline tab
13. User drag-and-drop recipes across days and slots
14. User can ask AI to adjust (prefills context) -> AI outputs new meal plan block
15. User clicks "Finalize" -> Meal Plan Service persists plan -> chat archived -> redirect to plan detail view

### Non-Chat Path (Manual)

1. User clicks "New Meal Plan" -> selects "Manual"
2. Chat Service sets dates, loads empty timeline
3. User drags recipes from global recipe library or creates inline
4. User manually enters/excludes nutrition data
5. User clicks "Save" -> Meal Plan Service persists plan

## 4. Recipe Grounding Strategy (Tiered)

```
LLM decides meal ideas based on user conversation
  │
  └→ Tool: search_recipes -> Spoonacular complexSearch
      ├─ Results OK -> Use DB recipes + full details
      └─ No Results -> Tool: search_recipes -> TheMealDB
          ├─ Results OK -> Use TheMealDB recipes
          └─ No Results -> Tool: extract_recipe_url (Spoonacular)
              ├─ Recipe Found -> Use extracted recipe
              └─ No Results -> Tool: web_search_recipes -> Scrape
                  ├─ Recipe Found -> Use scraped recipe
                  └─ Nothing Found -> LLM generates recipe with "AI-Generated" badge
```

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
| TheMealDB | Recipe Database | Free | ~100 req/day | Tier 2 recipe search | No |
| USDA FDC | Nutrition | Free | 1,000 req/hr | Primary nutrition | No |
| Edamam | Nutrition | Paid (freemium) | 5 req/min (free tier) | Fallback nutrition | No |
| User's LLM | AI Chat | Varies (user pays) | Varies | AI conversation engine | Yes |
| Web Scraper | Recipe Extract | Infrastructure cost | n/a | Last-resort extraction | No |

All external APIs (except the user's own LLM) are **optional**. The app works without them, with graceful degradation — fewer recipe sources, no nutrition validation, but the core chat experience still functions.

## 7. LLM Provider Abstraction

```
┌───────────────────────────────────────────────────────────┐
│                  LLM Provider Service                      │
│                                                           │
│  ┌───────────────────┐   ┌───────────────────────────┐   │
│  │  Config Manager   │   │   Provider Router         │   │
│  │  - encrypted DB   │   │   OpenAI-compatible (now) │   │
│  │  - user settings  │   │   Anthropic (future)      │   │
│  │  - env defaults   │   │   Google (future)         │   │
│  └───────────────────┘   └───────────────────────────┘   │
│                                                           │
│  ┌───────────────────────────────────────────────────┐   │
│  │  Vercel AI SDK (model adapter)                     │   │
│  │  - wraps any OpenAI-compatible endpoint            │   │
│  │  - handles streaming + tool calls                  │   │
│  │  - provider-agnostic interface                     │   │
│  └───────────────────────────────────────────────────┘   │
└───────────────────────────────────────────────────────────┘
```

**Design principle**: The Vercel AI SDK natively supports any OpenAI-compatible endpoint by simply passing a custom `baseURL`. This means no proxy or translation layer is needed — just store the user's endpoint and pass it to the SDK.

## 8. Caching Strategy

| Cache Key | TTL | Storage | Purpose |
|------------------------|-----------|---------|----------------------------------|
| `recipe:{source}:{id}` | 7 days | Redis | Full recipe details |
| `recipe:search:{hash}` | 1 hour | Redis | Search results (dedup) |
| `nutrition:{hash}` | 24 hours | Redis | Per-ingredient nutrition |
| `nutrition:recipe:{id}` | 24 hours | Redis | Full recipe aggregate nutrition |
| `ratelimit:{api}:{key}` | sliding | Redis | Rate limit tracking |
| `session:{id}` | session | Redis+DB | Active chat sessions |

---

## 9. Agent Integration Layer

Rationo's REST API is the source of truth. AI agents (chat, MCP clients, IDE assistants) do **not** talk to the REST API directly — they talk to the **MCP server**, which holds their bearer token and translates REST endpoints into typed tool calls.

```
   Agent (OpenClaw / Claude Desktop / Cursor)
       │
       │  MCP protocol (stdio or HTTP+SSE)
       ▼
   MCP server (packages/mcp/)
       │  holds: agent bearer, third-party API keys
       ▼
   Rationo REST API (apps/api/, /v1/*)
       │
       ▼
   PostgreSQL (source of truth)
```

### 9.1 Why MCP, not a plugin

A plugin would tie the agent layer to OpenClaw. MCP is the cross-agent standard: the same MCP server works from Claude Desktop, Cursor, OpenClaw, or any MCP-compatible client. Adding an MCP layer costs us a thin adapter; it buys us every future agent for free.

### 9.2 Division of labor

| Concern | Where it lives |
|---|---|
| Domain rules and workflows (when to confirm, how to phrase suggestions) | `agent-skills/rationo/SKILL.md` (skill markdown) |
| Tool surface and validation | MCP server (`packages/mcp/`) |
| Authentication and secret holding | MCP server |
| Business rules, validation, mutations, derived data | REST API |
| Long-term storage | PostgreSQL |

### 9.3 What this enables

- **One canonical playbook.** The skill lives in `agent-skills/rationo/` in the repo, versioned with the API. Every agent that wants to talk to Rationo reads it.
- **Multi-agent from day one.** Tomorrow's Claude Desktop user installs the same MCP server, writes their own skill/prompt, and is up and running. No Rationo-side change.
- **Safe retries.** Idempotency keys + soft delete + audit log + version checks mean agents can be aggressive without permanent damage.

### 9.4 Detailed documents

- `docs/llm-agent-contract.md` — the formal contract an agent operates under (auth, error handling, confirmation flow, idempotency, bulk shape, source of truth).
- `docs/mcp-strategy.md` — the MCP server's design, tool catalog, error mapping, implementation choices.
- `agent-skills/rationo/` — the agent's playbook (skill markdown, OpenClaw-installable, also usable by any other agent).

---

## 10. Data Integrity Rules

These rules apply to every mutable entity (recipe, meal plan, shopping list item, consumption log entry, inventory item, user LLM config).

### 10.1 Multi-tenancy

Already implemented: every mutable table carries `user_id uuid NOT NULL REFERENCES users(id)`, indexed. All reads/writes in `apps/api/src/routes/*` filter by `c.get('userId')`. Per-row ownership is enforced before mutations.

Status: **implemented**.

### 10.2 Optimistic concurrency (planned)

Add `version INT NOT NULL DEFAULT 1` to each mutable table. Mutations require `If-Match: <version>` header (preferred) or `version` field in body. On mismatch: `409 Conflict` with `{current, your_version}` so the agent can show both and ask.

Status: **to implement** — migration + middleware + per-route enforcement.

### 10.3 Soft delete (planned)

Add `deleted_at TIMESTAMPTZ NULL` to each mutable table. All reads filter `WHERE deleted_at IS NULL`. `restore` endpoint available for 30 days. Nightly job hard-deletes after that.

Status: **to implement** — migration + Drizzle default scope + `restore` endpoint.

### 10.4 Audit trail (planned)

`entity_changes` table records `(entity_type, entity_id, op, before, after, actor_type, actor_id, request_id, created_at)` for every mutation. Populated by an API middleware (not a DB trigger) so the actor context is preserved. Web UI exposes per-entity history and a global "last 100 changes" feed.

Status: **to implement** — schema + middleware + web views.

### 10.5 Idempotency keys (planned)

Mutating endpoints accept `Idempotency-Key: <uuid>`. Stored in Redis for 24 hours; duplicate keys return the cached response.

Status: **to implement** — Redis-backed middleware.

### 10.6 Rate limiting (planned)

Per-user sliding-window limits in Redis: 600 reads/min, 60 writes/min, 10 bulk writes/min, 30 external MCP calls/min per source. `429 Too Many Requests` with `Retry-After`.

Status: **to implement** — Redis middleware + per-route buckets.

---

## 11. Authentication Layers

Two auth methods on the same API surface, not interchangeable:

| Method | Audience | Where the secret lives |
|---|---|---|
| Web session (cookie / Clerk token) | Browser UI | Clerk / Auth0 (planned) |
| Agent bearer (`Authorization: Bearer <jwt>`) | MCP clients, scripts | MCP server's secret store |

The dev shortcut `X-User-Id: <uuid>` is permitted only when `NODE_ENV !== 'production'`. The MCP server injects the bearer on every call; the agent never sees it.

Full contract: `docs/llm-agent-contract.md` §2.

---

## 12. Open Architectural Questions

Tracked here so they don't get lost.

- **External MCP servers (USDA, TheMealDB, Spoonacular):** separate packages or one combined server? Lean: separate packages, one per source. Cleaner contracts, easier to disable a source.
- **Bulk preview UX:** for >10 items, do we show all of them in the preview or just a summary + first 5? TBD when implementing the web UI.
- **Audit retention:** keep `entity_changes` forever, or prune after N months? Forever is fine at this scale; revisit if it ever bloats.
