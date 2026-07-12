# UX Flow — Rationo Meal Plan Creation

## 1. Workspace Layout

The main workspace for meal plan creation is a **single window with three tabs**:

```
┌─────────────────────────────────────────────────────────────────────┐
│  [Chat]  [Recipes (3)]  [Meal Plan]                                 │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│              Main content area (context-dependent)                   │
│                                                                     │
│  Chat tab:    streaming AI conversation + embedded recipe cards     │
│  Recipes tab: list of all session recipes with management controls  │
│  Meal Plan:   drag-and-drop timeline with day-based grid            │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### Tab Behavior

| Tab | When Visible | Purpose |
|-------|------------------|---------|
| Chat | Always (active by default) | Conversational AI, recipe suggestions, card display |
| Recipes | After >= 1 recipe created | Review all recipes, quote to AI, manage |
| Meal Plan | After user clicks "Start Planning" | Drag-and-drop timeline, day assignment |

### Two-Phase Flow

The session transitions through two phases:

```
PHASE 1: Recipe Collection           PHASE 2: Meal Planning
┌─────────────────────────┐         ┌─────────────────────────┐
│ Chat (free discussion)  │  ──→   │ Chat (timeline discuss) │
│ Recipe List (growing)   │         │ Meal Plan Tab (active)  │
│ AI generates recipes    │         │ Drag & drop timeline    │
│ User refines / edits    │         │ AI suggests schedule    │
└─────────────────────────┘         └─────────────────────────┘
       │                                    │
       └── User: "Ready to plan" ──────────→┘
                                            │
                                            └── User: "Finalize" → persisted Meal Plan
