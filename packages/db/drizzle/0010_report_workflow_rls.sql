-- Răspunsuri-șablon: date de instituție (RLS). Editarea lor de către admin vine la Pasul 4.
GRANT SELECT, INSERT, UPDATE ON response_templates TO sesizo_app;
--> statement-breakpoint
ALTER TABLE response_templates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE response_templates FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON response_templates
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
