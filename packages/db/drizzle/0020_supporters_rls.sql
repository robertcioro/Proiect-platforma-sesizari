-- Susținătorii sesizărilor: date de instituție (RLS). Fără ștergere din aplicație.
GRANT SELECT, INSERT, UPDATE ON report_supporters TO sesizo_app;
--> statement-breakpoint
ALTER TABLE report_supporters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE report_supporters FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON report_supporters
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
