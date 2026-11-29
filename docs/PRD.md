# Product Requirements Document (PRD) — Rationo

## 1. Product Vision

Rationo is a self-hosted meal planner that keeps recipes nutritionally honest. You build a plan from recipes you own or import, place them into a date/slot grid, and get a shopping list plus nutrition totals computed from real API data rather than estimates.

**Rationo is open-source, self-hosted software.** There is no hosted SaaS, no managed service, and no model vendor relationship: the app itself holds no LLM key and calls no model. An agent can drive it later through an MCP server (`docs/mcp-strategy.md`).

## 2. Target Users

**Primary:** Health-conscious individuals who want a repeatable meal-planning workflow and factual nutritional numbers. Privacy-conscious users who want to self-host.

**Secondary:** Fitness enthusiasts tracking macros, people with dietary restrictions requiring precise nutritional data, and open-source enthusiasts who want to extend the app — including through the planned agent (MCP) layer.

## 3. User Stories

| ID | User Story | Priority | Effort |
|-------|---------------------------------------------------------------------------------------------|----------|--------|
| US-01 | Create recipes by hand with ingredients and instructions | P0 | S |
| US-02 | Search real recipes from external databases and add them | P0 | M |
| US-03 | Create a meal plan for a date range | P0 | S |
| US-04 | Place a recipe into a specific day and meal slot | P0 | M |
| US-05 | Move or remove a meal from the plan | P0 | S |
| US-06 | Prevent two meals existing in the same cell | P1 | S |
| US-07 | Generate a shopping list from the plan | P0 | M |
| US-08 | Regenerate the shopping list without losing checked items | P1 | S |
| US-09 | Validate a recipe's nutrition against USDA/Edamam | P0 | L |
| US-10 | See claimed vs validated nutrition per recipe | P0 | M |
| US-11 | See daily nutrition totals for a plan | P1 | M |
| US-12 | Set dietary restrictions in profile | P1 | S |
| US-13 | List allergies and disliked ingredients | P1 | S |
| US-14 | Set daily calorie and macro targets | P1 | S |
| US-15 | Specify preferred cuisines | P1 | S |
| US-16 | View all meal plans | P1 | S |
| US-17 | View plan details (meals per day, recipes, nutrition) | P1 | M |
| US-18 | Self-host via Docker Compose with no required external keys | P0 | S |
| US-19 | Have an agent operate the app without the app holding a model key | P2 | L |

## 4. Functional Requirements

### 4.1 Recipes
- FR-01: System shall let the user create a recipe with title, servings, optional prep/cook times, ingredients, and instructions.
- FR-02: System shall let the user search external recipe databases and import a result as a recipe.
- FR-03: Each recipe records a `sourceType`: `spoonacular`, `themealdb`, `url_extracted`, or `manual`.
- FR-04: Recipes are owned by the user creating them.
- FR-05: Deleting a recipe is a soft delete so plans that reference it keep rendering.

### 4.2 Plans
- FR-06: System shall let the user create a plan with an optional title and a required date range.
- FR-07: System shall let the user place a recipe into a `(date, mealSlot)` cell of a plan.
- FR-08: At most one live meal may exist per cell.
- FR-09: System shall let the user move, change servings of, or remove a meal.
- FR-10: Mutations shall accept an `Idempotency-Key` and an optional `version`.

### 4.3 Shopping List
- FR-11: System shall derive a shopping list from plan items × servings.
- FR-12: Regenerating the list shall preserve the `checked` state of unchanged lines.
- FR-13: Users shall be able to toggle, edit, and delete individual lines.

### 4.4 Validation
- FR-14: System shall validate a recipe's ingredients against USDA FDC, falling back to Edamam.
- FR-15: Validation shall return claimed vs actual per nutrient plus a confidence level.
- FR-16: Validated values shall replace claimed values in plan nutrition totals.
- FR-17: When no nutrition source is configured, validation shall say so rather than estimate.

### 4.5 User Profile
- FR-23: User can set dietary restrictions (multi-select), allergies (free text), disliked ingredients, cuisines, calorie target, macro split, meals per day

### 4.5 Self-Hosting & Deployment
- FR-31: App ships with Docker Compose (PostgreSQL + Redis + app)
- FR-32: No telemetry and no external calls beyond explicitly configured recipe and nutrition APIs
- FR-33: All configuration done via `.env` file for defaults, UI overrides for per-user settings
- FR-34: All external API keys are optional; the app is fully usable with none configured

## 5. Non-Functional Requirements

- NFR-01: Planner reads and single-item mutations respond within 500 ms locally
- NFR-02: Nutritional validation completes within 10 seconds per recipe
- NFR-03: System handles at least 100 concurrent users on one instance
- NFR-05: Recipe and nutrition data cached to reduce API calls
- NFR-06: Graceful degradation when external APIs are unavailable
- NFR-07: Rate limits respected with queue management
- NFR-09: Zero telemetry or analytics calls shipped with the app
- NFR-10: Single-command startup via Docker Compose (docker compose up)

## 6. Success Metrics

- SM-01: Percentage of recipes in plans that come from a named source or explicit manual entry (target: 100%)
- SM-02: Time from opening the planner to a saved plan with the user's own recipes (target: <10 min)
- SM-03: Percentage of recipes with validated rather than claimed nutrition (target: >60%)
