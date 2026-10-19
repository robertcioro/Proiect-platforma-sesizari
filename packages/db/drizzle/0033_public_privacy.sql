-- Portalul public afișează și informațiile despre datele personale ale primăriei
-- (persoana de contact / DPO și perioada de păstrare), din settings.privacy.
DROP FUNCTION public_find_institution(text);
--> statement-breakpoint
CREATE FUNCTION public_find_institution(p_slug text)
  RETURNS TABLE (institution_id uuid, slug text, name text, branding jsonb, map jsonb, privacy jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT i.id, i.slug, i.name, i.branding, i.settings -> 'map', i.settings -> 'privacy'
    FROM public.institutions i
    WHERE i.slug = p_slug AND i.is_listed AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_find_institution(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_find_institution(text) TO sesizo_app;
