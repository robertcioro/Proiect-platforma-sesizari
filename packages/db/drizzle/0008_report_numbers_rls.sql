-- Numerotarea sesizărilor: contorul e date de instituție, deci RLS ca restul.
GRANT SELECT, INSERT, UPDATE ON report_counters TO sesizo_app;
--> statement-breakpoint
ALTER TABLE report_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE report_counters FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON report_counters
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

-- Pagina publică a primăriei are nevoie și de centrul hărții (settings.map = {lat, lng, zoom}).
-- Se expune DOAR această parte din setări, nu setările întregi.
DROP FUNCTION public_find_institution(text);
--> statement-breakpoint
CREATE FUNCTION public_find_institution(p_slug text)
  RETURNS TABLE (institution_id uuid, slug text, name text, branding jsonb, map jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT i.id, i.slug, i.name, i.branding, i.settings -> 'map'
    FROM public.institutions i
    WHERE i.slug = p_slug AND i.is_listed
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_find_institution(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_find_institution(text) TO sesizo_app;
