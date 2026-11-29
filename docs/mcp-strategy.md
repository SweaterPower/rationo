# MCP Integration Strategy — Rationo

## 1. Why MCP

The backend already exposes a REST API. Adding an MCP layer is not about new functionality — it's about **safe reuse** of that API by any agent that speaks MCP, with secrets held away from the LLM.

Three concrete benefits over letting agents call REST directly:

1. **Secret isolation.** The MCP server holds the agent bearer and the third-party API keys (Spoonacular, USDA, etc.). The agent only ever sees tool arguments.
2. **Tool surface, not endpoint surface.** An LLM sees `search_recipes(query, diet)` — a clean typed function. The same operation over REST is a 300-character curl command with headers, JSON body, error handling, and pagination. Tool surfaces are how LLMs use APIs correctly.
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

> Path note: the tables below write `/v1/...` for readability. The API is
> currently mounted at `/api/...` (see `apps/api/src/index.ts`); the MCP server
> maps each tool to the real path. A version segment will be added later per
> the contract's versioning rules.

The MCP server is a thin adapter. It:

- Receives a tool call with arguments.
- Validates the arguments (Zod, same schemas as the REST API).
- Adds the agent bearer.
- Calls the REST API.
- Maps the response to a tool result.
- Maps errors to MCP error format (never leaks the bearer or external API keys).

## 4. Tool catalog (initial)

CRUD (Rationo internal):

| Tool | Maps to | Notes |
|---|---|---|
| `list_recipes` | `GET /v1/recipes` | Supports filters, pagination |
| `get_recipe` | `GET /v1/recipes/{id}` | |
| `create_recipe` | `POST /v1/recipes` | 409 on duplicate, see contract §6 |
| `update_recipe` | `PATCH /v1/recipes/{id}` | Requires `If-Match: version` |
| `delete_recipe` | `POST /v1/recipes/{id}/delete` | Soft delete; preview first |
| `restore_recipe` | `POST /v1/recipes/{id}/restore` | Within 30 days |
| `search_recipes` | `GET /v1/recipes:search` | Local full-text search |
| `list_meal_plans` | `GET /v1/meal-plans` | |
| `get_meal_plan` | `GET /v1/meal-plans/{id}` | |
| `create_meal_plan` | `POST /v1/meal-plans` | |
| `update_meal_plan` | `PATCH /v1/meal-plans/{id}` | |
| `delete_meal_plan` | `POST /v1/meal-plans/{id}/delete` | Preview first |
| `add_meal_plan_item` | `POST /v1/meal-plans/{id}/items` | |
| `remove_meal_plan_item` | `DELETE /v1/meal-plans/{id}/items/{itemId}` | Preview first |
| `regenerate_shopping_list` | `POST /v1/meal-plans/{id}/shopping-list:regenerate` | Preview first |
| `list_shopping_list` | `GET /v1/meal-plans/{id}/shopping-list` | |
| `toggle_shopping_item` | `PATCH /v1/meal-plans/{id}/shopping-list/{itemId}` | |
| `log_consumption` | `POST /v1/consumption-log` | For diet tracking |
| `log_weight` | `POST /v1/weight-log` | |
| `list_inventory` | `GET /v1/inventory` | |
| `update_inventory` | `PATCH /v1/inventory/{id}` | |
| `bulk_create_recipes` | `POST /v1/recipes:bulk` | For batch imports |

External (third-party MCP servers, separate processes):

| Tool | Source | Purpose |
|---|---|---|
| `lookup_nutrition` | USDA FDC MCP | Calorie / macro lookup by ingredient name |
| `search_external_recipes` | TheMealDB MCP | Tier 2 recipe source |
| `extract_recipe_url` | Spoonacular MCP | Tier 3 URL extraction |

External MCP servers are independent processes and independent packages. They hold their own keys and are listed by the agent client at startup.

## 5. Resources (optional)

For agents that prefer URI-based reads:

- `rationo://schema` — current OpenAPI summary, so the agent can refresh its knowledge of the data model.
- `rationo://recipes` — full recipe list (paged, read-only).
- `rationo://meal-plans/active` — the user's currently active meal plan.

Resources are convenience shortcuts. The same data is available via tools.

## 6. Authentication flow

1. The user runs `rationo-mcp login` (or sets `RATIONO_AGENT_TOKEN` in env). The MCP server stores the bearer in its own secret store (system keychain on macOS, `pass` on Linux, `dpapi` on Windows — implementation-specific).
2. The MCP server injects the bearer on every REST call. The agent never sees it.
3. The bearer is **per-user**, not per-machine. A user's token works on any machine they configure.
4. Token rotation: when the REST API returns 401, the MCP server asks the user to re-authenticate. The agent sees a clear "auth expired, please log in" tool error, not a stack trace.

## 7. Error mapping

The MCP server translates REST errors into MCP error codes so the agent can branch cleanly:

| REST | MCP error code | MCP message |
|---|---|---|
| 400 | `InvalidParams` | The full validation error JSON |
| 401 | `Unauthorized` | "Rationo auth expired or missing. Run `rationo-mcp login`." |
| 403 | `Forbidden` | "You do not own this entity." |
| 404 | `NotFound` | "Entity {type}:{id} does not exist." |
| 409 version | `Conflict` | Includes `current` and `your_version` |
| 409 duplicate | `AlreadyExists` | Includes `existing` |
| 422 | `InvalidParams` | Per-item bulk errors |
| 429 | `RateLimited` | Includes `retry_after_seconds` |
| 500+ | `InternalError` | "Rationo backend error. Try again in a moment." |

Secrets are stripped before mapping. The agent never sees `Authorization` headers, internal stack traces, or third-party API keys.

## 8. Implementation choices

- **Language:** TypeScript (matches the rest of the monorepo, reuses types from `@rationo/shared`).
- **Transport:** stdio by default (works everywhere, no port management). HTTP+SSE for remote deployment.
- **Package:** `@rationo/mcp`, lives in `packages/mcp/`, part of the npm workspace.
- **Build:** bundled with `tsup` to a single executable, distributed via npm + standalone binary.
- **Versioning:** the MCP server pins its own version, refuses to start if the connected REST API is a different major.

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
