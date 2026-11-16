CREATE TABLE "appointment_waitlist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"email" text NOT NULL,
	"first_free_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appointment_waitlist_email_length" CHECK (char_length("appointment_waitlist"."email") <= 254)
);
--> statement-breakpoint
ALTER TABLE "appointment_waitlist" ADD CONSTRAINT "appointment_waitlist_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_waitlist" ADD CONSTRAINT "appointment_waitlist_service_fk" FOREIGN KEY ("institution_id","service_id") REFERENCES "public"."appointment_services"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "appointment_waitlist_email_key" ON "appointment_waitlist" USING btree ("institution_id","service_id",lower("email"));--> statement-breakpoint
-- Lista de așteptare: RLS ca peste tot. Rândurile se șterg (anunțat, expirat, renunțare).
GRANT SELECT, INSERT, UPDATE, DELETE ON appointment_waitlist TO sesizo_app;
--> statement-breakpoint
ALTER TABLE appointment_waitlist ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE appointment_waitlist FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON appointment_waitlist
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
