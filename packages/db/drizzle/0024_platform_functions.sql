-- Funcții pentru proprietarul platformei (super_admin): singurele locuri în care se lucrează
-- peste toate instituțiile. Înguste și verificate: merg DOAR din contextul instituției interne
-- „Platformă” (app.institution_id setat de withTenant pentru super_admin), altfel refuză.

CREATE FUNCTION platform_require_context() RETURNS void
  LANGUAGE plpgsql STABLE
  SET search_path = pg_catalog, public
  AS $$
  BEGIN
    IF app_current_institution_id() IS DISTINCT FROM '00000000-0000-4000-8000-000000000001'::uuid THEN
      RAISE EXCEPTION 'Doar pentru proprietarul platformei' USING ERRCODE = '42501';
    END IF;
  END
  $$;
--> statement-breakpoint

-- Lista instituțiilor, cu cifre agregate (fără date personale).
CREATE FUNCTION platform_list_institutions()
  RETURNS TABLE (
    id uuid,
    slug text,
    name text,
    is_listed boolean,
    created_at timestamptz,
    staff_count int,
    admin_count int,
    reports_this_month int,
    last_report_at timestamptz,
    last_login_at timestamptz
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
  BEGIN
    PERFORM platform_require_context();
    RETURN QUERY
    SELECT i.id, i.slug, i.name, i.is_listed, i.created_at,
      (SELECT count(*)::int FROM public.users u WHERE u.institution_id = i.id AND u.is_active),
      (SELECT count(*)::int FROM public.users u
        WHERE u.institution_id = i.id AND u.is_active AND u.role = 'admin'),
      (SELECT count(*)::int FROM public.reports r WHERE r.institution_id = i.id
        AND r.created_at >= (date_trunc('month', now() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest')),
      (SELECT max(r.created_at) FROM public.reports r WHERE r.institution_id = i.id),
      (SELECT max(u.last_login_at) FROM public.users u WHERE u.institution_id = i.id)
    FROM public.institutions i
    WHERE i.id <> '00000000-0000-4000-8000-000000000001'::uuid
    ORDER BY i.name;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform_list_institutions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_list_institutions() TO sesizo_app;
--> statement-breakpoint

-- Instituție nouă (listată în portal). Restul (categorii, primul admin) se adaugă apoi
-- în contextul ei, prin regulile obișnuite (RLS).
CREATE FUNCTION platform_create_institution(p_slug text, p_name text, p_settings jsonb)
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
    INSERT INTO public.institutions (slug, name, is_listed, settings)
    VALUES (p_slug, p_name, true, coalesce(p_settings, '{}'::jsonb))
    RETURNING institutions.id INTO v_id;
    RETURN v_id;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform_create_institution(text, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_create_institution(text, text, jsonb) TO sesizo_app;
