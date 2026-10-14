CREATE TABLE "response_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_status_history" ADD COLUMN "public_note" text;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "department_id" uuid;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "redirected_to" text;--> statement-breakpoint
ALTER TABLE "response_templates" ADD CONSTRAINT "response_templates_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "response_templates_institution_idx" ON "response_templates" USING btree ("institution_id");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_department_same_institution_fk" FOREIGN KEY ("institution_id","department_id") REFERENCES "public"."departments"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_assignee_same_institution_fk" FOREIGN KEY ("institution_id","assignee_id") REFERENCES "public"."users"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reports_assignee_idx" ON "reports" USING btree ("assignee_id");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_title_length" CHECK ("reports"."title" IS NULL OR char_length("reports"."title") <= 120);