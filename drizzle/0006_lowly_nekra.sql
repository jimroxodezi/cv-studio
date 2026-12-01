ALTER TABLE "jobs" ADD COLUMN "page_target" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "is_base" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "variants_user_base_unique" ON "variants" USING btree ("user_id") WHERE "variants"."is_base";