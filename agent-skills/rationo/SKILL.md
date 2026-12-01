---
name: rationo
description: Use when the user asks about their Rationo meal plans, recipes or shopping lists — how to read and change them through the Rationo MCP tools, including the confirmation rules for deletions.
---

<!--
API version: v1
Last reviewed: 2026-12-01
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

Write (changes data, no extra confirmation needed):

| Tool | What it does |
|---|---|
| `create_recipe` | Create a recipe |
| `update_recipe` | Update a recipe; needs `version` (sent as `If-Match`) |
| `create_meal_plan` | Create a plan with a date range |
| `add_meal_plan_item` | Place a recipe into a (date, meal slot) cell |
| `update_meal_plan_item` | Move an item to another date/slot |
| `remove_meal_plan_item` | Remove an item — **gated**, see below |

Destructive (**gated**: preview first, then explicit "yes"):

| Tool | What it does |
|---|---|
| `delete_recipe` | Soft-delete a recipe |
| `delete_meal_plan` | Soft-delete a plan (restorable, 30 days) |
| `remove_meal_plan_item` | Remove one item from a plan |
| `regenerate_shopping_list` | Rebuild the list from the plan's ingredients |

All writes accept an optional `idempotencyKey` (a UUID). Pass it on retries so a lost answer does not turn into a second recipe or a moved item twice — see `principles.md` §7.

**Not available yet** (do not promise them to the user, do not invent them): restoring recipes, searching recipes, editing/toggling shopping list lines, bulk import, consumption/weight logging, pantry inventory. Restore exists only for whole plans, and only through the web UI.

## Core rules (summary — full text in principles.md)

- The database is the source of truth. Your conversation history is not.
- Always `GET` before you `POST`. Especially before updates.
- Destructive operations are gated by the tool itself: the first call returns a preview and changes nothing.
- On `conflict`: it covers four different problems — a version conflict (has `current` / `your_version`), an occupied plan cell, an entity still used by a plan, and a `network_error` retry whose first attempt is still running ("…already in progress" → wait ~30 s, retry the same call with the same `idempotencyKey`). For the first three, show the current state and ask; never resubmit the same write. Full playbook in `errors.md`.
- On `rate_limited`: retry once only if `details.retry_after_seconds` is 5 or less, otherwise tell the user and stop (`errors.md` §3).
- Secrets (bearer tokens) are held by the MCP server. You do not see them. Never try to.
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

There is no search tool, so check duplicates with `list_recipes` (the list is small enough for a normal user) and compare titles yourself. On a collision, surface the existing recipe and ask: reuse it, or create another with a different title. Never silently create a near-duplicate, and never rename on your own.

## When the user says "bulk create" / "массово добавь"

Not supported yet: there is no bulk tool, and calling `create_recipe` N times in a row is the only way — say so before doing it, and do it one recipe at a time so a single failure does not hide the rest.

## When the user says "what should I cook"

There is no synthesis tool. Do the reasoning yourself on top of `list_recipes` + `get_meal_plan`: respect the profile constraints you can read from the user's recipes and plans, and be explicit that the suggestion comes from their own saved recipes only.

## When you make a mistake

You will. Soft delete means data is not lost: tell the user honestly what happened, what was changed, and that the web UI can restore a deleted plan for 30 days.

## See also

- `principles.md` — non-negotiable rules
- `errors.md` — what to do on 409 / 429 / 412, confirmation flow, safe retries, recovering from a mistake
- `auth.md` — authentication details
- `/docs/llm-agent-contract.md` in the Rationo repo — the formal contract you operate under
- `/docs/mcp-strategy.md` — the MCP server design
