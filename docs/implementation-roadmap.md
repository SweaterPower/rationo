# Implementation Roadmap — Rationo

## Phases 0–2 (done)

Monorepo, Docker Compose, auth stub, profile, planner core.

| Delivered | Notes |
|---|---|
| Turborepo monorepo, TS/ESLint/Prettier, CI | done |
| PostgreSQL + Drizzle schema, migrations, soft delete, versioning | done |
| Redis cache + BullMQ validation queue (both optional) | done |
| Profile: dietary preferences, macros, meals per day | done |
| Planner: recipes CRUD, plans, plan items, shopping list | done |
| Idempotency keys and optimistic concurrency on planner mutations | done |
| Recipe search (Spoonacular) and URL extraction | done |
| Nutrition validation (USDA → Edamam) | done |

**Dropped:** the built-in chat assistant and its LLM provider configuration.
Migration `0007_drop_llm_chat` removes `user_llm_configs`, `chat_sessions`,
`chat_messages`, `meal_plans.chat_session_id` and `recipes.is_llm_generated`.
Rationale: the agent layer replaces it, and an agent must not need a second model
key baked into the app.

## Phase 3: MCP Server (next)

| # | Task | Depends on |
|---|---|---|
| 3.1 | `packages/mcp` package, MCP SDK, stdio transport | — |
| 3.2 | Bearer auth: agent token store, per-call header injection | 3.1 |
| 3.3 | Read tools: list/get recipes, list/get plans, shopping list | 3.1 |
| 3.4 | Write tools: create/update recipe, create plan, place/move/remove item | 3.3 |
| 3.5 | Idempotency + version passthrough, 409 surfaced as a typed tool error | 3.4 |
| 3.6 | Confirmation gating for destructive tools (delete, regenerate) | 3.4 |
| 3.7 | Tool catalog tests against a live API | 3.3–3.6 |

**Exit criteria:** an MCP client can read a plan, add a recipe, place it in a
slot, and regenerate a shopping list without touching REST by hand.

## Phase 4: Agent Skill Pack

| # | Task |
|---|---|
| 4.1 | `agent-skills/rationo/SKILL.md` reconciled with the real tool names |
| 4.2 | Confirmation and error-recovery playbook |
| 4.3 | Install instructions per client (OpenClaw, Claude Desktop, Cursor) |

## Phase 5: Hardening

| # | Task |
|---|---|
| 5.1 | Redis-backed sliding-window rate limiting for multi-instance deploys |
| 5.2 | Audit trail (`entity_changes`) middleware |
| 5.3 | Error boundaries, loading skeletons, empty states |
| 5.4 | Accessibility audit |
| 5.5 | E2E tests (Playwright) for the planner |
| 5.6 | Production Docker Compose |

## Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Spoonacular cost increases | Medium | High | Caching; operator can add another provider later |
| USDA unreliable for branded foods | Medium | Medium | Edamam fallback; confidence labels |
| Slow validation (>10s per recipe) | Medium | Medium | Async BullMQ with status polling |
| Rate limits hit during peak | Medium | Medium | In-process limiter now; Redis limiter later |
| Recipe data inconsistency | Low | Medium | Normalise per serving; show diff |
| MCP server drifts from REST contract | Medium | High | Contract docs + tool tests against live API |
| Agent performs destructive action unintentionally | Medium | High | Confirmation gating + idempotency + soft delete |
| Self-hosted infra maintenance burden | Low | Medium | Docker Compose, minimal deps |
