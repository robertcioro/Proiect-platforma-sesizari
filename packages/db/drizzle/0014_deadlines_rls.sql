-- Termene: alertele și rezumatele sunt date de instituție (RLS).
GRANT SELECT, INSERT ON deadline_alerts TO sesizo_app;
--> statement-breakpoint
ALTER TABLE deadline_alerts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE deadline_alerts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON deadline_alerts
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON daily_digests TO sesizo_app;
--> statement-breakpoint
ALTER TABLE daily_digests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE daily_digests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON daily_digests
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint
-- Retrimiterea emailurilor: aplicația actualizează starea notificării.
GRANT UPDATE (status, error, subject, body_text, body_html, attempts, next_attempt_at, sent_at)
  ON notifications TO sesizo_app;
--> statement-breakpoint

-- Sarcinile automate trec prin fiecare instituție (fiecare apoi cu propriul context RLS).
-- Întoarce doar ID-urile, fără alte date.
CREATE FUNCTION system_institution_ids()
  RETURNS TABLE (institution_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$ SELECT i.id FROM public.institutions i $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION system_institution_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION system_institution_ids() TO sesizo_app;
