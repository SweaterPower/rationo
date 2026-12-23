# MCP Integration Strategy — Rationo

## 1. Why MCP

The backend already exposes a REST API. Adding an MCP layer is not about new functionality — it's about **safe reuse** of that API by any agent that speaks MCP, with secrets held away from the LLM.

Three concrete benefits over letting agents call REST directly:

1. **Secret isolation.** The MCP server holds the agent bearer (its own env) and, when it calls a third-party API, that key — the agent only ever sees tool arguments.
2. **Tool surface, not endpoint surface.** An LLM sees `list_recipes()` or `add_meal_plan_item({planId, recipeId, date, mealSlot})` — a clean typed function. The same operation over REST is a 300-character curl command with headers, JSON body, error handling, and pagination. Tool surfaces are how LLMs use APIs correctly.
3. **Multi-agent compatibility.** Claude Desktop, Cursor, OpenClaw, and any future MCP-compatible client connect to the same MCP server with zero changes. The agent skill (`agent-skills/rationo/SKILL.md`) is OpenClaw-specific; the MCP server is not.

## 2. What MCP does and does not do

**MCP does:**

- Expose tools (functions the agent calls with arguments).
- Expose resources (data the agent reads by URI).
- Expose prompts (template messages, optional).

**MCP does not:**

- Push context to agents unprompted. There is no "background sync" in MCP. An agent only learns about Rationo because either it has a skill that mentions `rationo://`, or the MCP server is registered with the client at startup so its tools appear in the tool list.
- Enforce domain rules. Rules live in the skill (or the system prompt). The MCP server is dumb on purpose.
- Replace the web UI. The web UI is for human recovery, not for agent workflows.

## 3. Architecture

```
                  ┌─────────────────────────────────────────┐
                  │  Agent (Claude Desktop / OpenClaw / …)  │
                  └──────────────┬──────────────────────────┘
                                 │ MCP protocol (stdio or HTTP+SSE)
                                 ▼
                  ┌─────────────────────────────────────────┐
                  │  MCP Server: rationo-mcp                 │
                  │  (Node.js or Python, stdio by default)   │
                  │                                          │
                  │  Holds in process:                       │
                  │   - Agent bearer JWT                     │
                  │   - Third-party API keys                 │
                  │   - Tool → REST mapping                  │
                  └──────┬─────────────────────┬─────────────┘
                         │                     │
                         ▼                     ▼
              ┌────────────────────┐  ┌─────────────────────┐
              │ Rationo REST API   │  │ External MCPs       │
              │ /api/*             │  │  - usda-nutrition   │
              │ holds user secrets │  │  - recipe-search    │
              └────────────────────┘  │  - ...              │
                                      └─────────────────────┘
```

> Path note: every path below is the real one. The API is mounted at `/api/...`
> (see `apps/api/src/index.ts`) and there is no `/v1/` segment yet; a version
> segment will be added later per the contract's versioning rules.

The MCP server is a thin adapter. It:

- Receives a tool call with arguments.
- Validates the arguments (Zod, same schemas as the REST API).
- Adds the agent bearer.
- Calls the REST API.
- Maps the response to a tool result.
- Maps errors to MCP error format (never leaks the bearer or external API keys).

## 4. Tool catalog

The catalog below is what `@rationo/mcp` actually advertises today: 20 tools over
stdio. Planner tools are a thin 1:1 mapping onto real `/api/planner/*` routes;
external discovery tools (R-8.3) wrap `/api/recipes/*` and `/api/validation/*`
(paths are exactly what `packages/mcp/src/*.ts` calls — no `/v1/` segment, no
`{id}:action` suffixes).

Read (no confirmation):

| Tool | Maps to |
|---|---|
| `list_recipes` | `GET /api/planner/recipes` |
| `get_recipe` | `GET /api/planner/recipes/{id}` |
| `list_meal_plans` | `GET /api/planner/plans` |
| `get_meal_plan` | `GET /api/planner/plans/{id}` |
| `list_shopping_list` | `GET /api/planner/plans/{id}/shopping-list` |

