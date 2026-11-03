-- Schimbările de email: RLS ca peste tot.
GRANT SELECT, INSERT, UPDATE ON email_changes TO sesizo_app;
--> statement-breakpoint
ALTER TABLE email_changes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE email_changes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON email_changes
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

-- Linkul de confirmare se deschide fără sesiune: funcția găsește instituția după hash-ul
-- token-ului (doar dacă linkul e încă valabil, contul activ și instituția nesuspendată).
CREATE FUNCTION auth_find_email_change(p_token_hash text)
  RETURNS TABLE (change_id uuid, institution_id uuid, user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT c.id, c.institution_id, c.user_id
    FROM public.email_changes c
    JOIN public.users u ON u.id = c.user_id
    JOIN public.institutions i ON i.id = c.institution_id
    WHERE c.token_hash = p_token_hash
      AND c.used_at IS NULL
      AND c.revoked_at IS NULL
      AND c.expires_at > now()
      AND u.is_active
      AND NOT u.is_support
      AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_find_email_change(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_find_email_change(text) TO sesizo_app;
--> statement-breakpoint

-- Adresa e deja folosită de un cont (în orice instituție)? Doar da/nu, fără alte date.
CREATE FUNCTION auth_email_in_use(p_email text)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$ SELECT EXISTS (SELECT 1 FROM public.users WHERE lower(email) = lower(p_email)) $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_email_in_use(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_email_in_use(text) TO sesizo_app;
