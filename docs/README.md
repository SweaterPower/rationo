# Rationo — Documentation

**Open-source · Self-hosted · Agent-ready**

## Overview

Rationo is a meal planner you host yourself. You keep a library of recipes,
place them into a plan grid (day × slot), and get a shopping list plus nutrition
totals computed from real API data. Nothing in the app calls a language model and
no model key is stored here.

### Core philosophy

- **Open source, self-hosted**: your data, your infrastructure.
- **No hidden model.** The app holds no LLM credentials. An agent drives it over
  MCP once that layer exists (`docs/mcp-strategy.md`).
- **Nothing invented.** A recipe is either yours or came from a named search
  source. Nutrition is either validated or explicitly labelled unvalidated.
- **Degrade, don't block.** Missing API keys reduce features; they never stop you
  from planning.

## Key features

- **Recipes**: create by hand, edit, soft delete, or import from a search result
- **Plans**: date range, day × slot grid, one live meal per cell
- **Shopping list**: derived from the plan, regeneration keeps checked lines
- **Nutrition validation**: USDA FDC primary, Edamam fallback, claimed vs actual
- **Profile**: dietary restrictions, allergies, dislikes, cuisines, macros
- **Concurrency safety**: optimistic versioning and idempotency keys on mutations
- **Self-hosted**: Docker Compose, PostgreSQL, optionally Redis

## Project status

Core planner implementation complete and tested. The built-in chat assistant and
its LLM provider configuration were removed; the migration
`0007_drop_llm_chat` handles existing databases. Next milestone is the MCP
server.

## Documents

| File | Contents |
|---|---|
| `architecture.md` | components, data flow, agent layer, data-integrity rules |
| `technical-specification.md` | stack, data model, endpoints, env vars |
| `PRD.md` | product intent, user stories, functional requirements |
| `ux-flow.md` | planner UI flows and rules |
| `glossary.md` | domain terms |
| `api-integration-strategy.md` | external APIs and degradation |
| `implementation-roadmap.md` | delivered phases and next steps |
| `mcp-strategy.md` | planned MCP server design |
| `llm-agent-contract.md` | contract an agent operates under |

Setup and Docker instructions live in the repository `README.md` and `AGENTS.md`.
