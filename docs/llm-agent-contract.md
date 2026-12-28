# LLM ↔ Backend Contract — Rationo

This document defines the formal contract between any LLM-driven agent (chat, MCP client, IDE assistant) and the Rationo backend. It is the source of truth for: which operations are agent-eligible, how destructive actions are gated, how conflicts are surfaced, and which errors are recoverable.

Read this before writing a skill, MCP tool, or system prompt that talks to Rationo.

---

## 1. Authority model

The backend is the **single source of truth**. The agent never holds authoritative state.

- Before any mutation, the agent MUST `GET` the current entity (fresh read, no cache older than 5 minutes or since the last mutation in the same session).
- Mutation responses return the entity as it now stands (`{success: true, data: {...}}`); they do **not** carry a `{before, after}` diff yet. The audit trail (§8) records both states server-side. Until a diff field lands, an agent that needs to show what changed must read the entity before the call and compare.
- The agent's conversational context is **never trusted** as state. The agent is a translator, not a database.

## 2. Authentication

Two authentication methods coexist on the same API surface. They are not interchangeable.

| Method | Audience | Where the secret lives | What the agent sees |
|---|---|---|---|
| Web session (cookie / Clerk token) | Browser UI | Clerk / Auth0 (planned) | Standard HTTP cookies |
| Agent bearer (`Authorization: Bearer <jwt>`) | LLM agents, MCP clients, scripts | MCP server's secret store, never in prompt | Only the JWT, never the user's password |

**Rule for skills and MCP servers:**

- The MCP server (or any tool wrapper) MUST hold the agent bearer in its own process / secret store.
- The agent MUST only ever pass *arguments* to the tool. It MUST NOT construct `Authorization` headers, embed tokens in URLs, or echo secrets in error messages.
- The MCP server MUST strip secrets from any error or log message it returns to the agent.

**Dev mode shortcut:** the `X-User-Id: <uuid>` header is permitted only when `NODE_ENV !== 'production'`. Production deployments MUST reject requests with `X-User-Id` and require a real bearer token.

## 3. The LLM / code boundary

For every entity (recipe, meal plan, shopping list, consumption log, inventory item), the responsibility split is:

| Responsibility | Owner |
|---|---|
| Parse natural language into structured fields | LLM |
| Resolve references ("the recipe from yesterday", "та самая овсянка") | LLM |
| Propose options ("here are 3 oatmeal recipes I found") | LLM |
| Validate input against schema (required fields, types, ranges) | Code (Zod) |
| Check business rules (uniqueness, FK existence, ownership) | Code |
| Perform mutations | Code (Hono + Drizzle) |
| Recalculate derived data (shopping list totals, daily nutrition) | Code |
| Audit / log the change | Code (DB trigger) |
| Recover from errors | Code (transaction rollback, clear error) |

**The agent MUST NOT:**

- Construct SQL or write directly to the database.
- Guess missing fields. If the user did not say "breakfast", the agent MUST ask, not assume.
- Perform a destructive operation without the confirmation flow (see §5).

## 4. Optimistic concurrency

Every mutable entity has a `version` integer column. Mutations require the client to send the version it read.

- Request header: `If-Match: <version>` (preferred) or body field `version: <n>`.
- On mismatch, the API returns `409 Conflict` with body:
  ```json
  {
    "error": "version_conflict",
    "message": "Entity was modified since you read it.",
    "current": { "id": "...", "version": 7, "updated_at": "..." },
    "your_version": 5,
    "details": { "reason": "version_conflict" }
  }
  ```
- `details.reason` is the stable, machine-readable tag for this conflict (see §12); the message text is for humans and may be reworded.
- The agent MUST show both versions to the user and ask which one to keep. It MUST NOT silently overwrite.

**Bulk endpoints:** the entire batch is rejected atomically on any version conflict, with the same 409 + the offending entity identifier. Partial success is never silent.

