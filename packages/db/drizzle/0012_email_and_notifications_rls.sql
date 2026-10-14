-- Verificări de email și notificări: date de instituție (RLS).
GRANT SELECT, INSERT, UPDATE ON email_verifications TO sesizo_app;
--> statement-breakpoint
ALTER TABLE email_verifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE email_verifications FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON email_verifications
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON notifications TO sesizo_app;
--> statement-breakpoint
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON notifications
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

-- Pagina de urmărire: din ID-ul sesizării (din linkul semnat) aflăm instituția.
-- Linkul e verificat criptografic în aplicație ÎNAINTE de a apela funcția.
CREATE FUNCTION public_find_report(p_report_id uuid)
  RETURNS TABLE (report_id uuid, institution_id uuid, institution_slug text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT r.id, r.institution_id, i.slug
    FROM public.reports r
    JOIN public.institutions i ON i.id = r.institution_id
    WHERE r.id = p_report_id
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_find_report(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_find_report(uuid) TO sesizo_app;
