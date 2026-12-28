-- Drop dead schema (R-9.6).
--
-- nutrition_cache and recipe_cache were replaced by Redis and are never read or
-- written by the API; users.clerk_id is a leftover from the abandoned Clerk
-- plan (password auth shipped in R-7.2). Dropping the cache tables discards
-- their rows — they are unused, but this is not reversible, so self-host
-- operators who want a copy should run a pg_dump before upgrading.

DROP TABLE IF EXISTS "nutrition_cache" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "recipe_cache" CASCADE;--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN IF EXISTS "clerk_id";
