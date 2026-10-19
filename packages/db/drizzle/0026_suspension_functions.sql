-- Suspendarea unei instituții: nu apare în portal, personalul nu se poate autentifica
-- (nici cu sesiunile deja deschise, nici prin invitații), lucrările automate o sar.
-- Datele rămân neatinse; cetățenii își pot vedea în continuare sesizările (linkul de urmărire).

CREATE OR REPLACE FUNCTION public_list_institutions()
  RETURNS TABLE (slug text, name text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT i.slug, i.name FROM public.institutions i
    WHERE i.is_listed AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public_find_institution(p_slug text)
  RETURNS TABLE (institution_id uuid, slug text, name text, branding jsonb, map jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT i.id, i.slug, i.name, i.branding, i.settings -> 'map'
    FROM public.institutions i
    WHERE i.slug = p_slug AND i.is_listed AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth_find_login_candidate(p_email text)
  RETURNS TABLE (user_id uuid, institution_id uuid, password_hash text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT u.id, u.institution_id, u.password_hash
    FROM public.users u
    JOIN public.institutions i ON i.id = u.institution_id
    WHERE lower(u.email) = lower(p_email)
      AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth_resolve_session(p_token_hash text)
  RETURNS TABLE (
    session_id uuid,
    user_id uuid,
    institution_id uuid,
    role staff_role,
    state session_state,
    last_seen_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT s.id, s.user_id, s.institution_id, u.role, s.state, s.last_seen_at
    FROM public.sessions s
    JOIN public.users u ON u.id = s.user_id
    JOIN public.institutions i ON i.id = s.institution_id
    WHERE s.token_hash = p_token_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > now()
      AND u.is_active
      AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth_find_invitation(p_token_hash text)
  RETURNS TABLE (invitation_id uuid, institution_id uuid, user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT v.id, v.institution_id, v.user_id
    FROM public.user_invitations v
    JOIN public.users u ON u.id = v.user_id
    JOIN public.institutions i ON i.id = v.institution_id
    WHERE v.token_hash = p_token_hash
      AND v.used_at IS NULL
      AND v.revoked_at IS NULL
      AND v.expires_at > now()
      AND u.is_active
      AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint

-- Lucrările automate (alerte de termen, rezumate, retrimiteri) sar instituțiile suspendate.
CREATE OR REPLACE FUNCTION system_institution_ids()
  RETURNS TABLE (institution_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$ SELECT i.id FROM public.institutions i WHERE i.suspended_at IS NULL $$;
--> statement-breakpoint

-- Lista platformei arată și starea (tipul rezultatului se schimbă: DROP + CREATE).
DROP FUNCTION platform_list_institutions();
--> statement-breakpoint
CREATE FUNCTION platform_list_institutions()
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

-- Suspendă / reactivează. La suspendare se închid și sesiunile deschise ale personalului.
-- Instituția internă „Platformă” nu poate fi suspendată.
CREATE FUNCTION platform_set_suspended(p_id uuid, p_suspended boolean)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
  BEGIN
    PERFORM platform_require_context();
    IF p_id = '00000000-0000-4000-8000-000000000001'::uuid THEN
      RAISE EXCEPTION 'Platforma nu poate fi suspendată' USING ERRCODE = '22023';
    END IF;
    UPDATE public.institutions
      SET suspended_at = CASE WHEN p_suspended THEN coalesce(suspended_at, now()) ELSE NULL END,
          updated_at = now()
      WHERE id = p_id;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    IF p_suspended THEN
      UPDATE public.sessions SET revoked_at = now()
        WHERE institution_id = p_id AND revoked_at IS NULL;
    END IF;
    RETURN true;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform_set_suspended(uuid, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_set_suspended(uuid, boolean) TO sesizo_app;
