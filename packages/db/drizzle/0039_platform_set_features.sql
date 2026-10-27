-- Funcțiile unei instituții: le schimbă DOAR proprietarul platformei (din contextul platformei).
-- Aplicația (sesizo_app) nu are drept de UPDATE pe coloana „features”, deci nici adminul unei
-- primării nu și le poate porni singur. Citirea se face normal (rândul propriei instituții).
CREATE FUNCTION platform_set_features(p_id uuid, p_features jsonb)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
  DECLARE
    v_features jsonb;
  BEGIN
    PERFORM platform_require_context();
    IF p_id = '00000000-0000-4000-8000-000000000001'::uuid THEN
      RAISE EXCEPTION 'Platforma nu are funcții de instituție' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_features) <> 'object' THEN
      RAISE EXCEPTION 'Funcțiile trebuie să fie un obiect' USING ERRCODE = '22023';
    END IF;
    UPDATE public.institutions
      SET features = p_features, updated_at = now()
      WHERE id = p_id
      RETURNING features INTO v_features;
    RETURN v_features;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform_set_features(uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_set_features(uuid, jsonb) TO sesizo_app;
