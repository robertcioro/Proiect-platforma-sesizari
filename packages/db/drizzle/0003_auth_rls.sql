-- Autentificare: izolare pentru sesiuni și două funcții înguste pentru momentele
-- în care instituția nu e încă cunoscută (login și citirea cookie-ului de sesiune).

-- O sesiune aparține unui utilizator din aceeași instituție.
ALTER TABLE users ADD CONSTRAINT users_institution_id_id_key UNIQUE (institution_id, id);
--> statement-breakpoint
ALTER TABLE sessions ADD CONSTRAINT sessions_user_same_institution_fk
  FOREIGN KEY (institution_id, user_id) REFERENCES users (institution_id, id) ON DELETE CASCADE;
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO sesizo_app;
--> statement-breakpoint
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON sessions
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

-- Login: găsește contul după email, fără să știm instituția.
-- Întoarce doar ce trebuie pentru verificarea parolei. Exclude super_admin
-- (nu are instituție; autentificarea lui se face mai târziu, separat).
-- SECURITY DEFINER: rulează cu drepturile proprietarului, care trebuie să poată
-- ocoli RLS (superuser în local; în producție: rol cu BYPASSRLS, fără superuser).
CREATE FUNCTION auth_find_login_candidate(p_email text)
  RETURNS TABLE (user_id uuid, institution_id uuid, password_hash text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT u.id, u.institution_id, u.password_hash
    FROM public.users u
    WHERE lower(u.email) = lower(p_email)
      AND u.institution_id IS NOT NULL
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_find_login_candidate(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_find_login_candidate(text) TO sesizo_app;
--> statement-breakpoint

-- Fiecare cerere: din hash-ul token-ului din cookie află sesiunea și instituția.
-- Doar sesiuni nerevocate, neexpirate, ale unor conturi active.
CREATE FUNCTION auth_resolve_session(p_token_hash text)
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
    WHERE s.token_hash = p_token_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > now()
      AND u.is_active
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_resolve_session(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_resolve_session(text) TO sesizo_app;