External discovery (read-only, no confirmation; R-8.3):

| Tool | Maps to | Notes |
|---|---|---|
| `search_recipes` | `POST /api/recipes/search` | Normalized hits with `id`, `source`, `sourceId`, `sourceUrl`, title, image, cuisine. Spoonacular when the server has a key, TheMealDB fallback otherwise |
| `get_external_recipe` | `GET /api/recipes/{themealdb-<id> \| spoonacular-<id>}` | Ingredients with measures and instructions; TheMealDB lookup works without any key |
| `search_my_recipes` | `GET /api/planner/recipes` (filtered locally) | Case-insensitive substring match over the user's saved recipes; no REST search route exists yet |
| `validate_recipe` | `POST /api/validation/validate-recipe` | Computed nutrition or an honest `status: failed` with `warnings[].type: no_api_key` |
| `extract_recipe_url` | `POST /api/recipes/extract` | HTTPS only; requires Spoonacular on the server (`400 invalid_params` otherwise) |

Write (accept `idempotencyKey`, and `version` → `If-Match` where the entity has
a version):

| Tool | Maps to | Notes |
|---|---|---|
| `create_recipe` | `POST /api/planner/recipes` | Accepts optional `sourceType` / `sourceId` for imported recipes |
| `import_recipe` | `GET /api/recipes/{externalId}` → `POST /api/planner/recipes` | Creates a local recipe from an external detail record, preserving `sourceType`, `sourceId`, `sourceUrl` |
| `update_recipe` | `PATCH /api/planner/recipes/{id}` | Requires `version` → `If-Match` |
| `create_meal_plan` | `POST /api/planner/plans` | |
| `add_meal_plan_item` | `POST /api/planner/plans/{id}/items` | 409 `details.reason: cell_occupied` when the cell is taken |
| `update_meal_plan_item` | `PATCH /api/planner/plans/{id}/items/{itemId}` | Move / edit a placed meal |

Destructive (preview first: without a `previewId` the tool only reads and returns
the preview in a `confirmation_required` error):

| Tool | Maps to | Notes |
|---|---|---|
| `delete_recipe` | `DELETE /api/planner/recipes/{id}` | 409 `entity_in_use` while a live plan uses it |
| `delete_meal_plan` | `DELETE /api/planner/plans/{id}` | Restorable via `POST /api/planner/plans/{id}/restore` for 30 days |
| `remove_meal_plan_item` | `DELETE /api/planner/plans/{id}/items/{itemId}` | |
| `regenerate_shopping_list` | `POST /api/planner/plans/{id}/shopping-list/regenerate` | Rebuilds the list from plan ingredients, keeps `checked` |

Not built yet (listed so the gap is explicit, not implied): `restore_recipe`,
`toggle_shopping_item`, `log_consumption`, `log_weight`, `list_inventory`,
`update_inventory`, `bulk_create_recipes`. The REST surface does not have all of
them either — see `docs/llm-agent-contract.md` §13 for the routes that exist.
`search_my_recipes` is a local filter in the MCP layer: the planner API has no
full-text recipe search route yet.

External (third-party MCP servers, separate processes):

| Tool | Source | Purpose |
|---|---|---|
| `lookup_nutrition` | USDA FDC MCP | Calorie / macro lookup by ingredient name |

The Rationo MCP server now exposes `search_recipes`, `get_external_recipe` and
`extract_recipe_url` itself, so a separate TheMealDB/Spoonacular MCP process is
optional rather than required for those tiers.

External MCP servers are independent processes and independent packages. They hold their own keys and are listed by the agent client at startup. None of them ships with Rationo today.

## 5. Resources (not built)

