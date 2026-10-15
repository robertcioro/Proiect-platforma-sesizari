-- Invitațiile: date de instituție (RLS).
GRANT SELECT, INSERT, UPDATE ON user_invitations TO sesizo_app;
--> statement-breakpoint
ALTER TABLE user_invitations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE user_invitations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON user_invitations
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

-- Pagina de invitație: din hash-ul token-ului (link din email) aflăm instituția și contul.
-- Doar invitații valabile (nefolosite, nerevocate, neexpirate), pentru conturi active.
CREATE FUNCTION auth_find_invitation(p_token_hash text)
  RETURNS TABLE (invitation_id uuid, institution_id uuid, user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT v.id, v.institution_id, v.user_id
    FROM public.user_invitations v
    JOIN public.users u ON u.id = v.user_id
    WHERE v.token_hash = p_token_hash
      AND v.used_at IS NULL
      AND v.revoked_at IS NULL
      AND v.expires_at > now()
      AND u.is_active
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_find_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_find_invitation(text) TO sesizo_app;
