# Glossary — Rationo

| Term | Definition |
|--------------------------|------------|
| **Meal Plan** | A structured schedule of meals spanning a date range, with Meal Plan Items assigned to specific dates and meal slots. |
| **Meal Plan Item** | A single Recipe assigned to a specific date and meal slot (breakfast, lunch, dinner, snack) within a Meal Plan. |
| **Recipe** | A structured set of ingredients and instructions for preparing a dish. May originate from an external database, URL extraction, or AI generation. |
| **Recipe Grounding** | The process of ensuring that an AI-suggested meal is backed by a real, verifiable recipe rather than fabricated by the LLM. Uses a tiered strategy: database -> scrape -> LLM fallback. |
| **Validation Pipeline** | An automated system that computes the real nutritional values of an AI-suggested recipe by querying authoritative nutrition APIs. |
| **Nutritional Validation** | Computing actual nutritional values (calories, macros, micronutrients) for a recipe's ingredients using authoritative sources like USDA FDC or Edamam. |
| **Claimed Nutrition** | Nutritional values estimated by the AI/LLM when first suggesting a recipe. These are unverified and potentially inaccurate. |
| **Validated Nutrition** | Nutritional values computed by the Validation Pipeline using real API data. This is the ground truth. |
| **Chat Session** | A single conversation between the user and the AI for the purpose of creating one meal plan. Lifecycle: active -> awaiting_validation -> awaiting_confirmation -> completed -> archived. |
| **AI Tool Call** | A function the LLM can invoke to perform actions outside of text generation (e.g., `search_recipes`, `get_recipe_detail`). The tool name, parameters, and result are tracked in the message history. |
| **LLM Fallback** | The last resort in the recipe grounding strategy: when all real recipe sources (database, URL extraction, web scraping) fail, the LLM generates a recipe from scratch. These are clearly labeled as "AI-Generated." |
| **Spoonacular** | Primary external recipe database API with ~360,000+ recipes. Includes nutritional data, analyzed instructions, and URL extraction capabilities. |
| **TheMealDB** | Secondary free/open-source recipe database API. Good for common dishes. Limited set in free tier; no nutritional data. |
| **USDA FoodData Central (FDC)** | Free U.S. government nutrition database covering 400,000+ foods including branded products. Primary source for nutritional validation. |
| **Edamam** | Commercial nutrition analysis API using NLP. Used as a fallback when the USDA database has poor coverage of a recipe's ingredients. |
| **Meal Slot** | A time-based category for a meal within a day. Typical slots: breakfast, lunch, dinner, snack_1, snack_2. |
| **Recipe Card** | A UI component displaying a recipe's title, image, key stats (calories, prep time, servings), and source badge. |
| **Source Badge** | A visual indicator on a Recipe Card showing the origin of the recipe: Spoonacular, TheMealDB, URL Extracted, or AI-Generated. |
| **Macros** | Macronutrients: protein, fat, and carbohydrates. Users set daily macro targets in their profile as percentage splits. |
| **Recipe Tier Strategy** | The multi-level approach to finding real recipes: Tier 1 = Spoonacular, Tier 2 = TheMealDB, Tier 3 = URL extraction, Tier 4 = Web scraping, Fallback = AI generation. Each successive tier is used when the previous one fails. |
| **BYO LLM** | Bring Your Own LLM. The app's model for AI — users configure their own LLM provider rather than using a hardcoded one. The app stores the endpoint, API key (encrypted), and model name per user. |
| **LLM Provider Service** | A service that abstracts the LLM backend. Manages encrypted config storage, provider resolution, connection testing, and fallback chains. Currently supports OpenAI-compatible endpoints. |
| **OpenAI-Compatible Endpoint** | Any API that implements the OpenAI Chat Completions format (`POST /v1/chat/completions` with `messages`, `model`, `tools` parameters). Enables compatibility with OpenAI, Ollama, vLLM, Groq, Together, and many others. |
| **Connection Test** | A POST /api/llm/test call that sends a minimal chat completion to the user's configured endpoint to validate settings before saving. Returns success, latency, and tool calling support. |
| **AES-256-GCM Encryption** | The encryption algorithm used to encrypt LLM API keys at rest in the database. Uses a 256-bit key from the app's ENCRYPTION_KEY environment variable. |