```

**Phase transition**: Triggered when user clicks "Start Planning" or says something like "let's make a plan". At this point, all confirmed recipes are frozen from further editing (but can still be duplicated in the timeline).

---

## 2. Chat Recipe Cards

### What They Are

When the AI generates or references a recipe, it outputs a **structured text block** in the chat. The frontend parses this block and renders it as a rich **Recipe Card** embedded in the message flow.

### Structured Data Format

The AI outputs recipes in a delimited format that the frontend parses:

```
{{recipe
id: recipe_1
title: "Spicy Chickpea & Sweet Potato Bowl"
source: spoonacular
source_id: "716429"
source_url: "https://spoonacular.com/..."
image_url: "https://..."
servings: 2
prep_time: 15
cook_time: 25
calories: 485
protein: 18g
fat: 14g
carbs: 68g
tags: [vegan, high-fiber, budget-friendly]
ingredients:
  - 400g sweet potato, cubed
  - 1 can chickpeas, drained
  - 2 tbsp olive oil
  - 1 tsp smoked paprika
  - 200g spinach
  - 1 lemon, juiced
instructions:
  1. Preheat oven to 200°C. Toss sweet potato with oil and paprika, roast 25 min.
  2. Drain chickpeas, pat dry, add to tray for last 10 min.
  3. Wilt spinach in a pan with garlic.
  4. Serve sweet potato and chickpeas over spinach, squeeze lemon.
  5. Top with tahini dressing if desired.
}}
```

**Rendering rules:**
- Opening `{{recipe` on its own line starts a recipe block
- Fields are `key: value` with consistent indentation
- Lists use `- ` prefix (ingredients, tags, instructions)
- Closing `}}` on its own line ends the block
- Unknown fields are ignored (forward-compatible)

### Recipe Card UI

The rendered card in the chat looks like:

```
┌──────────────────────────────────────────────────────┐
│  [source badge: Spoonacular]  [recipe_1]            │
│                                                      │
│  Spicy Chickpea & Sweet Potato Bowl                  │
│  ═══════════════════════════════════════════         │
│                                                      │
│  ⏱ 15m prep · 25m cook · 2 servings                  │
│                                                      │
│  🔥 485 cal · P 18g · F 14g · C 68g                 │
│                                                      │
│  [vegan] [high-fiber] [budget-friendly]              │
│                                                      │
│  ┌──────────────────────────────────────────────────┐│
│  │ Ingredients (6)                      ▼ expand    ││
│  │  • 400g sweet potato, cubed                      ││
│  │  • 1 can chickpeas, drained                      ││
│  │  • ...                                           ││
│  └──────────────────────────────────────────────────┘│
│                                                      │
│  [+ Add to Meal Plan]  [💬 Reference]   [✕ Remove]  │
│                                                      │
│  ─── AI said: "This bowl is packed with..." ─────    │
└──────────────────────────────────────────────────────┘
```

### Card Actions

| Action | Behavior |
|--------|----------|
| **+ Add to Meal Plan** | Adds recipe to the session's recipe list (Recipes tab) |
| **💬 Reference** | Prefills the chat input with `@recipe_1 ` so user can discuss |
| **✕ Remove** | Removes recipe from session context |
| **Expand/ Collapse** | Toggles ingredient list and instructions visibility |

---

## 3. Recipe Reference System

### Internal Recipe IDs

Every recipe created within a chat session gets a **session-scoped internal ID**:

- Format: `recipe_1`, `recipe_2`, `recipe_3`, ...
- Monotonically increasing within the session
- Persists across the session lifecycle (chat → recipe list → meal plan)
- Used by both the LLM (in structured data) and the UI (for card rendering)

### How AI References Recipes

The AI can reference recipes naturally in conversation. The app resolves references:

- **User says**: "Let's make recipe_2 but with tofu instead of chicken"
- **AI sees**: The recipe_2 data structure in context, along with the user's modification request
- **AI outputs**: A new `{{recipe ...}}` block with `id: recipe_3` (new) or the AI can specify `id: recipe_2` to overwrite
- **Frontend**: If `id` matches an existing recipe, the existing card is **updated in place** in both chat and Recipes tab. If `id` is new, a new card is appended.

### Quoting Recipes to AI

Three ways to reference a recipe in chat:

1. **💬 Reference button**: Inserts `@recipe_1 ` into input — user adds free text after it
2. **Free speech**: User says "the chickpea bowl" — LLM with access to recipe list can identify it
3. **Drag from Recipes tab**: User drags recipe card from Recipes tab into chat input area, inserting structured reference

---

## 4. Recipe List Tab

### Layout

```
┌─────────────────────────────────────────────────────────────────┐
│  [Chat]  [Recipes (3)]  [Meal Plan]                             │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  Recipes in this session (3):                                   │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ [recipe_1] Spicy Chickpea Bowl         [Edit] [Use] [✕]    ││
│  │ 🔥 485 cal · P 18g · F 14g · C 68g   ✅ Validated           ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                  │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ [recipe_2] Grilled Salmon Salad          [Edit] [Use] [✕]   ││
│  │ 🔥 420 cal · P 32g · F 18g · C 22g     ⏳ Pending validation ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                  │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ [recipe_3] Overnight Oats                [Edit] [Use] [✕]   ││
│  │ 🔥 310 cal · P 12g · F 8g · C 48g     ❌ Validation failed  ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                  │
│  [Start Planning — use these 2 validated recipes]               │
│                                                                  │
│  (Tip: drag a recipe to chat to ask AI to modify it)            │
└─────────────────────────────────────────────────────────────────┘
```

### Actions on Recipes Tab

| Action | Behavior |
|--------|----------|
| **Edit** | Opens inline editor OR prefills chat with `@recipe_1 update: ...` — AI outputs updated recipe block |
| **Use** (drag to chat) | Drag recipe card into chat input → inserts structured reference, user types instructions |
| **✕ Remove** | Removes from session (with undo toast) |
| **Start Planning** | Transitions to Phase 2, opens Meal Plan tab |

### Status Indicators

| Status | Meaning |
|--------|---------|
| ✅ Validated | Nutrition validation complete, data verified |
| ⏳ Pending validation | Recipe created but not yet validated |
| ❌ Validation failed | Could not validate nutrition for this recipe |
| ✏️ Modified | Recipe was edited by user/AI after creation |

---

## 5. Meal Plan Timeline Tab

### Layout

```
┌─────────────────────────────────────────────────────────────────┐
│  [Chat]  [Recipes (3)]  [Meal Plan]                             │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  Start: [2026-07-06]  End: [2026-07-12]   [7 days]             │
│                                                                  │
│  ┌─────────┬──────────┬──────────┬──────────┬──────────┐       │
│  │         │ Mon 7/6  │ Tue 7/7  │ Wed 7/8  │ Thu 7/9  │ ...   │
│  ├─────────┼──────────┼──────────┼──────────┼──────────┤       │
│  │Breakfast│ [Oats]   │ [Oats]   │ [Smooth] │ [Oats]   │       │
│  │         │          │          │          │          │       │
│  ├─────────┼──────────┼──────────┼──────────┼──────────┤       │
│  │ Lunch   │ [Bowl]   │ [Salad]  │ [Bowl]   │ [Salad]  │       │
│  │         │          │          │          │          │       │
│  ├─────────┼──────────┼──────────┼──────────┼──────────┤       │
│  │ Dinner  │ [Salmon] │ [Pasta]  │ [Salmon] │ [Pasta]  │       │
│  │         │          │          │          │          │       │
│  ├─────────┼──────────┼──────────┼──────────┼──────────┤       │
│  │ Snack   │ [Yogurt] │ [Nuts]   │ [Yogurt] │ [Nuts]   │       │
│  └─────────┴──────────┴──────────┴──────────┴──────────┘       │
│                                                                  │
│  Available recipes: [Bowl] [Salad] [Salmon] [Oats] [Pasta] ...  │
│                                                                  │
│  Daily nutrition: Mon 7/6 · 1,850 cal · P 98g · F 52g · C 212g │
│                                                                  │
│  [Ask AI to schedule]  [Auto-fill gaps]  [Preview Plan Card]    │
│                                                                  │
│  [Finalize Plan]                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### Interactions