## 5. Destructive operations & confirmation

Operations in this list require explicit confirmation from the human before the agent calls the mutating endpoint.

There are **no dedicated `*-preview` REST routes** on the API today. The REST surface exposes only the mutating endpoints; the preview is produced by the MCP layer, which reads the affected entities first and returns the preview shape below in `details` of a `confirmation_required` tool error. The agent shows it, waits for a `yes` / `подтверждаю`, then repeats the same tool call with a one-time `previewId`.

| Operation | Mutating endpoint (REST) | MCP tool | Required for |
|---|---|---|---|
| Delete recipe | `DELETE /api/planner/recipes/{id}` | `delete_recipe` | All deletes |
| Delete meal plan | `DELETE /api/planner/plans/{id}` | `delete_meal_plan` | All deletes |
| Remove one meal plan item | `DELETE /api/planner/plans/{planId}/items/{itemId}` | `remove_meal_plan_item` | All removals |
| Regenerate shopping list | `POST /api/planner/plans/{planId}/shopping-list/regenerate` | `regenerate_shopping_list` | Always |

Bulk delete, bulk create (>10) and LLM config reset are **not implemented yet** and have no endpoints; they will get their own preview contract when they land. Until then an agent must not claim they exist.

**Preview response shape** (a real `delete_meal_plan` preview — the only
operation whose entities can be restored today):

```json
{
  "operation": "delete_meal_plan",
  "affected_count": 2,
  "items": [
    { "id": "plan-uuid", "title": "Week 12" },
    { "id": "item-uuid", "title": "2026-12-07 breakfast" }
  ],
  "recoverable_until": "2026-12-29T10:00:00Z",
  "warning": "Soft delete: the plan and its 1 meal(s) disappear from listings but can be restored within 30 days (POST /plans/{id}/restore). The shopping list goes with the plan."
}
```

`affected_count` counts the plan plus its meals, and `items` is capped — a long
list is summarised in `warning` rather than truncated silently. The preview
travels inside `details.preview` next to `details.previewId` and
`details.instruction`.

The agent MUST show this preview verbatim (or a faithful summary) and wait for a `yes` / `подтверждаю` before the mutating call. A `previewId` is single-use, expires after 10 minutes, and is bound to the tool name plus the arguments it was issued for: a call with missing, expired, already-used, or mismatched `previewId` is rejected instead of mutating. `recoverable_until` is only populated where a restore route exists (§7); otherwise the preview says so in `warning`.

## 6. Idempotency & collision handling

> Status: the collision half of this section is **not implemented**. No table has
> a `slug` column and no endpoint enforces name uniqueness, so no route returns
> the `409 duplicate` body below. Agents will not see it today; the rules stay
> here because they bind whoever implements duplicate detection. The
> idempotency half (bottom of this section) is implemented.

For creation endpoints, uniqueness is enforced on `(user_id, slug)` where `slug` is the URL-safe normalized form of the entity name.

- On collision, the API returns `409` with:

  ```json
  {
    "error": "duplicate",
    "message": "An entity with this name already exists.",
    "existing": { "id": "...", "title": "Овсянка", "slug": "ovsyanka", "version": 3 }
  }
  ```

- The agent MUST NOT auto-rename or auto-merge. It MUST offer the user three options:
  1. Reuse the existing entity (call the update endpoint instead).
  2. Edit the new entity's name and retry creation.
  3. Cancel.

For non-creation operations, agents SHOULD send an `Idempotency-Key: <uuid>` header on retries. The backend stores the response for 24 hours and returns the cached response on duplicate keys.

## 7. Soft delete & recovery

No entity is hard-deleted by user action. Every mutable table has:

