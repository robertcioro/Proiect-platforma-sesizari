-- Prima pagină a portalului: pe lângă nume, culoarea și stema fiecărei primării, centrul hărții
-- (pentru „Găsește primăria de lângă mine”, calculat în browser) și câte probleme a rezolvat
-- luna aceasta (ora României). Doar informații deja publice pe pagina primăriei.
DROP FUNCTION public_list_institutions();
--> statement-breakpoint
CREATE FUNCTION public_list_institutions()
  RETURNS TABLE (
    slug text,
    name text,
    action_color text,
    logo_version integer,
    map_lat double precision,
    map_lng double precision,
    resolved_month integer
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT i.slug, i.name,
           CASE WHEN i.branding ->> 'actionColor' ~ '^#[0-9a-fA-F]{6}$'
                THEN i.branding ->> 'actionColor' END,
           CASE WHEN jsonb_typeof(i.branding -> 'logo' -> 'version') = 'number'
                THEN (i.branding -> 'logo' ->> 'version')::integer END,
           CASE WHEN jsonb_typeof(i.settings -> 'map' -> 'lat') = 'number'
                THEN (i.settings -> 'map' ->> 'lat')::double precision END,
           CASE WHEN jsonb_typeof(i.settings -> 'map' -> 'lng') = 'number'
                THEN (i.settings -> 'map' ->> 'lng')::double precision END,
           (SELECT count(DISTINCT h.report_id)::integer
              FROM public.report_status_history h
              JOIN public.reports r ON r.id = h.report_id
             WHERE h.institution_id = i.id AND h.to_status = 'resolved' AND r.is_public
               AND h.created_at >= (date_trunc('month', now() AT TIME ZONE 'Europe/Bucharest')
                                    AT TIME ZONE 'Europe/Bucharest'))
    FROM public.institutions i
    WHERE i.is_listed AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_list_institutions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_list_institutions() TO sesizo_app;