| Interaction | Behavior |
|-------------|----------|
| **Drag recipe** from Available → Day/Slot cell | Assigns recipe to that slot |
| **Drag cell** to another cell | Move recipe to different day/slot |
| **Right-click cell** | Context menu: Remove, Duplicate to..., Replace with... |
| **Duplicate** | Make a copy of a recipe in another slot |
| **Click empty cell** | Opens recipe picker from Available list |
| **Date picker** | Changes the date range, recalculates days |
| **Auto-fill gaps** | AI assigns unassigned recipes to empty slots |
| **Ask AI to schedule** | Opens chat with current timeline context, AI outputs structured meal plan |

### Structured Meal Plan Format (for AI output)

When the AI generates a meal plan, it outputs a structured block:

```
{{meal_plan
start_date: "2026-07-06"
end_date: "2026-07-12"
days:
  - date: "2026-07-06"
    meals:
      - slot: breakfast
        recipe_id: recipe_4
        servings: 1
      - slot: lunch
        recipe_id: recipe_1
        servings: 1
      - slot: dinner
        recipe_id: recipe_2
        servings: 2
      - slot: snack
        recipe_id: recipe_3
        servings: 1
  - date: "2026-07-07"
    meals:
      - slot: breakfast
        recipe_id: recipe_4
        servings: 1
      - slot: lunch
        recipe_id: recipe_5
        servings: 1
      - slot: dinner
        recipe_id: recipe_6
        servings: 1
}}
```

### Meal Plan Preview Card

When AI outputs a `{{meal_plan}}` block, it renders as a **Meal Plan Preview Card** in the chat:

```
┌──────────────────────────────────────────────────────────┐
│  📅 Proposed Meal Plan · Jul 6–12                        │
│                                                          │
│  Mon 7/6: [Bowl] [Salmon] [Oats]  →  1,850 cal          │
│  Tue 7/7: [Salad] [Pasta] [Oats]   →  1,920 cal          │
│  Wed 7/8: [Bowl] [Salmon] [Smooth] →  1,780 cal          │
│  ...                                                      │
│                                                          │
│  [Apply Plan]  [Modify with AI]  [Dismiss]               │
└──────────────────────────────────────────────────────────┘
```

If user clicks **Apply Plan**, the Meal Plan tab is populated with the schedule. User can then drag-and-drop to adjust before finalizing.

If user clicks **Modify with AI**, chat input is prefilled with context like "Adjust the plan so dinners are lighter", AI outputs a new `{{meal_plan}}` block.

---

## 6. Two-Phase Flow in Detail

