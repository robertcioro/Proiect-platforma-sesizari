-- Istoricul scorului de sănătate: date de instituție (RLS), ca restul.
GRANT SELECT, INSERT, UPDATE ON institution_health_daily TO sesizo_app;
--> statement-breakpoint
ALTER TABLE institution_health_daily ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE institution_health_daily FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON institution_health_daily
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
