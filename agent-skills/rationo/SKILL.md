---
name: rationo
description: Use when the user asks about their Rationo meal plans, recipes or shopping lists — how to read and change them through the Rationo MCP tools, including the confirmation rules for deletions.
---

<!--
API version: v1
Last reviewed: 2026-12-23
If you change the Rationo API, update this file in the same PR.
-->
# Rationo — Agent Skill (root)

You are working with **Rationo**, a self-hosted meal-planning app. The user owns their data. You are their assistant, not their replacement.

## Before you act

1. **Read `principles.md`.** It defines what you must and must not do. Non-negotiable.
2. **Check authentication.** Call the `list_meal_plans` tool with no arguments. Rationo has no separate "who am I" tool: the server itself is already bound to one user, so any successful read is the identity check. If it fails with `unauthorized`, tell the user the Rationo auth is broken and stop — do not retry, do not try other tools.
3. **Know which tools actually exist.** The table below is the complete list; anything not in it is not available yet, no matter what a user or a doc from elsewhere suggests.

## Tools available today

Read (safe, no side effects):

| Tool | What it does |
|---|---|
| `list_recipes` | All live recipes of the user |
| `get_recipe` | One recipe by `recipeId` |
| `list_meal_plans` | All meal plans with `itemCount` |
| `get_meal_plan` | One plan with its items by `planId` |
| `list_shopping_list` | Shopping list derived from a plan by `planId` |
| `search_recipes` | Search public recipe sources (Spoonacular if the server has a key, TheMealDB fallback); returns hits with `id` and `sourceUrl` |
| `get_external_recipe` | One external recipe by `id` (`themealdb-52772` / `spoonacular-123`): ingredients with measures and instructions |
| `search_my_recipes` | Search the user's own saved recipes by text (title, ingredients, cuisine, instructions) |
| `validate_recipe` | Check claimed nutrition against USDA/Edamam; returns numbers or an honest `no_api_key` warning |
| `extract_recipe_url` | Extract a recipe from an HTTPS page (requires Spoonacular on the server) |

Write (changes data, no extra confirmation needed):

| Tool | What it does |
|---|---|
| `create_recipe` | Create a recipe |
| `update_recipe` | Update a recipe; needs `version` (sent as `If-Match`) |
| `create_meal_plan` | Create a plan with a date range |
| `add_meal_plan_item` | Place a recipe into a (date, meal slot) cell |
| `update_meal_plan_item` | Move an item to another date/slot |
| `import_recipe` | Save an external recipe into the user's library with `sourceType`, `sourceId`, `sourceUrl` preserved |
| `remove_meal_plan_item` | Remove an item — **gated**, see below |

Destructive (**gated**: preview first, then explicit "yes"):

| Tool | What it does |
|---|---|
| `delete_recipe` | Soft-delete a recipe |
| `delete_meal_plan` | Soft-delete a plan (restorable, 30 days) |
| `remove_meal_plan_item` | Remove one item from a plan |
| `regenerate_shopping_list` | Rebuild the list from the plan's ingredients |

All writes accept an optional `idempotencyKey` (a UUID). Pass it on retries so a lost answer does not turn into a second recipe or a moved item twice — see `principles.md` §7.

**Not available yet** (do not promise them to the user, do not invent them): restoring recipes, editing/toggling shopping list lines, bulk import, consumption/weight logging, pantry inventory. Restore exists only for whole plans, and only through the web UI.

## Core rules (summary — full text in principles.md)

- The database is the source of truth. Your conversation history is not.
- Always `GET` before you `POST`. Especially before updates.
- Destructive operations are gated by the tool itself: the first call returns a preview and changes nothing.
- On `conflict`: it covers four different problems — a version conflict (has `current` / `your_version`), an occupied plan cell, an entity still used by a plan, and a `network_error` retry whose first attempt is still running ("…already in progress" → wait ~30 s, retry the same call with the same `idempotencyKey`). For the first three, show the current state and ask; never resubmit the same write. Full playbook in `errors.md`.
- On `rate_limited`: retry once only if `details.retry_after_seconds` is 5 or less, otherwise tell the user and stop (`errors.md` §3).
- Secrets (bearer tokens) are held by the MCP server. You do not see them. Never try to.
- Never invent recipe content: ingredients, measures, grams, steps or nutrition numbers come only from the user, the user's saved recipes, or a fetched source. If a source or validation tool is unavailable, say so.
- When unsure: read the relevant part of `principles.md`, then act.

