# UX Flow — Rationo

The product is a manual meal planner. There is no chat surface and no assistant
in the UI; an agent drives Rationo later over MCP (`docs/mcp-strategy.md`).

## 1. Workspace Layout

```
┌──────────────────────────────────────────────────────────────────┐
│  Rationo                                                         │
│  Meal planner                                                    │
│                                                                  │
│  📋 Meal Plans        ┌────────────────────────────────────────┐ │
│  🍲 Recipes           │  Plans list / plan grid / plan detail  │ │
│                       │                                        │ │
│  ─────────────────    │                                        │ │
│  ⚙ Profile            │                                        │ │
└──────────────────────────────────────────────────────────────────┘
```

- Sidebar (`app/planner/layout.tsx`): Meal Plans, Recipes, Profile.
- `/` redirects to `/planner`.
- `/meal-plans` and `/meal-plans/[id]` redirect into the planner so old links
  keep working.

## 2. Plans List (`/planner`)

- Shows the user's live plans: title, date range, item count, status.
- "New plan" asks for a title (optional) and a date range, then opens the grid.
- Empty state explains the two steps that matter: create recipes, then place them.

## 3. Recipes (`/planner/recipes`)

- List of the user's recipes with source badge and basic stats.
- Inline form creates or edits a recipe: title, servings, prep/cook minutes,
  ingredients (one per line), instructions (one per line).
- Deleting is a soft delete, so a recipe already used in a plan keeps rendering.

## 4. Plan Detail (`/planner/plans/[id]`)

Day-by-slot grid.

| Slot | Behaviour |
|---|---|
| Empty cell | Click → pick a recipe → it is placed |
| Filled cell | Change recipe, change servings, or remove |
| Conflict | Placing into an occupied cell returns `409` unless the UI explicitly replaces |

Rules the API enforces:

- One live meal per `(plan, date, slot)`.
- A recipe may repeat across days and slots.
- Every mutation carries the plan/item `version`; a stale version returns `409`
  and the UI reloads the affected item instead of overwriting silently.

Daily nutrition totals appear per day when recipe nutrition is known.

## 5. Shopping List

Derived from plan items × servings.

- "Regenerate" rebuilds the list from the current plan.
- Lines whose normalised `(name, unit)` key is unchanged keep their `checked`
  state, so a mid-shop regeneration does not lose progress.
- Users can toggle, edit, or delete individual lines.

## 6. Nutrition Validation

- Available per recipe: send ingredients + servings, get claimed-vs-actual back.
- Uses USDA FDC first, Edamam as fallback; without keys the result says so
  explicitly rather than inventing numbers.
- Validated values replace claimed ones for future plan totals.

## 7. Profile (`/profile`)

Dietary restrictions, allergies, disliked ingredients, preferred cuisines,
daily calorie target, macro split, meals per day. Stored 1:1 with the user and
read by the agent layer once MCP exists.

## 8. Component Inventory

| Component | Used by | Purpose |
|---|---|---|
| Planner layout + sidebar | all planner pages | navigation shell |
| Plan grid | plan detail | date × slot cells |
| Recipe picker | empty cell, form | choose an existing recipe |
| Shopping list panel | plan detail | derived list with checkboxes |
| Recipe form | recipes page | create/edit |
| ErrorBoundary | root layout | catches render errors |

## 9. Error and Empty States

- API failures render an inline message with a retry action; the page never
  shows a blank screen.
- No recipes yet → the plan grid explains that recipes come first.
- No plans yet → the plans list offers to create one.
- Validation unavailable → status badge says "no source" instead of a number.

## 10. Key UX Principles

1. **Nothing is invented.** A recipe is either the user's or came from a named
   search source.
2. **The plan is the source of truth.** Shopping lists and nutrition totals are
   always derived from plan items, never stored as independent input.
3. **Mutations are explicit.** Replacing an occupied cell is a deliberate action,
   not a side effect of a drag-and-drop misfire.
4. **Degrade, don't block.** Missing external API keys reduce features, never
   prevent planning.
