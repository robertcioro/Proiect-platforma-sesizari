-- Istoricul contului: plus numărul susținătorilor fiecărei sesizări (pentru „Impactul tău”).
DROP FUNCTION citizen_history(uuid);
--> statement-breakpoint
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
    gave_feedback boolean,
    supporters integer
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
           it.role = 'reporter' AND r.citizen_feedback IS NOT NULL,
           (SELECT count(*)::int FROM public.report_supporters s2 WHERE s2.report_id = r.id)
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