### Phase 1: Recipe Collection

**Status**: `suggesting_recipes`

```
User: "I want high-protein dinners for next week"

AI: "Let me find some options..."
    [search_recipes tool call → results]
    {{recipe
    id: recipe_1
    title: "Grilled Salmon Salad"
    ...
    }}
    {{recipe
    id: recipe_2
    title: "Chicken Stir-fry"
    ...
    }}

User: "@recipe_1 looks good but can we make it with tofu?"

AI: "Sure! Here's the updated version..."
    {{recipe
    id: recipe_1           ← same ID → card updates in place
    title: "Grilled Tofu Salad"
    ...
    }}

User: [clicks +Add to Meal Plan on recipe_1 and recipe_2]

User: "Let's plan"  OR  clicks [Start Planning]
  → Phase transition
```

During Phase 1:
- Recipes tab shows accumulated recipes
- User can freely add/remove/edit recipes
- AI can modify existing recipes (same ID = update, new ID = add)
- Validation can be triggered per recipe or batch

### Phase 2: Meal Planning

**Status**: `planning`

```
AI: "Great! Here's a suggested schedule for next week:"
    {{meal_plan
    start_date: "2026-07-06"
    end_date: "2026-07-12"
    days:
      - date: "2026-07-06"
        meals:
          - slot: dinner
            recipe_id: recipe_1
            servings: 2
          ...
    }}

User: [sees Meal Plan Preview Card → clicks Apply Plan]
  → Meal Plan tab populates with timeline

User: [drags recipe_2 from Monday lunch to Tuesday lunch]
User: "Can you suggest a breakfast to go with this?"

AI: "How about this overnight oats recipe?"
    {{recipe
    id: recipe_7
    title: "Protein Overnight Oats"
    }}
    [renders as Recipe Card in chat]

User: [clicks +Add to Meal Plan → drags to Monday breakfast slot]

User: "This looks good"
  → Clicks [Finalize Plan]
  → Plan persisted, session status → completed, archived
```

---

## 7. Non-Chat Meal Plan Creation

Users can create meal plans entirely without AI:

1. Click **"New Meal Plan"** → choose **"Manual"** (skip AI chat)
2. Set date range, meals per day
3. Browse/import existing recipes from the recipe database
4. Drag-and-drop recipes onto the timeline
5. Manually enter nutritional data or skip validation
6. Save as finalized meal plan

This path skips the Chat tab entirely and goes straight to the Meal Plan timeline.

---

## 8. UI Component Inventory

| Component | Where Used | Description |
|-----------|-----------|-------------|
| RecipeCard | Chat (embedded), Recipes tab, Meal Plan cells | Compact recipe display with actions |
| RecipeDetailCard | Chat (expanded view), Recipes tab (expanded) | Full recipe with ingredients, instructions, nutrition |
| MealPlanPreviewCard | Chat (Phase 2) | Summary of proposed schedule with Apply button |
| MealPlanTimeline | Meal Plan tab | Grid of days × meal slots, drag-and-drop |
| RecipePicker | Meal Plan tab (empty cell click) | Modal/bottom sheet to select from available recipes |
| RecipeStatusBadge | Card header | Validated / Pending / Failed / Modified |
| ChatInput | Chat tab | Text input + recipe reference support (@recipe_N) |
| PhaseIndicator | Top of workspace | Shows "Phase 1: Recipes" / "Phase 2: Planning" |

---

## 9. Structured Data Parsing Pipeline

```
AI Message (text)
  │
  ├─ Contains {{recipe ...}} ?
  │   └→ Parse block → Recipe object → RecipeCard UI component
  │
  ├─ Contains {{meal_plan ...}} ?
  │   └→ Parse block → MealPlan object → MealPlanPreviewCard
  │
  ├─ Contains @recipe_N reference in user message ?
  │   └→ Resolve to recipe context → inject into AI prompt
  │
  └─ Plain text → Render as normal chat message
```

### Backend Parsing

The backend (Chat Service) also parses structured blocks from AI output to maintain session state:

