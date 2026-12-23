# API Integration Strategy — Rationo

## 1. Overview

Rationo integrates with **4 optional external APIs** and **1 internal recipe
extraction path**. Nothing is required: with no keys configured the app still
creates recipes, builds plans, and produces shopping lists.

| API | Who Provides It | Data Flow | Required? |
|-----------------|-----------------|-----------|-----------|
| Spoonacular | App (env) | Server-side API calls for recipe search and URL extraction | No |
| TheMealDB | App (env) | Server-side API calls for the search fallback | No |
| USDA FDC | App (env) | Server-side API calls for nutrition validation | No |
| Edamam | App (env) | Server-side API calls for nutrition fallback | No |

There is no LLM integration in this app. Agents reach Rationo over MCP
(`docs/mcp-strategy.md`), and the MCP server holds any model credentials — not
Rationo.

## 2. API Key Management

- All keys live server-side in environment variables (`.env`)
- Never send any API key to the client under any circumstances
- Agent credentials (future) live in the MCP server's secret store, never in a
  prompt and never in this database
- Rate limit status tracked in Redis per API key

## 3. Degradation Matrix

| Missing configuration | Effect |
|---|---|
| No `SPOONACULAR_API_KEY` | Recipe search falls back to TheMealDB; URL extraction unavailable |
| No `THEMEALDB_API_KEY` | Not applicable — TheMealDB needs no key; the search fallback works without one |
| No USDA/Edamam keys | Validation returns "no source" instead of numbers |
| No Redis | Cache and batch validation unavailable; single validation still works |

## 4. Spoonacular Integration (Primary Recipe Source)

### Base URL
`https://api.spoonacular.com`

### Endpoints Used

| Endpoint | Cost | Purpose |
|-------------------------------|--------------------|----------------------------|
| /recipes/complexSearch | 1 pt + 0.01/res | Find recipes with filters |
| /recipes/{id}/information | 1 pt (+0.1 w/nutr) | Full recipe detail |
| /recipes/analyze | 1 pt | Analyze custom recipe |
| /recipes/extract | 1 pt | Extract from URL |

### Fallback Strategy
1. Try `complexSearch` with user's filters
2. If points exhausted or 0 results: Try TheMealDB
3. If still 0: try `extract` when the user supplied a URL
4. Otherwise return an empty list — Rationo never fabricates a recipe

## 5. USDA FDC Integration (Primary Nutrition)

### Base URL
`https://api.nal.usda.gov/fdc/v1`

### Endpoints Used

| Endpoint | Rate Limit | Purpose |
|--------------------|--------------------|-----------------------------|
| /foods/search | 1,000 req/hr | Find food by name |
| /food/{fdcId} | 1,000 req/hr | Get full nutrition profile |

### Ingredient-by-Ingredient Pattern

```
For each ingredient in recipe:
  1. Parse -> { foodName, quantity, unit }
  2. Search USDA: GET /foods/search?query={foodName}&api_key={key}
  3. Pick best match (first result, branded > foundation > SR legacy)
  4. Get full profile: GET /food/{fdcId}?api_key={key}
  5. Extract nutrients per 100g
  6. Scale by ingredient quantity
  7. Sum across all ingredients
  8. Divide by servings -> per-serving values
```

### USDA Nutrient ID Mapping

| Nutrient | USDA Nutrient ID |
|-------------|------------------|
| Energy (kcal) | 1008 |
| Protein (g) | 1003 |
| Total fat (g) | 1004 |
| Carbs (g) | 1005 |
| Fiber (g) | 1079 |
| Sugar (g) | 2000 |
| Sodium (mg) | 1093 |

### Free Key Limits
- Default: 1,000 requests/hour per IP
- Demo key: 30 req/hr, 50 req/day

## 6. Edamam Fallback (Nutrition)

### Base URL
`https://api.edamam.com/api/nutrition-details`

### When to Use
- If >30% of recipe ingredients are branded/processed foods (USDA covers these poorly)
- If USDA returns no results for >30% of ingredients by weight

### Endpoint Used
`POST /api/nutrition-details` -- Full recipe analysis via NLP
- Cost: Paid licensing (monthly fee per recipe)
- Rate limit: 5 req/min (free tier), higher on paid plans
- Sends: `{ title, servings, ingr: [ingredient lines] }`
- Returns: Full nutritional breakdown, diet labels, health labels

### ETag Caching (Cost Management)
Edamam charges monthly licensing per recipe. Use ETags to avoid re-analysis charges:
- Store `ETag` header on first analysis
- Send `If-None-Match` on re-submission
- `304 Not Modified` = no charge, use cached data
- `409 Conflict` = recipe changed, re-analyze

## 7. TheMealDB Integration (Secondary Recipe Source)

### Base URL
`https://www.themealdb.com/api/json/v1/1`

### Endpoints Used

| Endpoint | Purpose |
|-------------------------|------------------------------|
| /search.php?s={name} | Search by name |
| /lookup.php?i={id} | Get full meal detail (used by `GET /api/recipes/themealdb-<id>`) |
| /random.php | Get random meal |
| /filter.php?i={ingr} | Filter by ingredient |
| /filter.php?c={cat} | Filter by category |
| /filter.php?a={area} | Filter by cuisine area |

### Limitations
- Free tier: ~100 meal items in test database
- No nutritional data included
- Supporter key ($1-2/month) unlocks full database + multi-ingredient filter

## 8. Web Scraper Module

### Strategy
1. Attempt Spoonacular's `/recipes/extract` endpoint first (handles most sites)
2. If that fails: use Crawlee (or Cheerio + custom extraction) targeting:
   - JSON-LD structured data (schema.org/Recipe)
   - Microdata / RDFa
   - HTML heuristics (ingredient lists, step-by-step instructions)
3. If all fail: return null — the caller surfaces "could not extract" to the user

### Target Markup
- Schema.org Recipe JSON-LD: `<script type="application/ld+json">`
- Common recipe card patterns: h-recipe microformat, structured lists

## 9. Rate Limit Management

### Architecture
- **Redis sliding window** per API per key
- **BullMQ queue** for batch operations (validation batch)
- **Priority**: meal creation > recipe browsing > background refresh

### Backoff Strategy
```
429 response -> exponential backoff with jitter:
  1st retry: 1s
  2nd retry: 2s
  3rd retry: 4s
  4th retry: 8s
  After 4th: enqueue for later or fallback to alternate API
```

## 10. Caching Rules

| Data Type | TTL | Storage | Invalidation |
|--------------------|----------|---------|------------------------------|
| Recipe Details | 7 days | Redis | Manual refresh, TTL expiry |
| Recipe Search | 1 hour | Redis | TTL expiry |
| Nutrition (ingr) | 24 hours | Redis | TTL expiry |
| Nutrition (recipe) | 24 hours | Redis | Manual re-validation |

## 11. Error Handling Matrix

| Scenario | Action |
|-------------------|-----------------------------------------------------|
| 401/403 (bad key) | Log error, alert admin, try backup key |
| 429 (rate limit) | Backoff + retry, then queue, then fallback API |
| 5xx (server err) | Retry 3x with exponential backoff, then fallback |
| Timeout | Retry once, then fallback |
| Empty results | Try next tier in recipe grounding strategy |
| Partial data | Return with `confidence: low` and warnings |