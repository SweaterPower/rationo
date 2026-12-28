-- Guard recipes against accidental hard-delete (owner concern 2026-12-28).
--
-- meal_plan_items.recipe_id was ON DELETE CASCADE: any hard delete of a recipe
-- (manual SQL, future feature) would silently remove every planned meal that
-- used it. Recipes are soft-deleted only and never purged, so switch the FK to
-- RESTRICT so a hard delete fails loudly instead of cascading.

ALTER TABLE "meal_plan_items" DROP CONSTRAINT IF EXISTS "meal_plan_items_recipe_id_recipes_id_fk";--> statement-breakpoint
ALTER TABLE "meal_plan_items" ADD CONSTRAINT "meal_plan_items_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE restrict ON UPDATE no action;
