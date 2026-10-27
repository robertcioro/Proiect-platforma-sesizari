CREATE TABLE "institution_health_daily" (
	"institution_id" uuid NOT NULL,
	"day" date NOT NULL,
	"score" integer NOT NULL,
	CONSTRAINT "institution_health_daily_institution_id_day_pk" PRIMARY KEY("institution_id","day")
);
--> statement-breakpoint
ALTER TABLE "institution_health_daily" ADD CONSTRAINT "institution_health_daily_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;