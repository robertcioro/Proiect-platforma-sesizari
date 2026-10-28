-- Cererile de demonstrație: RLS ca peste tot. Rândurile țin doar de instituția „Platformă”
-- (vezi constrângerea demo_requests_platform_only), deci le vede doar contextul platformei.
GRANT SELECT, INSERT, UPDATE, DELETE ON demo_requests TO sesizo_app;
--> statement-breakpoint
ALTER TABLE demo_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE demo_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON demo_requests
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
