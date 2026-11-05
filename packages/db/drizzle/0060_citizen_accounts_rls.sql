-- Conturile cetățenilor: RLS ca peste tot. Rândurile țin doar de instituția „Platformă”
-- (constrângerile *_platform_only), deci le vede doar contextul platformei, nu primăriile.
GRANT SELECT, INSERT, UPDATE, DELETE ON citizen_accounts, citizen_sessions, citizen_tokens TO sesizo_app;
--> statement-breakpoint
ALTER TABLE citizen_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE citizen_accounts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON citizen_accounts
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint
ALTER TABLE citizen_sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE citizen_sessions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON citizen_sessions
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint
ALTER TABLE citizen_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE citizen_tokens FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON citizen_tokens
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

-- Leagă de cont sesizările și susținerile trimise înainte cu aceeași adresă (la toate
-- primăriile). Emailul se ia din cont (nu din parametru), iar contul trebuie să fie confirmat:
-- nimeni nu poate „lua” sesizările altei adrese. Doar sesizările cu emailul confirmat.
CREATE FUNCTION citizen_link_reports(p_account uuid)
  RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
  DECLARE
    v_email text;
    v_reports integer;
    v_supports integer;
  BEGIN
    SELECT lower(a.email) INTO v_email FROM public.citizen_accounts a
      WHERE a.id = p_account AND a.email_verified_at IS NOT NULL;
    IF v_email IS NULL THEN
      RETURN 0;
    END IF;
    UPDATE public.reports r SET citizen_account_id = p_account
      WHERE lower(r.reporter_email) = v_email
        AND r.email_confirmed_at IS NOT NULL
        AND r.personal_data_removed_at IS NULL
        AND r.citizen_account_id IS NULL;
    GET DIAGNOSTICS v_reports = ROW_COUNT;
    UPDATE public.report_supporters s SET citizen_account_id = p_account
      WHERE lower(s.email) = v_email AND s.citizen_account_id IS NULL;
    GET DIAGNOSTICS v_supports = ROW_COUNT;
    RETURN v_reports + v_supports;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION citizen_link_reports(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION citizen_link_reports(uuid) TO sesizo_app;
--> statement-breakpoint

-- Istoricul contului, la toate primăriile: doar câmpurile afișate în cont și faptele din care
-- se calculează punctele (validată, rezolvată, părere dată). Adresa scrisă apare doar la
-- sesizările proprii (nu și la cele susținute), ca pe pagina de urmărire.
CREATE FUNCTION citizen_history(p_account uuid)
  RETURNS TABLE (
    role text,
    institution_slug text,
    institution_name text,
    report_id uuid,
    code text,
    registration_number integer,
    registration_date date,
    category text,
    title text,
    address_text text,
    status report_status,
    created_at timestamptz,
    due_at timestamptz,
    was_validated boolean,
    was_resolved boolean,
    gave_feedback boolean
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
    WITH items AS (
      SELECT 'reporter'::text AS role, r.id AS report_id FROM public.reports r
        WHERE r.citizen_account_id = p_account
      UNION
      SELECT 'supporter'::text, s.report_id FROM public.report_supporters s
        WHERE s.citizen_account_id = p_account
          AND NOT EXISTS (SELECT 1 FROM public.reports o
                          WHERE o.id = s.report_id AND o.citizen_account_id = p_account)
    )
    SELECT it.role, i.slug, i.name, r.id, r.code, r.registration_number, r.registration_date,
           c.name, r.title,
           CASE WHEN it.role = 'reporter' THEN r.address_text END,
           r.status, r.created_at, r.due_at,
           EXISTS (SELECT 1 FROM public.report_status_history h
                   WHERE h.report_id = r.id AND h.from_status = 'new'
                     AND h.to_status IN ('validated', 'assigned')),
           EXISTS (SELECT 1 FROM public.report_status_history h
                   WHERE h.report_id = r.id AND h.to_status = 'resolved'),
           it.role = 'reporter' AND r.citizen_feedback IS NOT NULL
    FROM items it
    JOIN public.reports r ON r.id = it.report_id
    JOIN public.institutions i ON i.id = r.institution_id
    JOIN public.categories c ON c.id = r.category_id
    ORDER BY r.created_at DESC
    LIMIT 500
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION citizen_history(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION citizen_history(uuid) TO sesizo_app;
