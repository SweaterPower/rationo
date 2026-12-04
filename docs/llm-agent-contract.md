# LLM ↔ Backend Contract — Rationo

This document defines the formal contract between any LLM-driven agent (chat, MCP client, IDE assistant) and the Rationo backend. It is the source of truth for: which operations are agent-eligible, how destructive actions are gated, how conflicts are surfaced, and which errors are recoverable.

Read this before writing a skill, MCP tool, or system prompt that talks to Rationo.

---

## 1. Authority model

The backend is the **single source of truth**. The agent never holds authoritative state.

- Before any mutation, the agent MUST `GET` the current entity (fresh read, no cache older than 5 minutes or since the last mutation in the same session).
- Every mutation response MUST include `{before, after}` for non-idempotent operations. The agent surfaces the diff to the user unless the user opted out.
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

**Preview response shape:**

```json
{
  "operation": "delete_recipes",
  "affected_count": 12,
  "items": [{ "id": "...", "title": "..." }],
  "recoverable_until": "2026-12-29T10:00:00Z",
  "warning": "Recipes used in active meal plans will keep those plans but lose their source."
}
```

The agent MUST show this preview verbatim (or a faithful summary) and wait for a `yes` / `подтверждаю` before the mutating call. A `previewId` is single-use, expires after 10 minutes, and is bound to the tool name plus the arguments it was issued for: a call with missing, expired, already-used, or mismatched `previewId` is rejected instead of mutating. `recoverable_until` is only populated where a restore route exists (§7); otherwise the preview says so in `warning`.

## 6. Idempotency & collision handling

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
- `restore: POST /api/planner/plans/{id}/restore` is available for 30 days. Today only meal plans have a restore route; recipes and plan items are soft-deleted but cannot be restored yet, and their previews say so in `warning`.
- After 30 days, a nightly job hard-deletes soft-deleted rows (deferred to a later milestone).

The web UI exposes a "Recently deleted" view so the user can recover from agent mistakes.

## 8. Audit trail

Every mutation writes a row to `entity_changes`:

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `entity_type` | varchar | `recipe`, `meal_plan`, `shopping_list_item`, etc. |
| `entity_id` | uuid | The affected entity |
| `op` | varchar | `create`, `update`, `delete`, `restore`, `bulk_*` |
| `before` | jsonb | NULL for `create` |
| `after` | jsonb | NULL for `delete` |
| `actor_type` | varchar | `user`, `agent`, `system` |
| `actor_id` | uuid | user_id, or NULL for `system` |
| `request_id` | uuid | One per HTTP request, propagated to MCP calls |
| `created_at` | timestamptz | default now() |

Population is done in the API layer (one middleware), not in DB triggers, so it captures the actor context correctly. The web UI exposes a per-entity "History" panel and a global "Last 100 changes" list.

## 9. Rate limits

Per-user limits, sliding window, enforced in Redis:

| Bucket | Limit | Headers on response |
|---|---|---|
| Read | 600 req / min | `X-RateLimit-Remaining`, `X-RateLimit-Reset` |
| Write | 60 req / min | same |
| Bulk write | 10 req / min | same |
| External MCP (search_recipes, lookup_calories) | 30 req / min per source | same |

On `429 Too Many Requests`, the response includes `Retry-After: <seconds>`. The agent's playbook:

1. If `Retry-After <= 5`: wait and retry once.
2. Otherwise: tell the user the operation was rate-limited, do not retry automatically.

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

- The write with the higher `version` (i.e., the later write) wins.
- The losing write receives 409 (see §4).
- The audit log preserves both attempts in order.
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
| 409 duplicate | See §6 | Offer reuse / rename / cancel |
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

- API routes are mounted under `/api/` today: `/api/profile`, `/api/recipes`, `/api/validation`, `/api/meal-plans`, `/api/planner`. There is no `/v1/` segment — a version segment will be introduced when the contract first needs a breaking change; until then `/api/` is the current, stable surface.
- The planner write surface lives under `/api/planner` (`/recipes`, `/plans`, `/plans/{planId}/items`, `/plans/{planId}/shopping-list`); `/api/meal-plans` is the read-side view used by the web UI.
- New optional fields may be added without a version bump.
- Removing or renaming a field, changing a field's type, or changing a status code requires a new version segment (`/v2/`). The old version keeps working for at least 6 months.
- MCP tools mirror the REST routes 1:1. If a REST route deprecates, the MCP tool deprecates on the same schedule.

## 14. What this document is NOT

- It is not a tutorial on prompt engineering.
- It is not a description of the data model (see `packages/database/src/schema.ts`).
- It is not a list of all endpoints (see `/api/openapi.json` once published).
- It is not a substitute for the agent's playbook (see `agent-skills/rationo/SKILL.md`).

When in doubt: read the schema, read the OpenAPI, read the skill, then call.
