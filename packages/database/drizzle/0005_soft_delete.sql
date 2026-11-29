ALTER TABLE "user_llm_configs" DROP CONSTRAINT "user_llm_configs_user_id_unique";--> statement-breakpoint
DROP INDEX "uq_meal_plan_items_cell";--> statement-breakpoint
ALTER TABLE "meal_plan_items" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meal_plans" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shopping_list_items" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_llm_configs" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_llm_configs_user_id" ON "user_llm_configs" USING btree ("user_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_meal_plan_items_cell" ON "meal_plan_items" USING btree ("meal_plan_id","date","meal_slot") WHERE deleted_at IS NULL;