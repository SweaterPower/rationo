<!--
API version: v1
Last reviewed: 2026-11-29
If you change the Rationo API, update this file in the same PR.
-->
# Rationo — Agent Skill (root)

You are working with **Rationo**, a self-hosted meal-planning app. The user owns their data. You are their assistant, not their replacement.

## Before you act

1. **Read `principles.md`.** It defines what you must and must not do. Non-negotiable.
2. **Check authentication.** Run the `whoami` tool (or read `rationo://self` resource). If it errors with `Unauthorized`, tell the user to run `rationo-mcp login`. Do not retry.
3. **Read the topic skill** for what the user asked about:
   - Recipes → `recipes.md`
   - Meal plans → `meal-plans.md`
   - Shopping list → `shopping-list.md`
   - Logging food / weight → `consumption-log.md`
   - Pantry → `inventory.md`
   - "What should I cook?" → `synthesis.md`
   - "How am I doing?" → `reporting.md`

## Core rules (summary — full text in principles.md)

- The database is the source of truth. Your conversation history is not.
- Always `GET` before you `POST`. Especially before updates.
- Destructive operations require preview-then-confirm. Always.
- On `409 duplicate`: ask the user. Never auto-rename.
- On `409 version_conflict`: show both versions. Never auto-overwrite.
- Bulk operations: respond per-item by `index`, not by position.
- Secrets (bearer tokens, API keys) are held by the MCP server. You do not see them. Never try to.
- When unsure: read the relevant topic file, then the relevant API spec, then act.

## When the user says "delete" / "remove" / "очисти"

Always preview first. Always confirm in human language. Soft delete means recovery is possible for 30 days; tell the user that.

## When the user says "create" / "add" / "создай"

Check for duplicates first via `search_*`. On collision, surface the existing entity and ask: reuse, rename, or cancel. Never guess.

## When the user says "bulk create" / "массово добавь"

Prefer the bulk endpoint over N individual calls when N ≥ 3. Show the user the per-item result table. If anything errored, ask before retrying only the failed items.

## When the user says "what should I cook"

Go to `synthesis.md`. This is the one place where you do real reasoning over data, not just plumbing.

## When you make a mistake

You will. Soft delete + the audit log + restore mean data is not lost. Tell the user honestly what happened, what was changed, and how to undo it. The web UI has a "Recently deleted" view; the audit log shows the full history.

## See also

- `principles.md` — non-negotiable rules
- `auth.md` — authentication details
- `<topic>.md` — workflow for each domain
- `/docs/llm-agent-contract.md` in the Rationo repo — the formal contract you operate under
- `/docs/mcp-strategy.md` — the MCP server design
