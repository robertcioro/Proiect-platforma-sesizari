import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/client.ts';
import { testUrls } from './env.ts';

// Testul-gardian: pică automat dacă cineva adaugă o tabelă nouă fără RLS.
// Tabele din schema public care NU sunt date de tenant (listă explicită):
const NON_TENANT_TABLES = new Set(['spatial_ref_sys']); // tabelă de sistem PostGIS

let owner: Db;
let close: () => Promise<void>;

beforeAll(() => {
  const c = createDb(testUrls().owner, { max: 1 });
  owner = c.db;
  close = c.close;
});

afterAll(async () => {
  await close();
});

describe('gardian RLS', () => {
  it('orice tabelă din public are RLS activat, forțat și o politică', async () => {
    const rows = await owner.execute<{
      table_name: string;
      rls: boolean;
      forced: boolean;
      policies: number;
    }>(sql`
      SELECT c.relname AS table_name,
             c.relrowsecurity AS rls,
             c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      ORDER BY c.relname
    `);

    const tenantTables = rows.filter((r) => !NON_TENANT_TABLES.has(r.table_name));
    expect(tenantTables.length).toBeGreaterThanOrEqual(13);
    const unprotected = tenantTables
      .filter((r) => !r.rls || !r.forced || r.policies === 0)
      .map((r) => r.table_name);
    expect(unprotected).toEqual([]);
  });

  it('rolul aplicației nu este superuser și nu poate ocoli RLS', async () => {
    const [role] = await owner.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
      sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'sesizo_app'`,
    );
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('rolul aplicației nu deține nicio tabelă (proprietarul ar putea ocoli RLS)', async () => {
    const owned = await owner.execute<{ relname: string }>(sql`
      SELECT c.relname FROM pg_class c
      JOIN pg_roles r ON r.oid = c.relowner
      WHERE r.rolname = 'sesizo_app'
    `);
    expect(owned).toHaveLength(0);
  });
});