- `deleted_at TIMESTAMPTZ NULL` — set on delete.
- All read queries filter `WHERE deleted_at IS NULL` (default scope).
- `restore: POST /api/planner/plans/{id}/restore` exists, for meal plans only. It
  enforces the 30-day recovery window: a plan deleted more than 30 days ago is rejected
  with `410` (`details.reason = "recovery_window_expired"`). Only rows deleted together
  with the plan come back; rows deleted individually and items whose recipe was deleted
  stay deleted.
- Recipes and plan items are soft-deleted but have no restore route; their MCP
  previews say so in `warning`.
- After 30 days, a scheduled purge (startup + every 6h) hard-deletes soft-deleted
  plans, plan items and shopping-list items. Soft-deleted recipes are never
  hard-deleted automatically — they stay hidden in the database.

The web UI exposes a "Recently deleted" view (`/planner/deleted`) so the user can
recover from agent mistakes; it lists deleted plans with the days left in the
30-day window.

## 8. Audit trail

Every successful planner mutation writes a row to `entity_changes`:

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `user_id` | uuid | Owner; `NULL` if the user row was later deleted |
| `entity_type` | varchar | `recipe`, `meal_plan`, `meal_plan_item`, `shopping_list`, `shopping_list_item` |
| `entity_id` | uuid | The affected entity |
| `action` | varchar | `create`, `update`, `delete`, `restore` |
| `actor` | varchar | `user`, or `agent:<id>` for a bearer-authenticated call |
| `before` | jsonb | NULL for `create` |
| `after` | jsonb | NULL for `delete` |
| `created_at` | timestamptz | default now() |

Population is done in the API layer (one middleware), not in DB triggers, so it
captures the actor context correctly. A failed mutation (400/404/409) changes
nothing and is therefore **not** recorded. The write is best-effort: a broken
audit insert is logged and never turns a successful mutation into a 500.

There is no `request_id` column, and the web UI does not expose the per-entity
"History" panel or the "Last 100 changes" feed yet — the data is written and
readable, the views are still to build.

## 9. Rate limits

Limits are **per user, per route group**, a sliding window of 60 seconds
(`apps/api/src/index.ts`, enforced by `middleware/rate-limit.ts`):

| Route group | Limit | Bucket name |
|---|---|---|
| `/api/planner/*` | 120 req / 60 s | `planner` |
| `/api/recipes/*` | 60 req / 60 s | `recipes` |
| `/api/validation/*` | 30 req / 60 s | `validation` |

The groups are independent: burning the 30-call validation budget does not
narrow the 120-call planner budget. Everything outside those three groups —
`/api/profile/*` — is **not** rate limited today.

Every response from a limited group carries two headers:

- `X-RateLimit-Limit` — the budget for that group (120, 60 or 30).
- `X-RateLimit-Remaining` — calls left in the current window (never negative).

There is no `X-RateLimit-Reset` header; the length of the window is always 60 s.

On `429 Too Many Requests` the response adds `Retry-After: <seconds>` — the wait
until a call of that group fits under the limit again. The agent's playbook:

1. If `Retry-After` is 5 or less: wait that long and retry once.
2. Otherwise: tell the user the operation was rate-limited, do not retry automatically.

A rejected call is not counted, so waiting out `Retry-After` is enough for the
next call to fit; retrying earlier is rejected again with a newly computed,
smaller `Retry-After`.

## 10. Bulk operations

Bulk endpoints accept arrays and return per-item results. The shape is **always**:

```json
{
  "results": [
    { "index": 0, "status": "ok", "entity": { "id": "..." } },
    { "index": 1, "status": "error", "error": { "code": "validation", "field": "servings", "message": "..." } },
    { "index": 2, "status": "duplicate", "existing": { "id": "..." } }
  ],
  "summary": { "ok": 1, "error": 1, "duplicate": 1 }
}
```

The agent MUST correlate errors by `index`, never by position in the array. Bulk endpoints are **transactional**: if any item fails a hard validation (schema, ownership), the entire batch is rejected with a 422 + per-item errors. Soft failures (duplicate, partial validation) are returned per-item and do not abort the batch.

