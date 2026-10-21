-- Registrul de intrare: date de instituție (RLS), ca restul.
GRANT SELECT, INSERT, UPDATE ON registration_counters TO sesizo_app;
--> statement-breakpoint
ALTER TABLE registration_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE registration_counters FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON registration_counters
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
--> statement-breakpoint

-- Sesizările existente primesc numere de înregistrare în ordinea primirii (pe instituție și an).
WITH numbered AS (
  SELECT id,
    (created_at AT TIME ZONE 'Europe/Bucharest')::date AS reg_date,
    row_number() OVER (
      PARTITION BY institution_id, date_part('year', created_at AT TIME ZONE 'Europe/Bucharest')
      ORDER BY created_at, id
    ) AS n
  FROM reports
)
UPDATE reports r SET registration_number = numbered.n, registration_date = numbered.reg_date
FROM numbered WHERE numbered.id = r.id;
--> statement-breakpoint
INSERT INTO registration_counters (institution_id, year, last_number)
SELECT institution_id, date_part('year', registration_date)::int, max(registration_number)
FROM reports GROUP BY institution_id, date_part('year', registration_date);
