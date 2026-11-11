ALTER TYPE "public"."notification_status" ADD VALUE 'queued';--> statement-breakpoint
ALTER TYPE "public"."notification_status" ADD VALUE 'bounced';--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "category" text DEFAULT 'transactional' NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_key" ON "notifications" USING btree ("institution_id","dedupe_key") WHERE "notifications"."dedupe_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "notifications_institution_created_idx" ON "notifications" USING btree ("institution_id","created_at");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_category" CHECK ("notifications"."category" in ('transactional', 'informative'));