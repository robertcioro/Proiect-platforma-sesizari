-- Comparația anonimă: RLS ca peste tot. Citirea e liberă (doar cifre agregate, fără instituții);
-- scrierea, doar din contextul „Platformă” (lucrările automate).
ALTER TABLE platform_benchmarks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE platform_benchmarks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY benchmarks_read ON platform_benchmarks FOR SELECT USING (true);
--> statement-breakpoint
CREATE POLICY benchmarks_write ON platform_benchmarks FOR ALL
  USING (app_current_institution_id() = '00000000-0000-4000-8000-000000000001'::uuid)
  WITH CHECK (app_current_institution_id() = '00000000-0000-4000-8000-000000000001'::uuid);
