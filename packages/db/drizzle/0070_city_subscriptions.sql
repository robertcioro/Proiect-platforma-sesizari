CREATE TABLE "city_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"email" text NOT NULL,
	"location" geometry(point) NOT NULL,
	"radius_meters" integer NOT NULL,
	"kinds" text[] NOT NULL,
	"confirmed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "city_subscriptions_email_length" CHECK (char_length("city_subscriptions"."email") <= 254),
	CONSTRAINT "city_subscriptions_radius" CHECK ("city_subscriptions"."radius_meters" BETWEEN 100 AND 10000),
	CONSTRAINT "city_subscriptions_kinds" CHECK (cardinality("city_subscriptions"."kinds") BETWEEN 1 AND 6 AND "city_subscriptions"."kinds" <@ ARRAY['outage','announcement','works','investment','event','place']::text[])
);
--> statement-breakpoint
ALTER TABLE "city_subscriptions" ADD CONSTRAINT "city_subscriptions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "city_subscriptions_institution_idx" ON "city_subscriptions" USING btree ("institution_id");--> statement-breakpoint
CREATE INDEX "city_subscriptions_email_idx" ON "city_subscriptions" USING btree ("institution_id",lower("email"));--> statement-breakpoint
-- „Anunță-mă” pe harta orașului: RLS ca peste tot. Se șterg la renunțare, expirare sau la cerere.
GRANT SELECT, INSERT, UPDATE, DELETE ON city_subscriptions TO sesizo_app;
--> statement-breakpoint
ALTER TABLE city_subscriptions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE city_subscriptions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON city_subscriptions
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
