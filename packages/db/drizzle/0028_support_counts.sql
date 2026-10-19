-- Cifrele platformei nu numără contul de suport (nu e personal al instituției).
CREATE OR REPLACE FUNCTION platform_list_institutions()
  RETURNS TABLE (
    id uuid,
    slug text,
    name text,
    is_listed boolean,
    suspended_at timestamptz,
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
    SELECT i.id, i.slug, i.name, i.is_listed, i.suspended_at, i.created_at,
      (SELECT count(*)::int FROM public.users u WHERE u.institution_id = i.id AND u.is_active AND NOT u.is_support),
      (SELECT count(*)::int FROM public.users u
        WHERE u.institution_id = i.id AND u.is_active AND u.role = 'admin' AND NOT u.is_support),
      (SELECT count(*)::int FROM public.reports r WHERE r.institution_id = i.id
        AND r.created_at >= (date_trunc('month', now() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest')),
      (SELECT max(r.created_at) FROM public.reports r WHERE r.institution_id = i.id),
      (SELECT max(u.last_login_at) FROM public.users u WHERE u.institution_id = i.id AND NOT u.is_support)
    FROM public.institutions i
    WHERE i.id <> '00000000-0000-4000-8000-000000000001'::uuid
    ORDER BY i.name;
  END
  $$;
