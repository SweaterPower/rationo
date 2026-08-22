CREATE INDEX "idx_meal_plan_items_meal_plan_id" ON "meal_plan_items" USING btree ("meal_plan_id");--> statement-breakpoint
CREATE INDEX "idx_meal_plan_items_recipe_id" ON "meal_plan_items" USING btree ("recipe_id");--> statement-breakpoint
CREATE INDEX "idx_meal_plans_user_id" ON "meal_plans" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_meal_plans_chat_session_id" ON "meal_plans" USING btree ("chat_session_id");