The agent SHOULD prefer bulk over N individual calls when N ≥ 3.

## 11. Source of truth: last-write-wins

When the same entity is modified concurrently (agent and user, two devices, two agents):

- A write carrying a stale `version` is rejected with 409 (see §4); it never lands.
- A write without a `version` header or body field overwrites whatever is there
  (last-write-wins) — this is the case agents must avoid by always sending one.
- Only the write that actually landed is recorded in the audit log; the losing
  attempt left no trace.
- There is no automatic merge.

This rule is simple, predictable, and works. CRDTs are out of scope.

## 12. Errors the agent MUST handle

| HTTP | Meaning | Agent action |
|---|---|---|
| 400 | Schema validation failed | Show field-level errors to user, ask to fix |
| 401 | Missing / bad agent bearer | Stop, tell user auth is broken, do not retry |
| 403 | Authenticated but not owner | Stop, never retry — this is a logic bug |
| 404 | Entity not found | Re-read list, refresh context, ask user if entity should exist |
| 409 version_conflict | See §4 | Show both versions, ask user |
| 409 `duplicate` | Not emitted today — see §6 | Nothing to handle yet |
| 422 | Bulk validation failed (per-item) | Show per-item errors by index |
| 429 | Rate limited | See §9 |
| 500 / 502 / 503 | Server error | One retry with backoff, then tell user |

Every `409` from the planner surface carries a machine-readable tag in `details.reason`:

| `details.reason` | Situation | See |
|---|---|---|
| `version_conflict` | Optimistic-concurrency loss (plus `current` / `your_version`) | §4 |
| `cell_occupied` | The (date, slot) cell already holds a live meal | — |
| `entity_in_use` | Deleting a recipe that a live plan item still references | — |
| `key_in_flight` | An earlier request with the same `Idempotency-Key` has not finished | §6 |

The field is additive (§13): older clients keep working unchanged. Agents MUST branch on
`details.reason`, never on the English message text — the text is for humans and may be
reworded without a version bump.

The agent MUST NOT retry 4xx errors except 429. 4xx means "your request is wrong, fix it"; retrying makes it worse.

## 13. Versioning & compatibility

- API routes are mounted under `/api/` today: `/api/profile`, `/api/recipes`, `/api/validation`, `/api/planner`. There is no `/v1/` segment — a version segment will be introduced when the contract first needs a breaking change; until then `/api/` is the current, stable surface.
- The planner write surface lives under `/api/planner` (`/recipes`, `/plans`, `/plans/{planId}/items`, `/plans/{planId}/shopping-list`); /api/planner is the only plan surface (legacy `/api/meal-plans` removed).
- New optional fields may be added without a version bump.
- Removing or renaming a field, changing a field's type, or changing a status code requires a new version segment (`/v2/`). The old version keeps working for at least 6 months.
- MCP tools mirror the REST routes 1:1. If a REST route deprecates, the MCP tool deprecates on the same schedule.
- R-8.3 discovery tools wrap `/api/recipes/search`, `/api/recipes/{id}` (including prefixed `spoonacular-<id>` lookups), `/api/recipes/extract` and `/api/validation/validate-recipe`. External recipe payloads are normalized to `{id, source, sourceId, sourceUrl, title, imageUrl, cuisine, ingredients[], instructions[]}`; `search_my_recipes` filters `GET /api/planner/recipes` locally because no REST full-text search route exists. `create_recipe` accepts optional `sourceType`/`sourceId` so imports keep provenance.

## 14. What this document is NOT

- It is not a tutorial on prompt engineering.
- It is not a description of the data model (see `packages/database/src/schema.ts`).
- It is not a list of all endpoints (see `/api/openapi.json` once published).
- It is not a substitute for the agent's playbook (see `agent-skills/rationo/SKILL.md`).

When in doubt: read the schema, read the OpenAPI, read the skill, then call.
