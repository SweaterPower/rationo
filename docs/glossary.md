# Glossary — Rationo

| Term | Definition |
|--------------------------|------------|
| **Meal Plan** | A structured schedule of meals spanning a date range, with Meal Plan Items assigned to specific dates and meal slots. |
| **Meal Plan Item** | A single Recipe assigned to a specific date and meal slot (breakfast, lunch, dinner, snack) within a Meal Plan. |
| **Meal Slot** | A time-based category for a meal within a day: `breakfast`, `lunch`, `dinner`, `snack_1`, `snack_2`. |
| **Cell** | The `(plan, date, mealSlot)` position that holds at most one live Meal Plan Item. |
| **Recipe** | A structured set of ingredients and instructions for preparing a dish. `sourceType` is one of `spoonacular`, `themealdb`, `url_extracted`, or `manual`. |
| **Manual Recipe** | A recipe created by the user in the UI. No external source, no model involved. |
| **Claimed Nutrition** | Nutritional values entered or carried with a recipe. Unverified. |
| **Validated Nutrition** | Values computed by the Validation Pipeline from real API data. Ground truth; overrides claimed values for totals. |
| **Validation Pipeline** | Computes real nutritional values for a recipe's ingredients by querying USDA FDC, falling back to Edamam. |
| **Shopping List** | A derived list of ingredients aggregated across a plan's items × servings. Regeneration preserves `checked` state. |
| **Spoonacular** | External recipe database API (~360k recipes), including URL extraction. Optional. |
| **TheMealDB** | Free recipe database used as the search fallback. No key required. |
| **USDA FoodData Central (FDC)** | Free US government nutrition database. Primary validation source. |
| **Edamam** | Commercial nutrition analysis API. Fallback validation source. |
| **Macros** | Macronutrients: protein, fat, carbohydrates. Users set daily percentage splits in their profile. |
| **Soft Delete** | Rows carry `deleted_at`; reads filter it out. A deleted row frees its unique cell without destroying history. |
| **Optimistic Concurrency** | Mutations send the row's `version`; a stale value returns `409 Conflict` instead of overwriting. |
| **Idempotency Key** | A client-supplied key on a mutation; replaying it returns the original response instead of repeating the write. |
| **Agent Layer (planned)** | External agents (OpenClaw, Claude Desktop, Cursor) reaching Rationo through an MCP server. Not implemented. |
| **MCP** | Model Context Protocol. The cross-agent tool protocol the planned `rationo-mcp` server speaks. |
