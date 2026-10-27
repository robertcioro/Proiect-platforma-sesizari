-- Cheile de securitate: date de instituție (RLS), ca restul.
GRANT SELECT, INSERT, UPDATE, DELETE ON user_passkeys TO sesizo_app;
--> statement-breakpoint
ALTER TABLE user_passkeys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE user_passkeys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON user_passkeys
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
