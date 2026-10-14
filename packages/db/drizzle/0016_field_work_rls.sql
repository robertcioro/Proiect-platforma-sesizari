-- Notițele: date de instituție (RLS); doar adăugare.
GRANT SELECT, INSERT ON report_notes TO sesizo_app;
--> statement-breakpoint
ALTER TABLE report_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE report_notes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON report_notes
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
