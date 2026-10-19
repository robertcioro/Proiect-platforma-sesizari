-- Linkurile pentru parolă (invitație sau „Am uitat parola”): funcția întoarce și scopul.
-- Contul de suport al platformei nu poate avea parolă: linkurile lui nu sunt valabile.
DROP FUNCTION auth_find_invitation(text);
--> statement-breakpoint
CREATE FUNCTION auth_find_invitation(p_token_hash text)
  RETURNS TABLE (invitation_id uuid, institution_id uuid, user_id uuid, purpose text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    SELECT v.id, v.institution_id, v.user_id, v.purpose
    FROM public.user_invitations v
    JOIN public.users u ON u.id = v.user_id
    JOIN public.institutions i ON i.id = v.institution_id
    WHERE v.token_hash = p_token_hash
      AND v.used_at IS NULL
      AND v.revoked_at IS NULL
      AND v.expires_at > now()
      AND u.is_active
      AND NOT u.is_support
      AND i.suspended_at IS NULL
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_find_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_find_invitation(text) TO sesizo_app;
