ALTER TABLE "reports" ADD COLUMN "reporter_phone" text;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "channel" text DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_created_by_same_institution_fk" FOREIGN KEY ("institution_id","created_by_user_id") REFERENCES "public"."users"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_channel" CHECK ("reports"."channel" IN ('online','phone','counter','paper','email'));--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_channel_staff" CHECK (("reports"."channel" = 'online' AND "reports"."created_by_user_id" IS NULL AND "reports"."reporter_phone" IS NULL) OR ("reports"."channel" <> 'online' AND "reports"."created_by_user_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_phone_format" CHECK ("reports"."reporter_phone" IS NULL OR "reports"."reporter_phone" ~ '^[+]?[0-9]{6,15}$');--> statement-breakpoint
-- Sesizările introduse de funcționar nu se leagă singure de un cont: emailul a fost scris de
-- altcineva (o literă greșită ar duce sesizarea în contul unui străin). Doar cele din portal.
CREATE OR REPLACE FUNCTION citizen_link_reports(p_account uuid)
  RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
  DECLARE
    v_email text;
    v_reports integer;
    v_supports integer;
  BEGIN
    SELECT lower(a.email) INTO v_email FROM public.citizen_accounts a
      WHERE a.id = p_account AND a.email_verified_at IS NOT NULL;
    IF v_email IS NULL THEN
      RETURN 0;
    END IF;
    UPDATE public.reports r SET citizen_account_id = p_account
      WHERE lower(r.reporter_email) = v_email
        AND r.channel = 'online'
        AND r.email_confirmed_at IS NOT NULL
        AND r.personal_data_removed_at IS NULL
        AND r.citizen_account_id IS NULL;
    GET DIAGNOSTICS v_reports = ROW_COUNT;
    UPDATE public.report_supporters s SET citizen_account_id = p_account
      WHERE lower(s.email) = v_email AND s.citizen_account_id IS NULL;
    GET DIAGNOSTICS v_supports = ROW_COUNT;
    RETURN v_reports + v_supports;
  END
  $$;
