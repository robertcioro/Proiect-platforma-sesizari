-- (Coloanele și indexul: 0052_audit_chain_columns.)
-- Jurnal de audit imposibil de falsificat pe ascuns: fiecare rând primește o amprentă (SHA-256)
-- calculată din conținutul lui și din amprenta rândului anterior al aceleiași instituții (un lanț).
-- O modificare sau o ștergere făcută direct în bază rupe lanțul exact în acel loc.
--
-- Amprenta se calculează de baza de date, la finalul tranzacției (declanșator amânat), sub un
-- singur lacăt: rândurile intră în lanț în ordinea în care se confirmă tranzacțiile, fără blocaje
-- reciproce. Aplicația nu poate ocoli sau rescrie amprentele (nu are drept de UPDATE pe jurnal).

CREATE SEQUENCE audit_log_chain_seq;
--> statement-breakpoint

-- Conținutul care intră în amprentă, într-o formă fixă (tablou JSON: fără ambiguități de separator).
-- Autorul se ia din copia fixă (actor_snapshot): coloana actor_user_id devine goală dacă un cont
-- e șters, ceea ce nu înseamnă o falsificare.
CREATE FUNCTION audit_row_hash(prev text, r audit_log) RETURNS text
  LANGUAGE sql IMMUTABLE
  AS $$
    SELECT encode(sha256(convert_to(jsonb_build_array(
      prev, r.id, r.institution_id, r.actor_snapshot, r.action, r.entity_type, r.entity_id,
      r.metadata, host(r.ip_address),
      to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
    )::text, 'UTF8')), 'hex')
  $$;
--> statement-breakpoint

CREATE FUNCTION audit_chain_link() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    r audit_log;
    prev text;
    tenant text := current_setting('app.institution_id', true);
  BEGIN
    IF NEW.institution_id IS NULL THEN RETURN NULL; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('audit_log_chain'));
    -- Politica RLS a jurnalului cere contextul instituției rândului.
    PERFORM set_config('app.institution_id', NEW.institution_id::text, true);
    SELECT row_hash INTO prev FROM audit_log
      WHERE institution_id = NEW.institution_id AND chain_seq IS NOT NULL
      ORDER BY chain_seq DESC LIMIT 1;
    UPDATE audit_log SET actor_snapshot = actor_user_id, chain_seq = nextval('audit_log_chain_seq'),
        prev_hash = prev
      WHERE id = NEW.id
      RETURNING * INTO r;
    UPDATE audit_log SET row_hash = audit_row_hash(prev, r) WHERE id = NEW.id;
    PERFORM set_config('app.institution_id', coalesce(tenant, ''), true);
    RETURN NULL;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION audit_chain_link() FROM PUBLIC;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER audit_log_chain
  AFTER INSERT ON audit_log
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION audit_chain_link();
--> statement-breakpoint

-- Verificarea lanțului instituției curente: întoarce câte rânduri sunt în lanț și primul rând
-- stricat (sau NULL dacă totul e intact).
CREATE FUNCTION audit_verify_chain() RETURNS TABLE (checked bigint, broken_id bigint)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    inst uuid := app_current_institution_id();
    r audit_log;
    prev text := NULL;
    n bigint := 0;
  BEGIN
    IF inst IS NULL THEN RAISE EXCEPTION 'no tenant'; END IF;
    FOR r IN SELECT * FROM audit_log WHERE institution_id = inst AND chain_seq IS NOT NULL
             ORDER BY chain_seq LOOP
      n := n + 1;
      IF r.prev_hash IS DISTINCT FROM prev OR r.row_hash IS DISTINCT FROM audit_row_hash(prev, r) THEN
        checked := n; broken_id := r.id; RETURN NEXT; RETURN;
      END IF;
      prev := r.row_hash;
    END LOOP;
    checked := n; broken_id := NULL; RETURN NEXT;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION audit_verify_chain() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION audit_verify_chain() TO sesizo_app;
--> statement-breakpoint

-- Rândurile existente intră în lanț în ordinea lor (proprietarul tabelei, fără RLS forțat câteva clipe).
ALTER TABLE audit_log NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE
  r audit_log;
  prev text;
BEGIN
  FOR r IN SELECT * FROM audit_log WHERE institution_id IS NOT NULL ORDER BY id LOOP
    SELECT row_hash INTO prev FROM audit_log
      WHERE institution_id = r.institution_id AND chain_seq IS NOT NULL
      ORDER BY chain_seq DESC LIMIT 1;
    UPDATE audit_log SET actor_snapshot = actor_user_id, chain_seq = nextval('audit_log_chain_seq'),
        prev_hash = prev
      WHERE id = r.id RETURNING * INTO r;
    UPDATE audit_log SET row_hash = audit_row_hash(prev, r) WHERE id = r.id;
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
