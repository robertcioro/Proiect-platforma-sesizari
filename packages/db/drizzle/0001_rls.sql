-- Izolare între instituții (tenanți) prin Row-Level Security.
-- Aplicația se conectează ca sesizo_app și setează, la începutul fiecărei tranzacții:
--   SELECT set_config('app.institution_id', '<uuid>', true);
-- Fără acest context, sesizo_app nu vede niciun rând (eșuează închis).

CREATE EXTENSION IF NOT EXISTS postgis;
--> statement-breakpoint

-- În local, rolul e creat cu parolă de scriptul docker; în alte medii îl creează administratorul.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sesizo_app') THEN
    CREATE ROLE sesizo_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint

CREATE FUNCTION app_current_institution_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.institution_id', true), '')::uuid $$;
--> statement-breakpoint

-- Drepturi minime pentru aplicație.
GRANT USAGE ON SCHEMA public TO sesizo_app;
--> statement-breakpoint
GRANT SELECT ON institutions TO sesizo_app;
--> statement-breakpoint
GRANT UPDATE (name, settings, branding, updated_at) ON institutions TO sesizo_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON departments, categories, users TO sesizo_app;
--> statement-breakpoint
-- Jurnalul de audit: doar citire și adăugare, niciodată modificare sau ștergere.
GRANT SELECT, INSERT ON audit_log TO sesizo_app;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE audit_log_id_seq TO sesizo_app;
--> statement-breakpoint

-- RLS activat și FORȚAT (se aplică și proprietarului tabelei, dacă nu e superuser).
ALTER TABLE institutions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE institutions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON institutions
  USING (id = app_current_institution_id())
  WITH CHECK (id = app_current_institution_id());
--> statement-breakpoint

ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE departments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON departments
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE categories FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON categories
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE users FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON users
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON audit_log
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
