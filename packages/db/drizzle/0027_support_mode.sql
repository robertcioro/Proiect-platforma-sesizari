ALTER TABLE "sessions" ADD COLUMN "support_by" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "support_reason" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_support" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_support_by_users_id_fk" FOREIGN KEY ("support_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_support_is_passwordless_admin" CHECK (NOT "users"."is_support" OR ("users"."role" = 'admin' AND "users"."password_hash" IS NULL));