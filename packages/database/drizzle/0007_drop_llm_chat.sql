-- Remove the built-in chat/LLM feature.
--
-- The app is now a manual meal planner plus an agent layer (MCP, later).
-- Nothing in the schema should reference an LLM provider or a chat session.
--
-- Ordering matters: meal_plans.chat_session_id points at chat_sessions, so the
-- foreign key goes before either table does.

ALTER TABLE "meal_plans" DROP CONSTRAINT IF EXISTS "meal_plans_chat_session_id_chat_sessions_id_fk";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_meal_plans_chat_session_id";--> statement-breakpoint
DROP TABLE IF EXISTS "chat_messages" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "chat_sessions" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "user_llm_configs" CASCADE;--> statement-breakpoint
ALTER TABLE "meal_plans" DROP COLUMN IF EXISTS "chat_session_id";--> statement-breakpoint
ALTER TABLE "recipes" DROP COLUMN IF EXISTS "is_llm_generated";
