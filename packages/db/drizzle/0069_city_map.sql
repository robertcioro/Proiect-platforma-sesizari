CREATE TYPE "public"."map_item_kind" AS ENUM('outage', 'announcement', 'works', 'investment', 'event', 'place');--> statement-breakpoint
CREATE TYPE "public"."map_item_status" AS ENUM('planned', 'active', 'done');--> statement-breakpoint
CREATE TABLE "map_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"kind" "map_item_kind" NOT NULL,
	"utility" text,
	"title" text NOT NULL,
	"description" text,
	"address" text,
	"location" geometry(point) NOT NULL,
	"radius_meters" integer,
	"status" "map_item_status" DEFAULT 'active' NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"is_public" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "map_items_institution_id_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "map_items_title_length" CHECK (char_length("map_items"."title") BETWEEN 3 AND 120),
	CONSTRAINT "map_items_text_lengths" CHECK (("map_items"."description" IS NULL OR char_length("map_items"."description") <= 2000) AND ("map_items"."address" IS NULL OR char_length("map_items"."address") <= 200)),
	CONSTRAINT "map_items_radius" CHECK ("map_items"."radius_meters" IS NULL OR "map_items"."radius_meters" BETWEEN 10 AND 5000),
	CONSTRAINT "map_items_period" CHECK ("map_items"."ends_at" IS NULL OR "map_items"."ends_at" > "map_items"."starts_at"),
	CONSTRAINT "map_items_utility" CHECK (("map_items"."kind" = 'outage') = ("map_items"."utility" IS NOT NULL) AND ("map_items"."utility" IS NULL OR "map_items"."utility" IN ('water','sewer','power','gas','heating','road','other')))
);
--> statement-breakpoint
ALTER TABLE "map_items" ADD CONSTRAINT "map_items_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_items" ADD CONSTRAINT "map_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "map_items_institution_status_idx" ON "map_items" USING btree ("institution_id","status");--> statement-breakpoint
CREATE INDEX "map_items_location_idx" ON "map_items" USING gist ("location");--> statement-breakpoint
-- Harta orașului: RLS ca peste tot. Punctele nu se șterg (se încheie sau se ascund).
GRANT SELECT, INSERT, UPDATE ON map_items TO sesizo_app;
--> statement-breakpoint
ALTER TABLE map_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE map_items FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON map_items
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