The planned URIs were `rationo://schema` (OpenAPI summary), `rationo://recipes`
(paged recipe list) and `rationo://meal-plans/active` (the active plan). None of
them exist: `@rationo/mcp` registers tools only, and no resource capability is
advertised. Everything listed in §4 is readable through tools, so nothing is
blocked by the gap.

## 6. Authentication flow

1. Today the bearer comes from the environment, one variable per process: `RATIONO_AGENT_TOKEN` (HMAC-JWT issued by the API, scope `agent:<uuid>`) or, in dev only, `RATIONO_USER_ID` for the `X-User-Id` shortcut. There is no `rationo-mcp login` command and no keychain/`pass` integration yet — the env var is the whole secret store.
2. The MCP server injects the bearer on every REST call. The agent never sees it, and it never appears in a tool argument or a tool result.
3. The bearer is **per-user**, not per-machine. A user's token works on any machine they configure.
4. Token rotation: when the REST API returns 401, the MCP server asks the user to re-authenticate. The agent sees a clear "auth expired, please log in" tool error, not a stack trace.

## 7. Error mapping

A failed REST call does not become an MCP protocol error. The tool returns a
normal result with `isError: true` and this body, so the agent can branch on
`error.code` instead of parsing prose:

```json
{ "ok": false, "error": { "code": "conflict", "message": "…", "status": 409, "details": { "reason": "cell_occupied" } } }
```

| REST | `error.code` | What else is in the body |
|---|---|---|
| 400 | `invalid_params` | `details.fields` — `[{path, message}]` from the Zod issues |
| 401 | `unauthorized` | Message says to re-authenticate (`RATIONO_AGENT_TOKEN`) and that a retry will not help |
| 403 | `forbidden` | |
| 404 | `not_found` | |
| 409 (anything but a duplicate name) | `conflict` | `details.reason` + `current` / `your_version` when it is a version conflict |
| 409 `duplicate` | `already_exists` | `details.existing` |
| 422 | `invalid_params` | Per-item bulk errors in `details.fields` |
| 429 | `rate_limited` | `details.retry_after_seconds` from the `Retry-After` header |
| 500+ | `internal_error` | Fixed message; the 5xx body is never forwarded |
| no response / timeout | `network_error` | |

Two codes have no REST counterpart: `confirmation_required` (the destructive-tool
gate, §4) and `network_error`. Secrets are stripped before mapping — the agent
never sees `Authorization` headers, internal stack traces, or third-party API keys.

## 8. Implementation choices

- **Language:** TypeScript (matches the rest of the monorepo).
- **Transport:** stdio only. An HTTP+SSE transport for remote deployment is not built.
- **Package:** `@rationo/mcp`, lives in `packages/mcp/`, part of the npm workspace; the `rationo-mcp` bin runs `dist/index.js`.
- **Build:** plain `tsc` (`tsconfig.build.json`) to `dist/`. No bundler, no standalone binary, not published to npm yet.
- **Versioning:** the server reports its own version in `initialize`; there is no runtime check that the connected REST API matches a major version. API compatibility is by contract (`docs/llm-agent-contract.md` §13).

## 9. What the skill does, what MCP does — division of labor

| Concern | Where |
|---|---|
| "How do I structure a request to create a meal plan?" | Skill (`agent-skills/rationo/SKILL.md`) |
| "What tools does Rationo expose?" | Skill lists them + links to MCP server discovery |
| "What's the right sequence: search → preview → create?" | Skill |
| "Validate input shape" | MCP server (Zod) |
| "Authenticate the request" | MCP server |
| "Map REST error to MCP error" | MCP server |
| "Hold API keys" | MCP server |
| "Enforce business rules (uniqueness, ownership)" | REST API (source of truth) |
| "Recalculate derived data (nutrition totals)" | REST API |

If a future Claude Desktop user wants to use Rationo, they install the same MCP server and write their own skill / system prompt with their own rules. The MCP layer is shared; the skill layer is theirs.
