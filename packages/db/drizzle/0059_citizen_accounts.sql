CREATE TABLE "citizen_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"email_verified_at" timestamp with time zone,
	"failed_login_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deletion_warned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "citizen_accounts_platform_only" CHECK ("citizen_accounts"."institution_id" = '00000000-0000-4000-8000-000000000001'::uuid),
	CONSTRAINT "citizen_accounts_name_length" CHECK (char_length("citizen_accounts"."name") BETWEEN 2 AND 60)
);
--> statement-breakpoint
CREATE TABLE "citizen_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"token_hash" text NOT NULL,
	"account_id" uuid NOT NULL,
	"ip_address" "inet",
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "citizen_sessions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "citizen_sessions_platform_only" CHECK ("citizen_sessions"."institution_id" = '00000000-0000-4000-8000-000000000001'::uuid)
);
--> statement-breakpoint
CREATE TABLE "citizen_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"account_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "citizen_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "citizen_tokens_platform_only" CHECK ("citizen_tokens"."institution_id" = '00000000-0000-4000-8000-000000000001'::uuid),
	CONSTRAINT "citizen_tokens_purpose" CHECK ("citizen_tokens"."purpose" in ('verify', 'reset', 'login'))
);
--> statement-breakpoint
ALTER TABLE "report_supporters" ADD COLUMN "citizen_account_id" uuid;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "citizen_account_id" uuid;--> statement-breakpoint
ALTER TABLE "citizen_accounts" ADD CONSTRAINT "citizen_accounts_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_sessions" ADD CONSTRAINT "citizen_sessions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_sessions" ADD CONSTRAINT "citizen_sessions_account_id_citizen_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."citizen_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_tokens" ADD CONSTRAINT "citizen_tokens_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_tokens" ADD CONSTRAINT "citizen_tokens_account_id_citizen_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."citizen_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "citizen_accounts_email_lower_key" ON "citizen_accounts" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "citizen_sessions_account_idx" ON "citizen_sessions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "citizen_tokens_account_idx" ON "citizen_tokens" USING btree ("account_id","purpose","created_at");--> statement-breakpoint
ALTER TABLE "report_supporters" ADD CONSTRAINT "report_supporters_citizen_account_id_citizen_accounts_id_fk" FOREIGN KEY ("citizen_account_id") REFERENCES "public"."citizen_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_citizen_account_id_citizen_accounts_id_fk" FOREIGN KEY ("citizen_account_id") REFERENCES "public"."citizen_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reports_citizen_account_idx" ON "reports" USING btree ("citizen_account_id") WHERE "reports"."citizen_account_id" IS NOT NULL;