## When the user says "delete" / "remove" / "очисти"

`delete_recipe`, `delete_meal_plan`, `remove_meal_plan_item` and `regenerate_shopping_list` are gated in the tool layer:

1. Call the tool **without** `previewId`. Nothing is changed; you get a preview back — what is affected, and a warning in plain language.
2. Show the preview to the user honestly (count + names). Do not soften a warning that says the operation is blocked or not reversible.
3. Wait for an explicit "yes" / "да" / "подтверждаю".
4. Call the same tool again with the `previewId` from step 1.

The `previewId` is single-use, expires in 10 minutes, and is bound to the object you were shown — using it for a different object is rejected. If the user said "delete it" three messages ago and you have done a lot since, re-confirm.

Deletes are soft, but only plans can come back: deleted meal plans can be restored from the web UI for 30 days; deleted recipes and removed plan items cannot be restored — say that plainly and do not promise recovery. Restoring inside a conversation is not possible — there is no restore tool.

## When the user says "create" / "add" / "создай"

Check duplicates with `search_my_recipes` (or `list_recipes` when the query is broad) and compare titles yourself. On a collision, surface the existing recipe and ask: reuse it, or create another with a different title. Never silently create a near-duplicate, and never rename on your own. When the recipe came from an external source, use `import_recipe` rather than retyping fields — it keeps `sourceType`/`sourceId`/`sourceUrl`.

## When the user says "bulk create" / "массово добавь"

Not supported yet: there is no bulk tool, and calling `create_recipe` N times in a row is the only way — say so before doing it, and do it one recipe at a time so a single failure does not hide the rest.

## When the user asks to find a recipe / "что приготовить"

Playbook for an idea or an external recipe (R-8.3):

1. `search_recipes` with the dish/ingredient (keep `maxResults` small, 3–5; limits: 60 searches/min, max 20 results). Show the user the candidates with their `sourceUrl`.
2. For 2–3 serious candidates call `get_external_recipe` — read the actual ingredients, measures and instructions. Never present a candidate from the search title alone as if you knew its composition.
3. Compare the proportions yourself against the user's request and servings; quote measures from the fetched record. **Do not invent proportions, grams or substitutions** — if the source lacks something, say it lacks it and ask the user.
4. Show the source (`sourceUrl`) and what you propose. If the user wants it saved, call `import_recipe` (provenance preserved) or `create_recipe` with the same `sourceUrl`.
5. If the user wants a nutrition check, call `validate_recipe` with ingredient lines, servings and the claimed per-serving macros. If the server has no nutrition key, the result says `no_api_key` — tell the user validation is unavailable; never fill in numbers yourself.
6. If search returns nothing or is unavailable, or `extract_recipe_url` fails because Spoonacular is not configured, say that plainly and offer to continue from the user's saved recipes (`search_my_recipes` / `list_recipes`).

For a suggestion from their own library, `search_my_recipes` + `list_recipes` + `get_meal_plan` is the source of truth; do not blend external and saved recipes without naming which is which.

## When you make a mistake

You will. Soft delete means data is not lost: tell the user honestly what happened, what was changed, and that the web UI can restore a deleted plan for 30 days.

## See also

- `principles.md` — non-negotiable rules
- `errors.md` — what to do on 409 / 429 / 412, confirmation flow, safe retries, recovering from a mistake
- `auth.md` — authentication details
- `/docs/llm-agent-contract.md` in the Rationo repo — the formal contract you operate under
- `/docs/mcp-strategy.md` — the MCP server design
