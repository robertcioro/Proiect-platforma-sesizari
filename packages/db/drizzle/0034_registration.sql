CREATE TABLE "registration_counters" (
	"institution_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "registration_counters_institution_id_year_pk" PRIMARY KEY("institution_id","year")
);
--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "registration_number" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "registration_date" date;--> statement-breakpoint
ALTER TABLE "registration_counters" ADD CONSTRAINT "registration_counters_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reports_registration_key" ON "reports" USING btree ("institution_id",date_part('year', "registration_date"),"registration_number");