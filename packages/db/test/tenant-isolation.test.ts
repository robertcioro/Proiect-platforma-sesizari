import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import {
  attachments,
  auditLog,
  categories,
  departments,
  institutions,
  reports,
  reportStatusHistory,
  sessions,
  users,
} from '../src/schema.ts';
import { DEMO } from '../src/seed.ts';
import { testUrls } from './env.ts';

const A = DEMO.north;
const B = DEMO.south;

let app: Db;
let closeApp: () => Promise<void>;

beforeAll(() => {
  // O singură conexiune: așa putem verifica și că setarea nu „scapă” între tranzacții.
  const c = createDb(testUrls().app, { max: 1 });
  app = c.db;
  closeApp = c.close;
});

afterAll(async () => {
  await closeApp();
});

/** Pentru erori așteptate: tranzacția eșuează, iar promisiunea e respinsă. */
async function expectDbError(p: Promise<unknown>, pattern: RegExp) {
  await expect(p).rejects.toSatisfy((e: unknown) => {
    const err = e as { message?: string; cause?: { message?: string } };
    return pattern.test(`${err.message ?? ''} ${err.cause?.message ?? ''}`);
  });
}

describe('fără context de instituție', () => {
  it('rolul aplicației nu vede niciun rând', async () => {
    for (const table of [
      institutions,
      departments,
      categories,
      users,
      sessions,
      auditLog,
      reports,
      attachments,
      reportStatusHistory,
    ]) {
      const rows = await app.select().from(table);
      expect(rows).toHaveLength(0);
    }
  });

  it('nu poate insera nimic', async () => {
    await expectDbError(
      app.insert(departments).values({ institutionId: A.institutionId, name: 'X' }),
      /row-level security/,
    );
  });
});

describe('citire', () => {
  it('instituția A își vede doar propriile date', async () => {
    await withTenant(app, A.institutionId, async (tx) => {
      expect((await tx.select().from(institutions)).map((r) => r.id)).toEqual([A.institutionId]);
      expect((await tx.select().from(departments)).map((r) => r.id)).toEqual([A.departmentId]);
      const cats = await tx.select().from(categories);
      expect(cats).toHaveLength(6);
      expect(cats.every((c) => c.institutionId === A.institutionId)).toBe(true);
      const own = await tx.select().from(users);
      expect(own.map((r) => r.id)).toEqual(
        expect.arrayContaining([A.operatorId, A.fieldWorkerId, A.adminId]),
      );
      expect(own.every((u) => u.institutionId === A.institutionId)).toBe(true);
    });
  });

  it('A nu găsește un rând al lui B nici dacă îi știe ID-ul', async () => {
    await withTenant(app, A.institutionId, async (tx) => {
      const rows = await tx.select().from(departments).where(eq(departments.id, B.departmentId));
      expect(rows).toHaveLength(0);
    });
  });
});

describe('scriere', () => {
  it('A nu poate insera date pe numele lui B', async () => {
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(departments).values({ institutionId: B.institutionId, name: 'Intrus' }),
      ),
      /row-level security/,
    );
  });

  it('A nu poate crea un utilizator în instituția B', async () => {
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(users).values({
          institutionId: B.institutionId,
          role: 'admin',
          name: 'Intrus',
          email: 'intrus@example.test',
        }),
      ),
      /row-level security/,
    );
  });

  it('A nu poate modifica rândurile lui B (nu le „vede”, deci 0 rânduri afectate)', async () => {
    const updated = await withTenant(app, A.institutionId, (tx) =>
      tx
        .update(departments)
        .set({ name: 'Modificat de A' })
        .where(eq(departments.id, B.departmentId))
        .returning(),
    );
    expect(updated).toHaveLength(0);

    const original = await withTenant(app, B.institutionId, (tx) =>
      tx.select().from(departments).where(eq(departments.id, B.departmentId)),
    );
    expect(original[0]?.name).toBe('Drumuri și trotuare');
  });

  it('A nu își poate „muta” un rând propriu în instituția B', async () => {
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx
          .update(departments)
          .set({ institutionId: B.institutionId })
          .where(eq(departments.id, A.departmentId)),
      ),
      /row-level security/,
    );
  });

  it('A nu poate șterge rândurile lui B', async () => {
    const deleted = await withTenant(app, A.institutionId, (tx) =>
      tx.delete(users).where(eq(users.id, B.operatorId)).returning(),
    );
    expect(deleted).toHaveLength(0);

    const still = await withTenant(app, B.institutionId, (tx) =>
      tx.select().from(users).where(eq(users.id, B.operatorId)),
    );
    expect(still).toHaveLength(1);
  });

  it('o categorie a lui A nu poate folosi un departament al lui B', async () => {
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(categories).values({
          institutionId: A.institutionId,
          name: 'Test',
          defaultDepartmentId: B.departmentId,
          slaHours: 24,
        }),
      ),
      /foreign key/,
    );
  });

  it('A poate lucra normal cu propriile date', async () => {
    const result = await withTenant(app, A.institutionId, async (tx) => {
      const [dep] = await tx
        .insert(departments)
        .values({ institutionId: A.institutionId, name: 'Iluminat public' })
        .returning();
      await tx.delete(departments).where(eq(departments.id, dep!.id));
      return dep;
    });
    expect(result?.institutionId).toBe(A.institutionId);
  });
});

describe('contextul de instituție', () => {
  it('nu rămâne setat după încheierea tranzacției', async () => {
    await withTenant(app, A.institutionId, (tx) => tx.select().from(departments));
    // Aceeași conexiune (max: 1), dar în afara tranzacției: nu trebuie să vadă nimic.
    const rows = await app.select().from(departments);
    expect(rows).toHaveLength(0);
  });

  it('nu poate fi schimbat la un ID invalid', async () => {
    await expect(withTenant(app, "x' OR 1=1 --", async () => null)).rejects.toThrow(/UUID/);
  });

  it('o valoare invalidă setată direct în baza de date produce eroare, nu date', async () => {
    await expectDbError(
      app.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.institution_id', 'nu-e-uuid', true)`);
        return tx.select().from(departments);
      }),
      /invalid input syntax for type uuid/,
    );
  });
});

describe('drepturile rolului aplicației', () => {
  it('jurnalul de audit permite adăugare, dar nu modificare sau ștergere', async () => {
    await withTenant(app, A.institutionId, (tx) =>
      tx.insert(auditLog).values({
        institutionId: A.institutionId,
        action: 'test.created',
        entityType: 'test',
      }),
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) => tx.update(auditLog).set({ action: 'alterat' })),
      /permission denied/,
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) => tx.delete(auditLog)),
      /permission denied/,
    );
  });

  it('nu poate crea sau șterge instituții', async () => {
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(institutions).values({ id: A.institutionId, slug: 'x', name: 'x' }),
      ),
      /permission denied/,
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.delete(institutions).where(eq(institutions.id, A.institutionId)),
      ),
      /permission denied/,
    );
  });

  it('nu poate schimba slug-ul instituției (doar nume, setări, branding)', async () => {
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx
          .update(institutions)
          .set({ slug: 'alt-slug' })
          .where(eq(institutions.id, A.institutionId)),
      ),
      /permission denied/,
    );
  });
});
