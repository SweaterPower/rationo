# API Integration Strategy — Rationo

## 1. Overview

Rationo integrates with **5 external APIs** and **1 internal web scraping module**. Unlike a typical SaaS app, the most critical API — the LLM — is **user-provided**. Every user brings their own LLM endpoint. The other APIs (recipe databases, nutrition) are optional and provided by the app operator.

| API | Who Provides It | Data Flow | Required? |
|-----------------|-----------------|-----------|-----------|
| User's LLM | User | User configures in settings, stored encrypted, used for chat | Yes |
| Spoonacular | App (env) | Server-side API calls for recipe search | No |
| TheMealDB | App (env) | Server-side API calls for recipe fallback | No |
| USDA FDC | App (env) | Server-side API calls for nutrition validation | No |
| Edamam | App (env) | Server-side API calls for nutrition fallback | No |
| Web Scraper | App (infra) | Internal module, no external service | No |

## 2. API Key Management

- All keys stored server-side in environment variables (`.env`) for Spoonacular, USDA, Edamam
- LLM API key is per-user, stored encrypted in PostgreSQL (AES-256-GCM)
- Never send any API key to the client under any circumstances
- Key rotation supported via fallback keys per service
- Rate limit status tracked in Redis per API key

## 3. LLM Provider Integration (User-Provided)

This is the **only required API** for the app to function. The user brings their own.

### How It Works
- User enters their LLM endpoint details in the app settings UI
- Details stored encrypted in `user_llm_configs` table
- On chat session creation, the app decrypts the config and creates an OpenAI-compatible client
- The Vercel AI SDK handles streaming, tool calling, and error handling

### Configuration Fields
| Field | Example | Notes |
|-------|---------|-------|
| base_url | https://api.openai.com/v1 | Any OpenAI-compatible endpoint |
| api_key | sk-... | Encrypted at rest |
| model_name | gpt-4o, llama-3.1-70b, claude-3-opus | Model available at the endpoint |
| max_tokens | 4096 | Max tokens per response |
| temperature | 0.7 | Response randomness |

### Supported Providers (OpenAI-compatible)
- OpenAI, Azure OpenAI, Ollama, vLLM, Groq, Together AI, Fireworks AI, Perplexity, DeepSeek, any custom proxy

### Connection Testing
- POST /api/llm/test sends a minimal chat completion request
- Returns: success bool, latency, model name, tool calling support
- Tool calling support critical — app depends on it for recipe search

### Security
- API key encrypted with AES-256-GCM using app-wide ENCRYPTION_KEY from .env
- On GET /api/llm/config, the key field is masked (sk-...XXXX)
- Active chat sessions snapshot the LLM config ID — changing config mid-session won't break it

### Fallback Chain
1. User's configured LLM (from DB)
2. Environment default LLM (LLM_DEFAULT_* vars in .env)
3. Error: "No LLM configured" prompt shown to user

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
3. If still 0: Try `extract` or web scrape from user's suggested URL
4. Last resort: LLM generates recipe with `is_llm_generated: true` badge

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
| /lookup.php?i={id} | Get full meal detail |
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
3. If all fail: return null -> LLM fallback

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