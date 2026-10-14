CREATE TABLE "report_counters" (
	"institution_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "report_counters_institution_id_year_pk" PRIMARY KEY("institution_id","year")
);
--> statement-breakpoint
ALTER TABLE "reports" DROP CONSTRAINT "reports_code_unique";--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "address_text" text;--> statement-breakpoint
ALTER TABLE "report_counters" ADD CONSTRAINT "report_counters_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_institution_code_key" UNIQUE("institution_id","code");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_address_text_length" CHECK ("reports"."address_text" IS NULL OR char_length("reports"."address_text") <= 200);