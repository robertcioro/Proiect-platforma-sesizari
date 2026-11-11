-- Programările: RLS ca peste tot (fiecare primărie își vede doar datele ei).
GRANT SELECT, INSERT, UPDATE, DELETE ON appointment_services, appointment_desks,
  appointment_service_desks, appointment_hours, appointment_exceptions, appointment_blocks
  TO sesizo_app;
--> statement-breakpoint
-- Programările și contorul nu se șterg (doar se anulează; datele personale se golesc la retenție).
GRANT SELECT, INSERT, UPDATE ON appointments, appointment_counters TO sesizo_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['appointment_services', 'appointment_desks', 'appointment_service_desks',
    'appointment_hours', 'appointment_exceptions', 'appointment_blocks', 'appointments',
    'appointment_counters']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (institution_id = app_current_institution_id()) '
      'WITH CHECK (institution_id = app_current_institution_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Aceeași oră nu se poate da de două ori: pe un ghișeu, programările care țin ora (rezervate,
-- de aprobat, confirmate) nu se suprapun. Regula e în baza de date, deci ține și când două
-- persoane apasă în aceeași clipă. Anulate, expirate, finalizate: nu mai țin ora.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (desk_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
  WHERE (status IN ('pending_confirm', 'awaiting_approval', 'confirmed'));
