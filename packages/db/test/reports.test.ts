import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import { departments, institutions, reports, reportStatusHistory, users } from '../src/schema.ts';
import { DEMO } from '../src/seed.ts';
import { testUrls } from './env.ts';

const A = DEMO.north;
const B = DEMO.south;

let app: Db;
let owner: Db;
const closers: Array<() => Promise<void>> = [];

beforeAll(() => {
  const a = createDb(testUrls().app, { max: 1 });
  const o = createDb(testUrls().owner, { max: 1 });
  app = a.db;
  owner = o.db;
  closers.push(a.close, o.close);
});

afterAll(async () => {
  await Promise.all(closers.map((c) => c()));
});

let counter = 0;
function newReport(institutionId: string, categoryId: string) {
  counter += 1;
  return {
    institutionId,
    categoryId,
    code: `TEST-${Date.now()}-${counter}`,
    location: { x: 21.2257, y: 45.7537 }, // Timișoara (lng, lat)
    dueAt: new Date(Date.now() + 86_400_000),
  };
}

async function expectDbError(p: Promise<unknown>, pattern: RegExp) {
  await expect(p).rejects.toSatisfy((e: unknown) => {
    const err = e as { message?: string; cause?: { message?: string } };
    return pattern.test(`${err.message ?? ''} ${err.cause?.message ?? ''}`);
  });
}

describe('sesizări în baza de date', () => {
  it('o sesizare a lui A nu poate folosi o categorie a lui B', async () => {
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(reports).values(newReport(A.institutionId, B.categoryId)),
      ),
      /foreign key/,
    );
  });

  it('locația se salvează ca punct GPS (SRID 4326) și se citește înapoi corect', async () => {
    const [created] = await withTenant(app, A.institutionId, (tx) =>
      tx.insert(reports).values(newReport(A.institutionId, A.categoryId)).returning(),
    );
    expect(created!.location).toEqual({ x: 21.2257, y: 45.7537 });
    const [row] = await owner.execute<{ srid: number }>(
      sql`select ST_SRID(location) as srid from reports where id = ${created!.id}`,
    );
    expect(row!.srid).toBe(4326);
  });

  it('B nu vede sesizările lui A', async () => {
    const [created] = await withTenant(app, A.institutionId, (tx) =>
      tx.insert(reports).values(newReport(A.institutionId, A.categoryId)).returning(),
    );
    const seen = await withTenant(app, B.institutionId, (tx) =>
      tx.select().from(reports).where(eq(reports.id, created!.id)),
    );
    expect(seen).toHaveLength(0);
  });

  it('același număr de sesizare poate exista la instituții diferite, dar nu de două ori la aceeași', async () => {
    const code = `SZ-TEST-${Date.now()}`;
    await withTenant(app, A.institutionId, (tx) =>
      tx.insert(reports).values({ ...newReport(A.institutionId, A.categoryId), code }),
    );
    await withTenant(app, B.institutionId, (tx) =>
      tx.insert(reports).values({ ...newReport(B.institutionId, B.categoryId), code }),
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(reports).values({ ...newReport(A.institutionId, A.categoryId), code }),
      ),
      /reports_institution_code_key/,
    );
  });

  it('o sesizare a lui A nu poate fi alocată unui departament sau unei persoane a lui B', async () => {
    const [created] = await withTenant(app, A.institutionId, (tx) =>
      tx.insert(reports).values(newReport(A.institutionId, A.categoryId)).returning(),
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.update(reports).set({ departmentId: B.departmentId }).where(eq(reports.id, created!.id)),
      ),
      /foreign key/,
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.update(reports).set({ assigneeId: B.operatorId }).where(eq(reports.id, created!.id)),
      ),
      /foreign key/,
    );
    // Cu departament și persoană proprii merge.
    await withTenant(app, A.institutionId, (tx) =>
      tx
        .update(reports)
        .set({ departmentId: A.departmentId, assigneeId: A.operatorId })
        .where(eq(reports.id, created!.id)),
    );
  });

  it('ștergerea unui departament scoate executanții din echipă, dar îi lasă în instituție', async () => {
    const [dep] = await owner
      .insert(departments)
      .values({ institutionId: A.institutionId, name: 'Echipă temporară' })
      .returning();
    const [worker] = await owner
      .insert(users)
      .values({
        institutionId: A.institutionId,
        role: 'field_worker',
        name: 'Executant temporar',
        email: `temp-${Date.now()}@example.test`,
        departmentId: dep!.id,
      })
      .returning();
    await owner.delete(departments).where(eq(departments.id, dep!.id));
    const [after] = await owner.select().from(users).where(eq(users.id, worker!.id));
    expect(after).toMatchObject({ institutionId: A.institutionId, departmentId: null });
  });

  it('un executant nu poate fi pus în echipa altei instituții', async () => {
    await expectDbError(
      owner
        .update(users)
        .set({ departmentId: B.departmentId })
        .where(eq(users.id, A.fieldWorkerId)),
      /foreign key/,
    );
  });

  it('aplicația nu poate șterge sesizări sau istoricul lor', async () => {
    await expectDbError(
      withTenant(app, A.institutionId, (tx) => tx.delete(reports)),
      /permission denied/,
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) => tx.delete(reportStatusHistory)),
      /permission denied/,
    );
  });
});

describe('funcțiile publice pentru portal', () => {
  it('lista de primării: doar informații publice (nume, culoare, stemă, centrul hărții, rezolvate luna asta)', async () => {
    const rows = await app.execute<{ slug: string; name: string }>(
      sql`select * from public_list_institutions()`,
    );
    expect(rows.map((r) => r.slug)).toEqual(expect.arrayContaining([A.slug, B.slug]));
    expect(Object.keys(rows[0]!).sort()).toEqual([
      'action_color',
      'logo_version',
      'map_lat',
      'map_lng',
      'name',
      'resolved_month',
      'slug',
    ]);
  });

  it('o culoare nevalidă din branding nu ajunge în listă', async () => {
    const slug = `demo-culoare-${Date.now()}`;
    await owner.insert(institutions).values({
      slug,
      name: 'Primăria Culoare',
      branding: { actionColor: 'red;}body{display:none' },
    });
    const rows = await app.execute<{ slug: string; action_color: string | null }>(
      sql`select * from public_list_institutions()`,
    );
    expect(rows.find((r) => r.slug === slug)!.action_color).toBeNull();
  });

  it('o primărie nelistată nu apare și nu poate fi găsită după slug', async () => {
    await owner
      .insert(institutions)
      .values({ slug: 'demo-ascunsa', name: 'Primăria Demo Ascunsă', isListed: false })
      .onConflictDoNothing();
    const list = await app.execute<{ slug: string }>(sql`select * from public_list_institutions()`);
    expect(list.map((r) => r.slug)).not.toContain('demo-ascunsa');
    const found = await app.execute(sql`select * from public_find_institution('demo-ascunsa')`);
    expect(found).toHaveLength(0);
  });

  it('găsește primăria după slug, cu ID-ul necesar pentru context', async () => {
    const [row] = await app.execute<{ institution_id: string; name: string }>(
      sql`select * from public_find_institution(${A.slug})`,
    );
    expect(row).toMatchObject({ institution_id: A.institutionId, name: A.name, map: A.map });
  });
});
