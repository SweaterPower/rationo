# Product Requirements Document (PRD) — Rationo

## 1. Product Vision

Rationo is an AI-assisted meal planning application that empowers users to discover new recipes through AI conversation while ensuring those recipes are nutritionally accurate through real-world API validation. The app bridges the gap between AI's creative meal suggestions and factual nutritional data, putting the user in control of their final meal plan.

**Rationo is open-source, self-hosted software. Users bring their own LLM.** There is no hosted SaaS or managed service. Every user configures their own AI provider (OpenAI-compatible endpoint), and all data stays on their own infrastructure.

## 2. Target Users

**Primary:** Health-conscious individuals who want meal planning assistance but distrust AI's made-up nutritional data. People who want to try new recipes but need factual nutritional information to make informed decisions about their diet. Privacy-conscious users who want to self-host.

**Secondary:** Fitness enthusiasts tracking macros, people with dietary restrictions requiring precise nutritional data, anyone wanting meal variety without sacrificing nutritional awareness, and open-source enthusiasts who want to modify/extend the app.

## 3. User Stories

| ID | User Story | Priority | Effort |
|-------|---------------------------------------------------------------------------------------------|----------|--------|
| US-01 | Start an AI chat session to discuss meal plan needs for a specific time period | P0 | M |
| US-02 | AI remembers profile settings during conversation | P0 | M |
| US-03 | AI suggests meals fitting user preferences for requested time period | P0 | L |
| US-04 | AI finds real recipes from the web via tool calls (databases -> scrape -> fallback) | P0 | XL |
| US-05 | Select specific AI-suggested meals to include in plan | P0 | M |
| US-06 | Each selected recipe is auto-validated against a real nutrition API | P0 | L |
| US-07 | See validated nutritional data per recipe in chat | P0 | M |
| US-08 | Accept or reject recipes based on real data before finalizing | P0 | M |
| US-09 | Chat ends and persistent meal plan is created on confirmation | P0 | M |
| US-10 | Set dietary restrictions in profile | P1 | S |
| US-11 | List allergies and disliked ingredients | P1 | S |
| US-12 | Set daily calorie and macro targets | P1 | S |
| US-13 | Specify preferred cuisines | P1 | S |
| US-14 | View all finalized meal plans | P1 | M |
| US-15 | View meal plan details (meals per day, recipes, nutrition totals) | P1 | M |
| US-16 | Generate shopping list from meal plan | P2 | M |
| US-17 | Edit meal plan after finalization | P2 | L |
| US-18 | Configure custom LLM provider (API key, base URL, model name) | P0 | M |
| US-19 | Test LLM connection before saving settings | P0 | S |
| US-20 | Self-host via Docker Compose with minimal config | P0 | S |
| US-21 | Clear LLM usage / reset bot | P0 | S |

## 4. Functional Requirements

### 4.1 AI Chat Session
- FR-01: System shall create a new AI chat session when the user initiates meal planning
- FR-02: Session is seeded with user profile data (dietary restrictions, allergies, cuisine preferences, calorie targets)
- FR-03: Session tracks conversation history for context
- FR-04: System allows the user to specify a time period for the meal plan
- FR-05: AI suggests meals distributed across the specified time period
- FR-06: AI prefers real recipes from identified sources over LLM-generated ones
- FR-07: User can clarify, refine, and iterate with AI on meal suggestions

### 4.2 Recipe Grounding
- FR-08: When the AI suggests a meal, it MUST attempt to find a real recipe (tiered):
  - Tier 1: Search Spoonacular recipe database
  - Tier 2: Search TheMealDB
  - Tier 3: Extract recipe from known URL
  - Tier 4: Web search + scrape structured recipe data
  - Fallback: LLM generates recipe only if Tiers 1-4 fail
- FR-09: Each suggested meal has a `sourceType` field: `database`, `scraped`, `url_extracted`, or `llm_generated`
- FR-10: Each suggested meal includes: title, ingredients, instructions, servings, estimated prep/cook time
- FR-11: If sourced from a database, include source URL and ID

### 4.3 Recipe Selection & Validation Pipeline
- FR-12: User selects which recipes to include
- FR-13: Selected recipes enter the validation pipeline
- FR-14: Validation sends ingredients to the nutrition API (USDA FDC primary, Edamam fallback)
- FR-15: Validation results include: calories, macros, fiber, micronutrients, serving-size normalization
- FR-16: Results shown in chat as AI claims vs validated data side by side
- FR-17: User approves or rejects each recipe after validation
- FR-18: User can go back to the conversation to refine rejected recipes

### 4.4 Plan Finalization
- FR-19: User confirms finalization
- FR-20: System creates MealPlan entity with date range, per-day meals, recipes, aggregate nutrition
- FR-21: Chat session archived (read-only) after finalization
- FR-22: User redirected to meal plan detail view

### 4.5 User Profile
- FR-23: User can set dietary restrictions (multi-select), allergies (free text), disliked ingredients, cuisines, calorie target, macro split, meals per day

### 4.6 LLM Provider Configuration
- FR-24: User can configure their LLM provider via settings UI: API base URL, API key, model name
- FR-25: System supports any OpenAI-compatible API endpoint (Chat Completions format)
- FR-26: System shall provide a "Test Connection" button that sends a minimal request to validate settings
- FR-27: System stores LLM config per user, encrypted at rest
- FR-28: On chat session start, system uses user's configured LLM (not a hardcoded provider)
- FR-29: If user has no LLM configured, app shows setup prompt instead of blank chat
- FR-30: User can update LLM config at any time; active sessions use config from session creation time

### 4.7 Self-Hosting & Deployment
- FR-31: App ships with Docker Compose (PostgreSQL + Redis + app)
- FR-32: No telemetry, no external calls beyond explicitly configured APIs (LLM, recipe DBs, nutrition APIs)
- FR-33: All configuration done via `.env` file for defaults, UI overrides for per-user settings
- FR-34: API keys for Spoonacular, USDA, Edamam are optional — app gracefully degrades without them

## 5. Non-Functional Requirements

- NFR-01: Chat messages appear within 5 seconds (AI generation time excluded)
- NFR-02: Nutritional validation completes within 10 seconds per recipe
- NFR-03: System handles at least 100 concurrent chat sessions
- NFR-04: All API keys stored server-side, encrypted at rest
- NFR-05: Recipe and nutrition data cached to reduce API calls
- NFR-06: Graceful degradation when external APIs are unavailable
- NFR-07: Rate limits respected with queue management
- NFR-08: LLM provider API key encrypted in database (AES-256-GCM)
- NFR-09: Zero telemetry or analytics calls shipped with the app
- NFR-10: Single-command startup via Docker Compose (docker compose up)

## 6. Success Metrics

- SM-01: Percentage of AI-suggested meals grounded in real recipes (target: >80% from Tiers 1-3)
- SM-02: Average time from chat start to plan finalization (target: <15 min)
- SM-03: Recipe acceptance rate after validation (target: >70%)
- SM-04: User retention after first meal plan (target: >40% return within 30 days)