-- Instituțiile existente sunt deja lansate: data lansării = data creării.
UPDATE institutions SET launched_at = created_at;
--> statement-breakpoint
-- O instituție nouă pornește „în pregătire”: ascunsă (is_listed = false), nelansată. Devine
-- publică abia la platform_launch_institution, după ce proprietarul platformei a configurat-o.
CREATE OR REPLACE FUNCTION platform_create_institution(p_slug text, p_name text, p_settings jsonb)
  RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
  DECLARE v_id uuid;
  BEGIN
    PERFORM platform_require_context();
    IF p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(p_slug) > 60 OR p_slug = 'platforma' THEN
      RAISE EXCEPTION 'Adresă invalidă' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.institutions (slug, name, is_listed, launched_at, settings)
    VALUES (p_slug, p_name, false, NULL, coalesce(p_settings, '{}'::jsonb))
    RETURNING institutions.id INTO v_id;
    RETURN v_id;
  END
  $$;
--> statement-breakpoint
CREATE FUNCTION platform_launch_institution(p_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
  BEGIN
    PERFORM platform_require_context();
    IF p_id = '00000000-0000-4000-8000-000000000001'::uuid THEN
      RAISE EXCEPTION 'Platforma nu se lansează' USING ERRCODE = '22023';
    END IF;
    UPDATE public.institutions
      SET is_listed = true, launched_at = coalesce(launched_at, now()), updated_at = now()
      WHERE id = p_id;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform_launch_institution(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_launch_institution(uuid) TO sesizo_app;
