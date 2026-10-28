-- Dispozitivele cunoscute: date de instituție (RLS), ca restul.
GRANT SELECT, INSERT, UPDATE, DELETE ON known_devices TO sesizo_app;
--> statement-breakpoint
ALTER TABLE known_devices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE known_devices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON known_devices
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