```typescript
// Server-side: after AI responds, before saving message
function extractRecipeBlocks(text: string): ParsedRecipe[] {
  const regex = /\{\{recipe\n([\s\S]*?)\n\}\}/g;
  // Parse key: value pairs, list items
  // Return structured recipe objects
}

function extractMealPlanBlocks(text: string): ParsedMealPlan | null {
  const regex = /\{\{meal_plan\n([\s\S]*?)\n\}\}/s;
  // Parse YAML-like structure
  // Return structured meal plan object
}
```

### Session Context Updates

After extracting blocks, the Chat Service updates session context:

```typescript
// Session context is a JSONB field on chat_sessions
interface SessionContext {
  phase: 'suggesting_recipes' | 'planning';
  recipes: ParsedRecipe[];       // All recipes created in this session
  tentativePlan: ParsedMealPlan | null;  // Last AI-proposed meal plan
  selections: string[];          // recipe IDs user has confirmed
}
```

---

## 10. System Prompt Additions

The following sections are appended to the existing system prompt during each phase:

### Phase 1: Additional Prompt

```
## Recipe Data Format
When suggesting a recipe, use this exact format:

{{recipe
id: recipe_N
title: "Recipe Name"
source: spoonacular|themealdb|url_extracted|llm_generated
source_id: "external_id_if_applicable"
source_url: "url_if_applicable"
servings: 2
prep_time: 15
cook_time: 25
calories: 485
protein: "18g"
fat: "14g"
carbs: "68g"
tags: [tag1, tag2]
ingredients:
  - quantity unit ingredient_name, notes
instructions:
  1. Step one.
  2. Step two.
}}

Important rules:
- Use a NEW id (recipe_N+1) for brand-new recipe suggestions.
- Use an EXISTING id (recipe_N) when MODIFYING a recipe that already exists in the session.
- Assign sequential IDs: recipe_1, recipe_2, etc.
- Include approximate nutritional values (calories, protein, fat, carbs) — these will be replaced by validation later.
- If the recipe was found via search_recipes or get_recipe_detail, include the source and source_id.
- Wrap in {{recipe ...}} delimiters, each on their own line.
```

### Phase 2: Additional Prompt

```
## Meal Plan Data Format
When proposing a meal schedule, use this exact format:

{{meal_plan
start_date: "YYYY-MM-DD"
end_date: "YYYY-MM-DD"
days:
  - date: "YYYY-MM-DD"
    meals:
      - slot: breakfast|lunch|dinner|snack
        recipe_id: recipe_N
        servings: 1
}}

Important rules:
- Only reference recipe IDs that exist in the current session's recipe list.
- Cover every day from start_date to end_date.
- Each day should have meals matching the user's meals_per_day setting.
- If you need a recipe that hasn't been added yet, suggest it as a {{recipe ...}} block first.
```

---

## 11. State Machine (Updated)

```
suggesting_recipes (Phase 1)
  │  User chats with AI, recipes are suggested and refined
  │  Recipe List tab populates, validation runs
  │  User clicks "Start Planning" or says "let's plan"
  ▼
planning (Phase 2)
  │  AI proposes meal plan timeline
  │  Meal Plan tab becomes active
  │  User drag-and-drop, AI refines on request
  │  User clicks "Finalize"
  ▼
awaiting_confirmation
  │  Summary shown, last chance to go back
  ▼
completed
  │  Meal plan persisted
  │  Chat archived
  ▼
archived (30 days)
```

---

## 12. Key UX Principles

- **Recipes are first-class chat objects**: They render as rich cards, not raw text. AI sees them as structured data, user sees them as UI.
- **In-place updates**: When AI edits a recipe (same ID), the card updates in the chat where it was originally posted AND in the Recipes tab. No duplicate.
- **Phase transitions are fluid**: User can always go back to chat from the Meal Plan tab. Recipes tab is always available.
- **Non-destructive AI output**: When AI proposes a meal plan, it's a preview — user must Apply before it modifies the timeline. User edits in the timeline are preserved unless explicitly overwritten by AI.
- **Free speech works**: User doesn't need to use `@recipe_1` syntax — LLM can resolve "the chickpea bowl" from context. The `@` syntax is a convenience shortcut.
- **Manual path always available**: Chat is optional for power users who want direct timeline manipulation.