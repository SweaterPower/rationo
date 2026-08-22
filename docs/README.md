# Rationo — AI-Powered Meal Planning App

**Open-source · Self-hosted · Bring-your-own LLM**

## Overview

Rationo is an AI-assisted meal planning application that combines LLM-driven recipe creativity with real-world nutritional validation. Users engage in a conversational interface with an AI to design meal plans for any time period. The AI suggests recipes grounded in real data (via web search, recipe databases, and scraped content), validates nutritional claims through public APIs, and then finalizes the plan into a persistent meal-plan object.

### Core Philosophy

- **Open source, self-hosted**: You own your data and your AI. No third-party lock-in.
- **Bring your own LLM**: Users configure their own OpenAI-compatible LLM endpoint — API key, base URL, model name. The app uses whatever model you bring.
- **AI creativity + factual grounding**: Let the LLM be creative about meal combinations, cuisines, and variety — but don't let it hallucinate recipes or nutritional data.
- **Validation before commitment**: Every recipe suggested by the AI is validated against real nutritional data before being accepted into a plan.
- **User in control**: The user sees both the AI's creative suggestions and the factual nutritional data, then makes the final decision.

## Key Features

- **AI Chat Interface**: Conversational UI where the user describes preferences, dietary needs, time period, and goals
- **AI Memory**: Session-aware AI that references user profile settings (dietary restrictions, allergies, macros goals, cuisine preferences)
- **Bring-Your-Own-LLM**: User configures any OpenAI-compatible API endpoint + model. LiteLLM under the hood for future provider expansion.
- **Recipe Source Grounding**: AI prioritizes real recipes via web search + scraping; only falls back to LLM-generated recipes when no real source is found
- **Recipe Selection**: User picks which AI-suggested meals/recipes to include in their plan
- **Nutritional Validation**: Each selected recipe is validated against a public nutrition API (USDA FoodData Central primary, Edamam fallback)
- **Validation Results in Chat**: Real nutritional data appears back in the chat UI so the user can compare AI claims vs reality
- **Plan Finalization**: On user confirmation, the AI session concludes, and a persisted Meal Plan entity is created
- **User Profile Settings**: Persistent user preferences — allergies, macros targets, cuisine preferences, calorie limits
- **Self-Hosted**: Docker Compose deployment. PostgreSQL, Redis, all services run locally.

## Project Status

**Phase:** Core implementation complete. The full architecture (chat, recipe grounding,
validation, meal-plan finalization, self-hosting) is implemented; focus is on upstream
reliability, edge-case hardening, and end-to-end validation.

This document describes the original design intent. During implementation some decisions
evoked from it — notably the LLM provider supports **OpenAI-compatible endpoints only**
(no Anthropic/Google), which is a deliberate choice for personal self-hosting. Where the
code intentionally diverges from this document, the code is authoritative.