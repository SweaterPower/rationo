-- Collapse any pre-existing duplicate cells before enforcing uniqueness, so the
-- migration is safe on databases that already hold conflicting rows. Keeps the
-- most recently created item per (meal_plan_id, date, meal_slot).
DELETE FROM "meal_plan_items" a
USING "meal_plan_items" b
WHERE a."meal_plan_id" = b."meal_plan_id"
  AND a."date" = b."date"
  AND a."meal_slot" = b."meal_slot"
  AND a."created_at" < b."created_at";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_meal_plan_items_cell" ON "meal_plan_items" USING btree ("meal_plan_id","date","meal_slot");
