CREATE TYPE "public"."appointment_status" AS ENUM('pending_confirm', 'awaiting_approval', 'confirmed', 'cancelled_by_citizen', 'cancelled_by_staff', 'completed', 'no_show', 'expired');--> statement-breakpoint
CREATE TABLE "appointment_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"desk_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appointment_blocks_range" CHECK ("appointment_blocks"."starts_at" < "appointment_blocks"."ends_at")
);
--> statement-breakpoint
CREATE TABLE "appointment_counters" (
	"institution_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "appointment_counters_institution_id_year_pk" PRIMARY KEY("institution_id","year")
);
--> statement-breakpoint
CREATE TABLE "appointment_desks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"name" text NOT NULL,
	"location" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appointment_desks_institution_id_id_key" UNIQUE("institution_id","id")
);
--> statement-breakpoint
CREATE TABLE "appointment_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"desk_id" uuid,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"start_minute" integer,
	"end_minute" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appointment_exceptions_kind" CHECK ("appointment_exceptions"."kind" in ('closed', 'hours')),
	CONSTRAINT "appointment_exceptions_hours" CHECK (("appointment_exceptions"."kind" = 'closed' AND "appointment_exceptions"."start_minute" IS NULL AND "appointment_exceptions"."end_minute" IS NULL) OR ("appointment_exceptions"."kind" = 'hours' AND "appointment_exceptions"."start_minute" >= 0 AND "appointment_exceptions"."end_minute" <= 1440 AND "appointment_exceptions"."start_minute" < "appointment_exceptions"."end_minute"))
);
--> statement-breakpoint
CREATE TABLE "appointment_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"desk_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"start_minute" integer NOT NULL,
	"end_minute" integer NOT NULL,
	CONSTRAINT "appointment_hours_weekday" CHECK ("appointment_hours"."weekday" BETWEEN 1 AND 7),
	CONSTRAINT "appointment_hours_range" CHECK ("appointment_hours"."start_minute" >= 0 AND "appointment_hours"."end_minute" <= 1440 AND "appointment_hours"."start_minute" < "appointment_hours"."end_minute")
);
--> statement-breakpoint
CREATE TABLE "appointment_service_desks" (
	"institution_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"desk_id" uuid NOT NULL,
	CONSTRAINT "appointment_service_desks_service_id_desk_id_pk" PRIMARY KEY("service_id","desk_id")
);
--> statement-breakpoint
CREATE TABLE "appointment_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"duration_minutes" integer NOT NULL,
	"bring" text[] DEFAULT '{}'::text[] NOT NULL,
	"requires_approval" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appointment_services_institution_id_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "appointment_services_duration" CHECK ("appointment_services"."duration_minutes" BETWEEN 5 AND 240 AND "appointment_services"."duration_minutes" % 5 = 0),
	CONSTRAINT "appointment_services_name_length" CHECK (char_length("appointment_services"."name") BETWEEN 2 AND 120)
);
--> statement-breakpoint
CREATE TABLE "appointments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"code" text NOT NULL,
	"service_id" uuid NOT NULL,
	"desk_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" "appointment_status" DEFAULT 'pending_confirm' NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"name" text,
	"email" text,
	"phone" text,
	"note" text,
	"confirmed_at" timestamp with time zone,
	"staff_message" text,
	"reminder24_sent_at" timestamp with time zone,
	"reminder2_sent_at" timestamp with time zone,
	"personal_data_removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appointments_institution_code_key" UNIQUE("institution_id","code"),
	CONSTRAINT "appointments_institution_id_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "appointments_range" CHECK ("appointments"."starts_at" < "appointments"."ends_at"),
	CONSTRAINT "appointments_lengths" CHECK (("appointments"."name" IS NULL OR char_length("appointments"."name") <= 120) AND ("appointments"."email" IS NULL OR char_length("appointments"."email") <= 254) AND ("appointments"."phone" IS NULL OR char_length("appointments"."phone") <= 30) AND ("appointments"."note" IS NULL OR char_length("appointments"."note") <= 500))
);
--> statement-breakpoint
ALTER TABLE "appointment_blocks" ADD CONSTRAINT "appointment_blocks_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_blocks" ADD CONSTRAINT "appointment_blocks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_blocks" ADD CONSTRAINT "appointment_blocks_desk_fk" FOREIGN KEY ("institution_id","desk_id") REFERENCES "public"."appointment_desks"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_counters" ADD CONSTRAINT "appointment_counters_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_desks" ADD CONSTRAINT "appointment_desks_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_exceptions" ADD CONSTRAINT "appointment_exceptions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_exceptions" ADD CONSTRAINT "appointment_exceptions_desk_fk" FOREIGN KEY ("institution_id","desk_id") REFERENCES "public"."appointment_desks"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_hours" ADD CONSTRAINT "appointment_hours_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_hours" ADD CONSTRAINT "appointment_hours_desk_fk" FOREIGN KEY ("institution_id","desk_id") REFERENCES "public"."appointment_desks"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_service_desks" ADD CONSTRAINT "appointment_service_desks_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_service_desks" ADD CONSTRAINT "appointment_service_desks_service_fk" FOREIGN KEY ("institution_id","service_id") REFERENCES "public"."appointment_services"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_service_desks" ADD CONSTRAINT "appointment_service_desks_desk_fk" FOREIGN KEY ("institution_id","desk_id") REFERENCES "public"."appointment_desks"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_services" ADD CONSTRAINT "appointment_services_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_services" ADD CONSTRAINT "appointment_services_department_same_institution_fk" FOREIGN KEY ("institution_id","department_id") REFERENCES "public"."departments"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_service_fk" FOREIGN KEY ("institution_id","service_id") REFERENCES "public"."appointment_services"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_desk_fk" FOREIGN KEY ("institution_id","desk_id") REFERENCES "public"."appointment_desks"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "appointment_blocks_desk_idx" ON "appointment_blocks" USING btree ("desk_id","starts_at");--> statement-breakpoint
CREATE INDEX "appointment_desks_institution_idx" ON "appointment_desks" USING btree ("institution_id");--> statement-breakpoint
CREATE INDEX "appointment_exceptions_day_idx" ON "appointment_exceptions" USING btree ("institution_id","day");--> statement-breakpoint
CREATE INDEX "appointment_hours_desk_idx" ON "appointment_hours" USING btree ("desk_id","weekday");--> statement-breakpoint
CREATE INDEX "appointment_services_institution_idx" ON "appointment_services" USING btree ("institution_id");--> statement-breakpoint
CREATE INDEX "appointments_institution_starts_idx" ON "appointments" USING btree ("institution_id","starts_at");--> statement-breakpoint
CREATE INDEX "appointments_email_idx" ON "appointments" USING btree ("institution_id",lower("email")) WHERE "appointments"."email" IS NOT NULL;