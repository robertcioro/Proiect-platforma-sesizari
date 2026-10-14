-- Sesizări: izolare între instituții (RLS) și drepturi minime pentru aplicație.
-- Aplicația NU poate șterge sesizări, poze sau istoric (ștergerea după retenție va fi un job separat).

GRANT SELECT, INSERT, UPDATE ON reports TO sesizo_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON attachments TO sesizo_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON report_status_history TO sesizo_app;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE report_status_history_id_seq TO sesizo_app;
--> statement-breakpoint

ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON reports
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE attachments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON attachments
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

ALTER TABLE report_status_history ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE report_status_history FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON report_status_history
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

-- Portalul public: lista primăriilor de pe platformă (doar nume și slug).
CREATE FUNCTION public_list_institutions()
  RETURNS TABLE (slug text, name text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT i.slug, i.name FROM public.institutions i WHERE i.is_listed
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_list_institutions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_list_institutions() TO sesizo_app;
--> statement-breakpoint

-- Portalul public: primăria după slug (din adresă). Doar ce e public: nume și branding.
CREATE FUNCTION public_find_institution(p_slug text)
  RETURNS TABLE (institution_id uuid, slug text, name text, branding jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT i.id, i.slug, i.name, i.branding
    FROM public.institutions i
    WHERE i.slug = p_slug AND i.is_listed
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_find_institution(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_find_institution(text) TO sesizo_app;
